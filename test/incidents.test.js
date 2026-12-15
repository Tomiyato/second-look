import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAlarm, matchCohorts, incidentId, THRESHOLDS, checkSecret, parseWebtriggerBody,
} from '../src/lib/incidents.js';

const good = {
  incubatorId: 'I3',
  quantity: 'co2',
  value: 4.8,
  start: '2026-12-10T10:07:30Z',
  end: '2026-12-10T10:12:30Z',
};

test('a valid CO2 excursion is accepted and normalised', () => {
  const r = validateAlarm(good);
  assert.equal(r.ok, true);
  assert.equal(r.alarm.incubatorId, 'I3');
  assert.equal(r.alarm.quantity, 'co2');
  assert.equal(r.alarm.durationS, 300);
  assert.equal(r.alarm.start, '2026-12-10T10:07:30.000Z');
  assert.equal(r.alarm.direction, 'below');
  assert.equal(r.alarm.limit, 5.5);
});

test('teaching thresholds are the course values', () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(THRESHOLDS).map(([k, t]) => [k, [t.low, t.high, t.holdS]])),
    { temperature: [36.5, 37.5, 60], co2: [5.5, 6.5, 120], o2: [4.5, 5.5, 120] },
  );
});

test('missing or wrongly typed fields are rejected with 400 and a reason per field', () => {
  const r = validateAlarm({ quantity: 'humidity', value: 'high', start: 'yesterday' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 400);
  const fields = r.errors.map((e) => e.field).sort();
  assert.deepEqual(fields, ['end', 'incubatorId', 'quantity', 'start', 'value']);
});

test('non-object bodies and unknown fields are rejected', () => {
  assert.equal(validateAlarm(null).status, 400);
  assert.equal(validateAlarm([good]).status, 400);
  const r = validateAlarm({ ...good, dish: 'P05-D1' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.field), ['dish']);
});

test('timestamps must carry a time zone, and end must not precede start', () => {
  assert.equal(validateAlarm({ ...good, start: '2026-12-10T10:07:30' }).ok, false);
  const r = validateAlarm({ ...good, start: good.end, end: good.start });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].field, 'end');
});

test('incubator id is restricted to a short safe token', () => {
  assert.equal(validateAlarm({ ...good, incubatorId: 'I3; DROP' }).ok, false);
  assert.equal(validateAlarm({ ...good, incubatorId: 'x'.repeat(40) }).ok, false);
});

test('physically implausible readings are rejected (course plausibility ranges)', () => {
  const r = validateAlarm({ ...good, quantity: 'temperature', value: 80 });
  assert.equal(r.ok, false);
  assert.equal(r.status, 400);
});

test('in-range value or too-short excursion is not an alarm (422)', () => {
  const inRange = validateAlarm({ ...good, value: 6.0 });
  assert.equal(inRange.ok, false);
  assert.equal(inRange.status, 422);
  // CO2 needs strictly more than 120 s out of range
  const short = validateAlarm({ ...good, end: '2026-12-10T10:09:30Z' });
  assert.equal(short.status, 422);
  const justOver = validateAlarm({ ...good, end: '2026-12-10T10:09:31Z' });
  assert.equal(justOver.ok, true);
  // temperature needs more than 60 s
  const temp = validateAlarm({ ...good, quantity: 'temperature', value: 38.1, end: '2026-12-10T10:08:31Z' });
  assert.equal(temp.ok, true);
  assert.equal(temp.alarm.direction, 'above');
  assert.equal(temp.alarm.limit, 37.5);
});

test('course quantity names are accepted as aliases', () => {
  assert.equal(validateAlarm({ ...good, quantity: 'co2_pct' }).alarm.quantity, 'co2');
  assert.equal(validateAlarm({ ...good, quantity: 'O2', value: 3.9 }).alarm.quantity, 'o2');
});

test('incident id is stable for the same event and differs between events', () => {
  const a = validateAlarm(good).alarm;
  const b = validateAlarm({ ...good, start: '2026-12-10T10:07:30.000Z' }).alarm;
  const c = validateAlarm({ ...good, incubatorId: 'I2' }).alarm;
  assert.equal(incidentId(a), incidentId(b));
  assert.notEqual(incidentId(a), incidentId(c));
  assert.match(incidentId(a), /^[a-f0-9]{24}$/);
});

const cohorts = [
  { issueId: '1', code: 'P05', incubator: 'I3', cultureStart: '2026-12-08T09:00:00Z', cultureEnd: '2026-12-13T09:00:00Z' },
  { issueId: '2', code: 'P06', incubator: 'I2', cultureStart: '2026-12-08T09:00:00Z', cultureEnd: '2026-12-13T09:00:00Z' },
  { issueId: '3', code: 'P07', incubator: 'I3', cultureStart: '2026-12-01T09:00:00Z', cultureEnd: '2026-12-06T09:00:00Z' },
  { issueId: '4', code: 'P08', incubator: 'I3', cultureStart: '2026-12-10T10:12:30Z', cultureEnd: null },
  { issueId: '5', code: 'P09', incubator: 'I3', cultureStart: null, cultureEnd: null },
  { issueId: '6', code: 'P10', incubator: 'I3', cultureStart: '2026-12-05T09:00:00Z', cultureEnd: '2026-12-10T10:07:30Z' },
];

test('matches cohorts in the same incubator whose culture window overlaps the alarm', () => {
  const alarm = validateAlarm(good).alarm;
  const m = matchCohorts(alarm, cohorts);
  // P05 overlaps; P06 other incubator; P07 ended before; P08 starts exactly at end
  // (inclusive) and is still ongoing; P09 has no window; P10 ends exactly at start.
  assert.deepEqual(m.map((c) => c.code), ['P05', 'P08', 'P10']);
});

test('incubator ids match case-insensitively', () => {
  const alarm = validateAlarm({ ...good, incubatorId: 'i3' }).alarm;
  assert.deepEqual(matchCohorts(alarm, cohorts).map((c) => c.code), ['P05', 'P08', 'P10']);
});

test('shared secret: bearer token must match exactly; missing config fails closed', () => {
  const h = (v) => ({ Authorization: [v] });
  assert.equal(checkSecret(h('Bearer s3cret-value'), 's3cret-value'), 'ok');
  assert.equal(checkSecret({ authorization: ['Bearer s3cret-value'] }, 's3cret-value'), 'ok');
  assert.equal(checkSecret(h('Bearer wrong'), 's3cret-value'), 'unauthorized');
  assert.equal(checkSecret(h('s3cret-value'), 's3cret-value'), 'unauthorized');
  assert.equal(checkSecret({}, 's3cret-value'), 'unauthorized');
  assert.equal(checkSecret(h('Bearer '), ''), 'not-configured');
  assert.equal(checkSecret(h('Bearer x'), undefined), 'not-configured');
});

test('webtrigger body parsing: JSON object only, size-limited', () => {
  assert.deepEqual(parseWebtriggerBody(JSON.stringify(good)), { ok: true, value: good });
  assert.equal(parseWebtriggerBody('{not json').ok, false);
  assert.equal(parseWebtriggerBody('').ok, false);
  assert.equal(parseWebtriggerBody(undefined).ok, false);
  assert.equal(parseWebtriggerBody(JSON.stringify({ pad: 'x'.repeat(9000) })).ok, false);
});
