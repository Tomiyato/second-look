/**
 * Incubator alarm events: validation, shared-secret check, and matching of
 * alarms to cohorts cultured in that incubator during the alarm.
 *
 * Thresholds are the teaching values from the course simulation
 * (sim/edge/edge_app.py ALARM_RULES and PLAUSIBLE), not clinical limits.
 * An alarm is accepted only if the value is outside the range and the
 * excursion lasted strictly longer than the hold time, as in the course edge
 * (`ts - out_since > hold`).
 *
 * The incident flag is information only: nothing here touches scores.
 *
 * Pure apart from node:crypto (hashing, constant-time compare).
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export const THRESHOLDS = Object.freeze({
  temperature: Object.freeze({ low: 36.5, high: 37.5, holdS: 60, unit: '°C', label: 'Temperature', plausible: [30, 45] }),
  co2: Object.freeze({ low: 5.5, high: 6.5, holdS: 120, unit: '%', label: 'CO2', plausible: [0, 20] }),
  o2: Object.freeze({ low: 4.5, high: 5.5, holdS: 120, unit: '%', label: 'O2', plausible: [0, 25] }),
});

const QUANTITY_ALIASES = {
  temperature: 'temperature', temperature_c: 'temperature', temp: 'temperature',
  co2: 'co2', co2_pct: 'co2',
  o2: 'o2', o2_pct: 'o2',
};

const ALLOWED_FIELDS = new Set(['incubatorId', 'quantity', 'value', 'start', 'end']);
const INCUBATOR_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
// ISO 8601 date-time with an explicit zone; seconds and milliseconds optional.
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_WINDOW_S = 14 * 24 * 3600;
export const MAX_BODY_BYTES = 8 * 1024;

function parseTime(s) {
  if (typeof s !== 'string' || !ISO_RE.test(s)) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

/**
 * @returns {{ok:true, alarm:object} | {ok:false, status:400|422, errors:{field:string,message:string}[]}}
 */
export function validateAlarm(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, errors: [{ field: 'body', message: 'Body must be a JSON object.' }] };
  }
  const errors = [];
  for (const k of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(k)) errors.push({ field: k, message: 'Unknown field.' });
  }

  const { incubatorId, value } = body;
  if (typeof incubatorId !== 'string' || !INCUBATOR_RE.test(incubatorId)) {
    errors.push({ field: 'incubatorId', message: 'Required: 1-32 letters, digits, "_" or "-", e.g. "I3".' });
  }
  const quantity = typeof body.quantity === 'string' ? QUANTITY_ALIASES[body.quantity.toLowerCase()] : undefined;
  if (!quantity) {
    errors.push({ field: 'quantity', message: 'Required: one of "temperature", "co2", "o2".' });
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push({ field: 'value', message: 'Required: a finite number.' });
  }
  const start = parseTime(body.start);
  if (start === null) errors.push({ field: 'start', message: 'Required: ISO 8601 date-time with time zone.' });
  const end = parseTime(body.end);
  if (end === null) errors.push({ field: 'end', message: 'Required: ISO 8601 date-time with time zone.' });
  if (start !== null && end !== null) {
    if (end < start) errors.push({ field: 'end', message: 'Must not be before start.' });
    else if ((end - start) / 1000 > MAX_WINDOW_S) errors.push({ field: 'end', message: 'Alarm window longer than 14 days.' });
  }
  if (quantity && typeof value === 'number' && Number.isFinite(value)) {
    const [pLo, pHi] = THRESHOLDS[quantity].plausible;
    if (value < pLo || value > pHi) {
      errors.push({ field: 'value', message: `Implausible ${quantity} reading (plausible range ${pLo}-${pHi}).` });
    }
  }
  if (errors.length) return { ok: false, status: 400, errors };

  const t = THRESHOLDS[quantity];
  const durationS = (end - start) / 1000;
  const outside = value < t.low || value > t.high;
  if (!outside || !(durationS > t.holdS)) {
    return {
      ok: false,
      status: 422,
      errors: [{
        field: outside ? 'end' : 'value',
        message: outside
          ? `Excursion lasted ${durationS} s; the teaching threshold needs more than ${t.holdS} s.`
          : `Value ${value} is inside the teaching range ${t.low}-${t.high} ${t.unit}.`,
      }],
    };
  }

  return {
    ok: true,
    alarm: {
      incubatorId,
      quantity,
      value,
      unit: t.unit,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      durationS,
      direction: value < t.low ? 'below' : 'above',
      limit: value < t.low ? t.low : t.high,
      range: [t.low, t.high],
      holdS: t.holdS,
    },
  };
}

/** Stable id for one alarm event (same incubator, quantity, window, value). */
export function incidentId(alarm) {
  const canon = [alarm.incubatorId.toUpperCase(), alarm.quantity, alarm.start, alarm.end, String(alarm.value)].join('|');
  return createHash('sha256').update(canon).digest('hex').slice(0, 24);
}

/**
 * Cohorts cultured in the alarm's incubator at any time during the alarm.
 * Intervals are closed; a cohort without cultureEnd is still in culture.
 * Cohorts without a valid cultureStart cannot be placed in time and are skipped.
 */
export function matchCohorts(alarm, cohorts) {
  const aStart = Date.parse(alarm.start);
  const aEnd = Date.parse(alarm.end);
  const inc = alarm.incubatorId.toUpperCase();
  return (cohorts || [])
    .filter((c) => {
      if (typeof c?.incubator !== 'string' || c.incubator.toUpperCase() !== inc) return false;
      const cStart = typeof c.cultureStart === 'string' ? Date.parse(c.cultureStart) : NaN;
      if (!Number.isFinite(cStart)) return false;
      const cEnd = c.cultureEnd == null ? Infinity : Date.parse(c.cultureEnd);
      if (Number.isNaN(cEnd)) return false;
      return cStart <= aEnd && aStart <= cEnd;
    })
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return undefined;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  if (!key) return undefined;
  const v = headers[key];
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Compare `Authorization: Bearer <secret>` with the configured secret in
 * constant time. Returns 'ok', 'unauthorized' or 'not-configured'.
 */
export function checkSecret(headers, configured) {
  if (typeof configured !== 'string' || configured.length < 1) return 'not-configured';
  const auth = headerValue(headers, 'authorization');
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return 'unauthorized';
  const given = createHash('sha256').update(auth.slice(7)).digest();
  const expected = createHash('sha256').update(configured).digest();
  return timingSafeEqual(given, expected) ? 'ok' : 'unauthorized';
}

export function parseWebtriggerBody(body) {
  if (typeof body !== 'string' || body.length === 0) return { ok: false, reason: 'empty body' };
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) return { ok: false, reason: 'body too large' };
  try {
    return { ok: true, value: JSON.parse(body) };
  } catch {
    return { ok: false, reason: 'body is not JSON' };
  }
}
