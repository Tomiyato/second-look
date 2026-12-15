import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_COHORTS } from '../src/lib/demoData.js';
import {
  panelModel, cohortStatus, applyDecision, applyOutcome, applyIncident,
  explainForAgent, missingForAgent, incidentsForAgent, listForAgent, projectRow, HISTORY_LIMIT,
} from '../src/lib/views.js';
import { decisionComment, incidentCohortComment, checkIncubatorDescription } from '../src/lib/adf.js';
import { validateAlarm, incidentId } from '../src/lib/incidents.js';
import { DEMO_ALARM } from '../src/lib/demoData.js';

const byCode = (code) => ({
  ...DEMO_COHORTS.find((c) => c.code === code),
  issueId: '100', issueKey: 'SL-1', projectKey: 'SL', history: [], incidents: [],
});
const NOW = '2026-12-15T10:00:00.000Z';

test('ambiguous cohort: banner says the embryologist decides and no embryo is marked', () => {
  const m = panelModel(byCode('P02'));
  assert.equal(m.banner.title, 'Ambiguous: the embryologist decides');
  assert.equal(m.rows.some((r) => r.highestScore), false);
  for (const id of m.rows.map((r) => r.id)) assert.equal(m.banner.text.includes(id), false);
});

test('clear cohort: only the first row is marked as highest score', () => {
  const m = panelModel(byCode('P01'));
  assert.deepEqual(m.rows.map((r) => r.highestScore), [true, false, false, false, false]);
  assert.equal(m.banner.title, 'Clear separation');
  assert.match(m.banner.text, /embryologist decides/);
});

test('missing data types are listed per embryo', () => {
  const m = panelModel(byCode('P03'));
  assert.deepEqual(m.rows.find((r) => r.id === 'P03-E2').missing, ['image']);
  assert.match(m.uReasons.join(' '), /2 of 5 embryo images are missing/);
  assert.deepEqual(panelModel(byCode('P04')).rows[0].missing, ['clinical']);
});

test('decision selector lists embryos in id order, not score order', () => {
  const m = panelModel(byCode('P01'));
  assert.deepEqual(m.embryoOptions.map((o) => o.value), ['P01-E1', 'P01-E2', 'P01-E3', 'P01-E4', 'P01-E5']);
});

test('decision needs a known embryo and a reason; history keeps who and when', () => {
  const rec = byCode('P02');
  assert.equal(applyDecision(rec, { embryoId: 'P02-E9', reason: 'long enough reason' }, 'acc-1', NOW).ok, false);
  assert.equal(applyDecision(rec, { embryoId: 'P02-E1', reason: '  short ' }, 'acc-1', NOW).ok, false);
  const ok = applyDecision(rec, { embryoId: 'P02-E2', reason: 'Better morphology on day 5 review' }, 'acc-1', NOW);
  assert.equal(ok.ok, true);
  assert.equal(ok.record.decision.appVerdict.verdict, 'ambiguous');
  assert.deepEqual(ok.record.history.at(-1), {
    type: 'decision', at: NOW, accountId: 'acc-1', summary: 'Decision: P02-E2. Reason: Better morphology on day 5 review',
  });
  assert.equal(cohortStatus(ok.record).key, 'decided');
  const again = applyDecision(ok.record, { embryoId: 'P02-E1', reason: 'Re-reviewed the time-lapse' }, 'acc-2', NOW);
  assert.equal(again.record.decision.supersedes, 'P02-E2');
  assert.equal(again.record.history.length, 2);
});

test('outcome requires a decision and a known outcome value', () => {
  const rec = byCode('P01');
  assert.equal(applyOutcome(rec, { outcome: 'positive-hcg' }, 'acc-1', NOW).ok, false);
  const d = applyDecision(rec, { embryoId: 'P01-E1', reason: 'Highest grade, all data present' }, 'acc-1', NOW).record;
  assert.equal(applyOutcome(d, { outcome: 'twins' }, 'acc-1', NOW).ok, false);
  const o = applyOutcome(d, { outcome: 'positive-hcg', note: 'synthetic' }, 'acc-1', NOW);
  assert.equal(o.ok, true);
  assert.equal(o.record.outcome.label, 'Positive hCG');
  assert.equal(o.record.history.length, 2);
});

test('history is capped', () => {
  let rec = byCode('P01');
  for (let i = 0; i < HISTORY_LIMIT + 5; i += 1) {
    rec = applyDecision(rec, { embryoId: 'P01-E1', reason: `reason number ${i}` }, 'a', NOW).record;
  }
  assert.equal(rec.history.length, HISTORY_LIMIT);
});

test('incident flag is idempotent and changes neither scores nor verdict', () => {
  const rec = byCode('P05');
  const alarm = validateAlarm(DEMO_ALARM).alarm;
  const inc = { ...alarm, id: incidentId(alarm), checkIssueKey: 'SL-9' };
  const before = panelModel(rec);
  const once = applyIncident(rec, inc, NOW);
  const twice = applyIncident(once.record, inc, NOW);
  assert.equal(once.changed, true);
  assert.equal(twice.changed, false);
  const after = panelModel(twice.record);
  assert.deepEqual(after.rows, before.rows);
  assert.equal(after.delta, before.delta);
  assert.equal(after.u, before.u);
  assert.equal(after.ambiguous, before.ambiguous);
  assert.equal(cohortStatus(twice.record).incident, true);
  assert.equal(projectRow(twice.record).status.key, 'clear');
});

test('Rovo outputs carry no ranking or recommendation and say so', () => {
  for (const c of DEMO_COHORTS) {
    const rec = { ...byCode(c.code) };
    for (const out of [explainForAgent(rec), missingForAgent(rec), incidentsForAgent(rec)]) {
      const json = JSON.stringify(out);
      assert.equal(/recommend(ed)?"\s*:|"rank"|"position"|highestScore/i.test(json), false, c.code);
      assert.match(out.note, /do not recommend, choose or rank/);
    }
    const ids = explainForAgent(rec).scoresById.map((s) => s.embryo);
    assert.deepEqual(ids, [...ids].sort());
  }
  assert.equal(explainForAgent(byCode('P02')).verdict, 'ambiguous');
  assert.deepEqual(missingForAgent(byCode('P03')).embryosWithoutImage, ['P03-E2', 'P03-E4']);
  assert.equal(listForAgent(DEMO_COHORTS.map((c) => byCode(c.code))).cohorts.length, 6);
});

test('comments mention the user, keep the reason and carry the disclaimer', () => {
  const rec = byCode('P02');
  const { decision } = applyDecision(rec, { embryoId: 'P02-E2', reason: 'Better expansion on review' }, 'acc-1', NOW);
  const body = decisionComment(rec, decision);
  const json = JSON.stringify(body);
  assert.equal(body.type, 'doc');
  assert.match(json, /"type":"mention","attrs":\{"id":"acc-1"\}/);
  assert.match(json, /Better expansion on review/);
  assert.match(json, /no embryo was recommended/);
  assert.match(json, /Not for clinical use/);
  const alarm = validateAlarm(DEMO_ALARM).alarm;
  assert.match(JSON.stringify(incidentCohortComment(alarm, 'SL-9')), /information only/);
  assert.match(JSON.stringify(checkIncubatorDescription(alarm, [{ code: 'P05', issueKey: 'SL-5' }])), /P05 \(SL-5\)/);
});
