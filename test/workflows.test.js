import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadDemoData, processAlarm, projectOverview, recordDecision, recordOutcome, cohortPanel,
  resolveCohort, agentExplain, agentList, simulateAlarm,
} from '../src/lib/workflows.js';
import { validateAlarm } from '../src/lib/incidents.js';
import { DEMO_ALARM } from '../src/lib/demoData.js';

function fakeStore() {
  const m = new Map();
  const list = (prefix) => [...m.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => structuredClone(v));
  return {
    m,
    getCohort: async (id) => structuredClone(m.get(`cohort:${id}`)),
    putCohort: async (r) => { m.set(`cohort:${r.issueId}`, structuredClone(r)); },
    listCohorts: async () => list('cohort:'),
    getIncident: async (id) => structuredClone(m.get(`incident:${id}`)),
    putIncident: async (i) => { m.set(`incident:${i.id}`, structuredClone(i)); },
    listIncidents: async () => list('incident:'),
    getSetting: async (n) => m.get(`setting:${n}`),
    putSetting: async (n, v) => { m.set(`setting:${n}`, v); },
    getDemoIndex: async (p) => structuredClone(m.get(`demo-index:${p}`)),
    putDemoIndex: async (p, v) => { m.set(`demo-index:${p}`, structuredClone(v)); },
  };
}

function fakeJira({ hidden = new Set(), failComments = false } = {}) {
  const issues = new Map();
  const comments = [];
  const labels = [];
  let next = 10000;
  return {
    issues, comments, labels, hidden,
    getIssue: async (ref) => {
      const i = [...issues.values()].find((x) => x.id === String(ref) || x.key === ref);
      return i && !hidden.has(i.id) ? { ...i } : null;
    },
    searchIssues: async (ids) => ids.map(String).filter((id) => issues.has(id) && !hidden.has(id)).map((id) => ({ ...issues.get(id) })),
    defaultIssueTypeId: async () => '10001',
    createIssue: async ({ projectKey, summary }) => {
      next += 1;
      const i = { id: String(next), key: `${projectKey}-${next - 10000}`, summary, projectKey };
      issues.set(i.id, i);
      return { id: i.id, key: i.key };
    },
    addComment: async (id, body) => {
      if (failComments) throw new Error('403 Forbidden');
      comments.push({ id: String(id), body });
    },
    addLabels: async (id, l) => { labels.push({ id: String(id), labels: l }); },
  };
}

const NOW = '2026-12-15T10:00:00.000Z';

test('demo load creates six cohorts and one demo incident that flags only P05', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  const r = await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  assert.deepEqual(r.created, ['P01', 'P02', 'P03', 'P04', 'P05', 'P06']);
  assert.deepEqual(r.existing, []);
  assert.equal(r.incident.duplicate, false);
  assert.deepEqual(r.incident.flagged, ['P05']);
  assert.equal(jira.issues.size, 7); // 6 cohorts + 1 check incubator work item
  assert.match([...jira.issues.values()].at(-1).summary, /^Check incubator I3: CO2 4.8 %/);
  assert.equal(await store.getSetting('incidentProjectKey'), 'SL');
});

test('demo load is idempotent: a second run creates nothing and keeps decisions', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const p02 = (await store.listCohorts()).find((c) => c.code === 'P02');
  await recordDecision({ store, jira }, { id: p02.issueId, key: p02.issueKey },
    { embryoId: 'P02-E2', reason: 'Chosen after time-lapse review' }, 'acc-1', NOW);
  const commentsBefore = jira.comments.length;
  const r = await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  assert.deepEqual(r.created, []);
  assert.equal(r.existing.length, 6);
  assert.equal(r.incident.duplicate, true);
  assert.deepEqual(r.incident.flagged, []);
  assert.equal(jira.issues.size, 7);
  assert.equal(jira.comments.length, commentsBefore);
  assert.equal((await store.getCohort(p02.issueId)).decision.embryoId, 'P02-E2');
});

test('demo load recreates a cohort whose work item was deleted', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const p05 = (await store.listCohorts()).find((c) => c.code === 'P05');
  jira.issues.delete(p05.issueId);
  const r = await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  assert.deepEqual(r.created, ['P05']);
  // The existing incident is reused, and the new P05 gets flagged.
  assert.equal(r.incident.duplicate, true);
  assert.deepEqual(r.incident.flagged, ['P05']);
});

test('alarm: duplicate events create no second check work item', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const alarm = validateAlarm({ ...DEMO_ALARM, quantity: 'temperature', value: 38.2 }).alarm;
  const first = await processAlarm({ store, jira }, alarm, { projectKey: 'SL', source: 'webtrigger', nowIso: NOW });
  const again = await processAlarm({ store, jira }, alarm, { projectKey: 'SL', source: 'webtrigger', nowIso: NOW });
  assert.equal(first.duplicate, false);
  assert.deepEqual(first.flagged, ['P05']);
  assert.equal(again.duplicate, true);
  assert.deepEqual(again.flagged, []);
  assert.equal(jira.issues.size, 8);
  const p05 = (await store.listCohorts()).find((c) => c.code === 'P05');
  assert.equal(p05.incidents.length, 2);
});

