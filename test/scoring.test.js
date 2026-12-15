import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scoreCohort, roundHalfEven4, ALPHA } from '../src/lib/scoring.js';

const golden = JSON.parse(
  readFileSync(new URL('./fixtures/scoring_golden.json', import.meta.url), 'utf8'),
);

// Worked by hand from SPEC: s = Σ μαh / Σ μα, α = 0.7 / 0.2 / 0.1.
test('all data present: score is the weighted mean of image, clinical and culture', () => {
  const r = scoreCohort({
    hClinical: 0.6,
    culture: { h: 1.0, stale: false, alarmActive: false },
    embryos: [
      { id: 'P01-E1', hImage: 1.0 },
      { id: 'P01-E2', hImage: 0.75 },
    ],
  });
  // E1: 0.7*1 + 0.2*0.6 + 0.1*1 = 0.92; E2: 0.525 + 0.12 + 0.1 = 0.745
  assert.deepEqual(r.ranking.map((x) => [x.id, x.score]), [['P01-E1', 0.92], ['P01-E2', 0.745]]);
  assert.equal(r.delta, 0.175);
  assert.equal(r.u, 0.03);
  assert.equal(r.ambiguous, false);
});

test('missing image drops the image term from numerator and denominator', () => {
  const r = scoreCohort({
    hClinical: 0.4,
    culture: { h: 1.0, stale: false, alarmActive: false },
    embryos: [
      { id: 'E1', hImage: 0.85 },
      { id: 'E2', hImage: null },
    ],
  });
  // E2: (0.2*0.4 + 0.1*1) / 0.3 = 0.6
  const e2 = r.ranking.find((x) => x.id === 'E2');
  assert.equal(e2.score, 0.6);
  assert.deepEqual(e2.missing, ['image']);
  // u = 0.03 + 0.15 * 1/2
  assert.equal(r.u, 0.105);
});

test('ambiguous when the top-two gap is smaller than u', () => {
  const r = scoreCohort({
    hClinical: 0.5,
    culture: { h: 1.0, stale: false, alarmActive: false },
    embryos: [
      { id: 'E1', hImage: 0.85 },
      { id: 'E2', hImage: 0.85 },
      { id: 'E3', hImage: 0.6 },
    ],
  });
  assert.equal(r.delta, 0);
  assert.equal(r.ambiguous, true);
});

test('stale culture: culture term dropped and u gains the incubator term', () => {
  const r = scoreCohort({
    hClinical: 0.25,
    culture: { h: 0.9, stale: true, alarmActive: false },
    embryos: [
      { id: 'E1', hImage: 0.9 },
      { id: 'E2', hImage: 0.85 },
    ],
  });
  // E1: (0.63 + 0.05) / 0.9 = 0.7556; E2: (0.595 + 0.05) / 0.9 = 0.7167
  assert.deepEqual(r.ranking.map((x) => x.score), [0.7556, 0.7167]);
  assert.equal(r.u, 0.08);
  assert.equal(r.delta, 0.0389);
  assert.equal(r.ambiguous, true);
  assert.deepEqual(r.ranking[0].missing, ['culture']);
});

test('alarm active in the culture input raises u without changing scores', () => {
  const base = {
    hClinical: 0.5,
    embryos: [{ id: 'E1', hImage: 0.9 }, { id: 'E2', hImage: 0.6 }],
  };
  const quiet = scoreCohort({ ...base, culture: { h: 0.8, stale: false, alarmActive: false } });
  const alarm = scoreCohort({ ...base, culture: { h: 0.8, stale: false, alarmActive: true } });
  assert.deepEqual(alarm.ranking, quiet.ranking);
  assert.equal(alarm.u, 0.08);
});

