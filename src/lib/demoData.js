/**
 * Synthetic demo cohorts. No real patient data: codes, ages, grades and
 * culture summaries are invented to cover the cases the board must show.
 *
 * Image scores follow the course data rule (sim/SPEC.md section 4):
 *   h_image = 0.4·EXP/4 + 0.3·g(ICM) + 0.3·g(TE),  g(A)=1, g(B)=0.5, g(C)=0
 * Clinical score: clip((43 − age) / 20, 0, 1).
 */
import { roundHalfEven4 } from './scoring.js';

const G = { A: 1, B: 0.5, C: 0 };

/** Course formula for a Gardner grade such as "4AB" (EXP 1-4). */
export function gardnerScore(grade) {
  const m = /^([1-4])([ABC])([ABC])$/.exec(grade);
  if (!m) throw new Error(`Unsupported grade ${grade}`);
  return roundHalfEven4((0.4 * Number(m[1])) / 4 + 0.3 * G[m[2]] + 0.3 * G[m[3]]);
}

export function clinicalScore(ageYears) {
  return roundHalfEven4(Math.min(1, Math.max(0, (43 - ageYears) / 20)));
}

const WINDOW = { cultureStart: '2026-12-08T09:00:00.000Z', cultureEnd: '2026-12-13T09:00:00.000Z' };

function embryos(code, grades) {
  return grades.map((g, i) => ({
    id: `${code}-E${i + 1}`,
    grade: g,
    hImage: g === null ? null : gardnerScore(g),
  }));
}

function cohort(code, incubator, scenario, ageYears, culture, grades, opts = {}) {
  return {
    code,
    dishId: `${code}-D1`,
    incubator,
    ...WINDOW,
    scenario,
    ageYears,
    hClinical: opts.clinicalMissing ? null : clinicalScore(ageYears),
    culture,
    embryos: embryos(code, grades),
  };
}

const OK = (h) => ({ h, stale: false, alarmActive: false });

/** Six cohorts, 4-5 embryos each. `null` grade = image did not arrive. */
export const DEMO_COHORTS = Object.freeze([
  cohort('P01', 'I1', 'Clear winner', 31, OK(1.0), ['4AA', '3AB', '3BB', '2BB', '2CC']),
  cohort('P02', 'I1', 'Ambiguous: two embryos score the same', 29, OK(1.0), ['4AB', '4BA', '3BB', '2BB']),
  cohort('P03', 'I2', 'Missing data: two images did not arrive', 35, OK(1.0), ['3AB', null, '4AB', null, '2BB']),
  cohort('P04', 'I2', 'Missing data: no clinical record', 40, OK(0.95), ['4AA', '3BB', '3AB', '2CC'], { clinicalMissing: true }),
  cohort('P05', 'I3', 'Affected by an incubator incident', 33, OK(0.85), ['3AA', '3BB', '2BB', '3BC']),
  cohort('P06', 'I2', 'Ambiguous: culture telemetry was stale', 38,
    { h: 0.9, stale: true, alarmActive: false }, ['3AA', '4AB', '2BB', '3BC']),
]);

/**
 * The demo incident: the course's I3 CO2 regulation fault (CO2 drifts to
 * 4.8 %). Same event as tools/simulate_alarm.mjs sends by default.
 */
export const DEMO_ALARM = Object.freeze({
  incubatorId: 'I3',
  quantity: 'co2',
  value: 4.8,
  start: '2026-12-10T10:07:30Z',
  end: '2026-12-10T10:12:30Z',
});

export const SIMULATED_INCUBATORS = Object.freeze(['I1', 'I2', 'I3']);

/**
 * A new temperature fault (38.2 C for 3 minutes) inside the demo culture
 * window, with a different time on every call so each press is a new event.
 * Same event as tools/alarm.mjs sends.
 */
export function simulatedAlarm(incubatorId, nowMs) {
  const start = new Date(Date.UTC(2026, 11, 11, 8, 0, 0) + (Math.floor(nowMs / 1000) % 86400) * 1000);
  const end = new Date(start.getTime() + 3 * 60 * 1000);
  return { incubatorId, quantity: 'temperature', value: 38.2, start: start.toISOString(), end: end.toISOString() };
}

export const DEMO_LABEL = 'second-look-demo';