test('alarm with no matching cohort still creates the check work item', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const alarm = validateAlarm({ ...DEMO_ALARM, incubatorId: 'I9' }).alarm;
  const r = await processAlarm({ store, jira }, alarm, { projectKey: 'SL', source: 'webtrigger', nowIso: NOW });
  assert.deepEqual(r.flagged, []);
  assert.ok(r.incident.checkIssueKey);
});

test('incident flag leaves the panel numbers unchanged', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const p05 = (await store.listCohorts()).find((c) => c.code === 'P05');
  const flagged = await cohortPanel({ store }, { id: p05.issueId, key: p05.issueKey });
  await store.putCohort({ ...p05, incidents: [] });
  const clean = await cohortPanel({ store }, { id: p05.issueId, key: p05.issueKey });
  assert.equal(flagged.incidents.length, 1);
  assert.deepEqual(flagged.rows, clean.rows);
  assert.equal(flagged.ambiguous, clean.ambiguous);
});

test('decision is not saved when Jira refuses the comment', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const p01 = (await store.listCohorts()).find((c) => c.code === 'P01');
  const denied = fakeJira({ failComments: true });
  await assert.rejects(recordDecision({ store, jira: denied }, { id: p01.issueId },
    { embryoId: 'P01-E1', reason: 'Top grade and complete data' }, 'acc-1', NOW));
  assert.equal((await store.getCohort(p01.issueId)).decision, null);
});

test('decision then outcome: comments written, history kept', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const p01 = (await store.listCohorts()).find((c) => c.code === 'P01');
  const issue = { id: p01.issueId, key: p01.issueKey };
  const before = jira.comments.length;
  const d = await recordDecision({ store, jira }, issue, { embryoId: 'P01-E1', reason: 'Top grade and complete data' }, 'acc-1', NOW);
  assert.equal(d.ok, true);
  const o = await recordOutcome({ store, jira }, issue, { outcome: 'clinical-pregnancy', note: '' }, 'acc-1', NOW);
  assert.equal(o.ok, true);
  assert.equal(jira.comments.length, before + 2);
  assert.deepEqual(o.model.history.map((h) => h.type), ['outcome', 'decision', 'created']);
  assert.equal(o.model.status.key, 'decided');
});

test('project overview hides work items the user cannot see', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const p03 = (await store.listCohorts()).find((c) => c.code === 'P03');
  jira.hidden.add(p03.issueId);
  const o = await projectOverview({ store, jira }, 'SL');
  assert.deepEqual(o.rows.map((r) => r.code), ['P01', 'P02', 'P04', 'P05', 'P06']);
  assert.equal(o.hiddenCount, 1);
  assert.equal(o.rows.find((r) => r.code === 'P05').status.incident, true);
  assert.equal(o.incidents.length, 1);
});

test('Rovo: cohort resolved by code, by key, or from the current work item; hidden ones refused', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  const p02 = (await store.listCohorts()).find((c) => c.code === 'P02');
  assert.equal((await resolveCohort({ store, jira }, 'p02')).record.code, 'P02');
  assert.equal((await resolveCohort({ store, jira }, p02.issueKey)).record.code, 'P02');
  assert.equal((await resolveCohort({ store, jira }, '', p02.issueKey)).record.code, 'P02');
  assert.match((await resolveCohort({ store, jira }, 'drop table')).error, /neither/);
  jira.hidden.add(p02.issueId);
  assert.match((await resolveCohort({ store, jira }, 'P02')).error, /No cohort P02/);
  assert.match((await agentExplain({ store, jira }, p02.issueKey)).error, /not found or you cannot see it/);
  assert.equal((await agentList({ store, jira }, 'SL')).cohorts.length, 5);
});

test('Rovo: same code in two projects asks for the work item key', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'SL', 'acc-1', NOW);
  await loadDemoData({ store, jira }, 'IVF', 'acc-1', NOW);
  assert.match((await resolveCohort({ store, jira }, 'P01')).error, /Several work items/);
});

test('simulated alarm creates a check item, flags the cohorts of that incubator and never changes a score', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  await loadDemoData({ store, jira }, 'EL', 'acc-1', NOW);
  const before = (await store.listCohorts()).map((c) => ({ code: c.code, embryos: c.embryos }));
  const r = await simulateAlarm({ store, jira }, 'EL', 'I1', Date.UTC(2026, 11, 15, 10, 0, 0), NOW);
  assert.equal(r.ok, true);
  assert.equal(r.duplicate, false);
  assert.deepEqual([...r.flagged].sort(), ['P01', 'P02']);
  assert.ok(r.checkIssueKey);
  const after = (await store.listCohorts()).map((c) => ({ code: c.code, embryos: c.embryos }));
  assert.deepEqual(after, before);
  // a different time is a new event, not a duplicate
  const r2 = await simulateAlarm({ store, jira }, 'EL', 'I1', Date.UTC(2026, 11, 15, 10, 5, 0), NOW);
  assert.equal(r2.duplicate, false);
  assert.notEqual(r2.checkIssueKey, r.checkIssueKey);
});

test('simulated alarm rejects an unknown incubator and a missing project', async () => {
  const store = fakeStore();
  const jira = fakeJira();
  assert.equal((await simulateAlarm({ store, jira }, 'EL', 'I9', 0, NOW)).ok, false);
  assert.equal((await simulateAlarm({ store, jira }, '', 'I1', 0, NOW)).ok, false);
  assert.equal(jira.issues.size, 0);
});
