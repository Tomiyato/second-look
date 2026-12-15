import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_COHORTS, DEMO_ALARM, gardnerScore, clinicalScore } from '../src/lib/demoData.js';
import { scoreCohort } from '../src/lib/scoring.js';
import { validateAlarm, matchCohorts } from '../src/lib/incidents.js';

test('course data formulas: Gardner grade and age to scores', () => {
  assert.equal(gardnerScore('4AA'), 1);
  assert.equal(gardnerScore('3AB'), 0.75);
  assert.equal(gardnerScore('2CC'), 0.2);
  assert.equal(gardnerScore('3BC'), 0.45);
  assert.equal(clinicalScore(31), 0.6);
  assert.equal(clinicalScore(45), 0);
  assert.equal(clinicalScore(20), 1);
});

test('six cohorts with 4-5 embryos, unique codes and embryo ids', () => {
  assert.equal(DEMO_COHORTS.length, 6);
  for (const c of DEMO_COHORTS) assert.ok(c.embryos.length >= 4 && c.embryos.length <= 5, c.code);
  const ids = DEMO_COHORTS.flatMap((c) => c.embryos.map((e) => e.id));
  assert.equal(new Set(ids).size, ids.length);
});

test('each demo cohort shows the case it is meant to show', () => {
  const r = Object.fromEntries(DEMO_COHORTS.map((c) => [c.code, scoreCohort(c)]));
  assert.equal(r.P01.ambiguous, false, 'P01 clear winner');
  assert.equal(r.P01.delta, 0.175);
  assert.equal(r.P02.ambiguous, true, 'P02 tie');
  assert.equal(r.P02.delta, 0);
  assert.equal(r.P03.ambiguous, true, 'P03 missing images');
  assert.deepEqual(r.P03.missingImages, ['P03-E2', 'P03-E4']);
  assert.equal(r.P03.u, 0.09);
  assert.equal(r.P04.clinicalMissing, true);
  assert.equal(r.P04.ambiguous, false, 'P04 missing clinical data does not raise u (course rule)');
  assert.equal(r.P05.ambiguous, false, 'P05 is clear on scores; the incident must not change that');
  assert.equal(r.P06.incubatorFlag, true);
  assert.equal(r.P06.ambiguous, true, 'P06 stale culture');
});

test('the demo alarm is valid and touches only P05', () => {
  const v = validateAlarm(DEMO_ALARM);
  assert.equal(v.ok, true);
  assert.deepEqual(matchCohorts(v.alarm, DEMO_COHORTS).map((c) => c.code), ['P05']);
});