test('missing clinical data is treated like any other data type (μ = 0)', () => {
  const r = scoreCohort({
    hClinical: null,
    culture: { h: 1.0, stale: false, alarmActive: false },
    embryos: [{ id: 'E1', hImage: 1.0 }, { id: 'E2', hImage: 0.75 }],
  });
  // E2: (0.525 + 0.1) / 0.8 = 0.78125, an exact binary tie: half-even gives 0.7812
  assert.deepEqual(r.ranking.map((x) => x.score), [1, 0.7812]);
  assert.deepEqual(r.ranking[0].missing, ['clinical']);
});

test('ties in score are ordered by embryo id, as in the course code', () => {
  const r = scoreCohort({
    hClinical: 0.5,
    culture: { h: 1, stale: false, alarmActive: false },
    embryos: [{ id: 'E3', hImage: 0.5 }, { id: 'E1', hImage: 0.5 }, { id: 'E2', hImage: 0.9 }],
  });
  assert.deepEqual(r.ranking.map((x) => x.id), ['E2', 'E1', 'E3']);
});

test('single embryo: delta is 1.0 and the cohort is not ambiguous', () => {
  const r = scoreCohort({
    hClinical: 0.5,
    culture: { h: 1, stale: false, alarmActive: false },
    embryos: [{ id: 'E1', hImage: 0.2 }],
  });
  assert.equal(r.delta, 1);
  assert.equal(r.ambiguous, false);
});

test('no valid data at all for an embryo: no score, cohort flagged as insufficient', () => {
  const r = scoreCohort({
    hClinical: null,
    culture: null,
    embryos: [{ id: 'E1', hImage: 0.9 }, { id: 'E2', hImage: null }],
  });
  assert.equal(r.ranking[1].score, null);
  assert.deepEqual(r.ranking[1].missing, ['image', 'clinical', 'culture']);
  assert.equal(r.insufficient, true);
  assert.equal(r.ambiguous, true);
  assert.equal(r.delta, null);
});

test('out-of-range or non-numeric scores count as not valid', () => {
  const r = scoreCohort({
    hClinical: 1.4,
    culture: { h: '0.9', stale: false, alarmActive: false },
    embryos: [{ id: 'E1', hImage: -0.1 }, { id: 'E2', hImage: 0.5 }],
  });
  assert.deepEqual(r.ranking.find((x) => x.id === 'E1').missing, ['image', 'clinical', 'culture']);
  assert.equal(r.ranking.find((x) => x.id === 'E2').score, 0.5);
});

test('weights are the ones in the spec', () => {
  assert.deepEqual(ALPHA, { image: 0.7, clinical: 0.2, culture: 0.1 });
});

test('rounding matches Python round(x, 4): half-even on exact binary ties', () => {
  assert.equal(roundHalfEven4(0.03125), 0.0312); // 312.5 -> 312
  assert.equal(roundHalfEven4(0.09375), 0.0938); // 937.5 -> 938
  assert.equal(roundHalfEven4(0.78125), 0.7812);
  assert.equal(roundHalfEven4(0.12345678), 0.1235);
  assert.equal(roundHalfEven4(0.00005), 0.0001); // not an exact tie in binary (slightly above)
  assert.equal(roundHalfEven4(1), 1);
});

test(`matches the course Python Edge.ranking() on ${golden.cases.length} golden cases`, () => {
  for (const [i, c] of golden.cases.entries()) {
    const cu = c.input.culture;
    const r = scoreCohort({
      hClinical: c.input.hClinical,
      culture: {
        h: cu.validSamples ? cu.inRangeSamples / cu.validSamples : null,
        stale: cu.stale,
        alarmActive: cu.alarmActive,
      },
      embryos: c.input.embryos.map((e) => ({ id: e.id, hImage: e.hImage })),
    });
    const msg = `golden case ${i}`;
    assert.deepEqual(r.ranking.map((x) => ({ id: x.id, score: x.score })), c.expected.ranking, msg);
    assert.equal(r.delta, c.expected.delta, msg);
    assert.equal(r.u, c.expected.u, msg);
    assert.equal(r.ambiguous, c.expected.ambiguous, msg);
    assert.deepEqual(r.missingImages, c.expected.missingImages, msg);
  }
});
