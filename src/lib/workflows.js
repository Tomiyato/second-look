/**
 * Use cases behind the resolvers, the web trigger and the Rovo actions.
 * I/O goes through injected adapters so this file can be tested with fakes:
 *
 *   store: getCohort(issueId), putCohort(rec), listCohorts(),
 *          getIncident(id), putIncident(inc), listIncidents(),
 *          getSetting(name), putSetting(name, value),
 *          getDemoIndex(projectKey), putDemoIndex(projectKey, index)
 *   jira:  getIssue(idOrKey) -> {id, key, summary, projectKey} | null
 *          searchIssues(ids) -> [{id, key, summary, status}]   (only issues the caller can see)
 *          defaultIssueTypeId(projectKey) -> string
 *          createIssue({projectKey, issueTypeId, summary, description, labels}) -> {id, key}
 *          addComment(idOrKey, adfDoc), addLabels(idOrKey, labels)
 */
import {
  DEMO_COHORTS, DEMO_ALARM, DEMO_LABEL, SIMULATED_INCUBATORS, simulatedAlarm,
} from './demoData.js';
import { validateAlarm, matchCohorts, incidentId } from './incidents.js';
import {
  panelModel, projectRow, applyDecision, applyOutcome, applyIncident, DISCLAIMER,
  explainForAgent, missingForAgent, incidentsForAgent, listForAgent,
} from './views.js';
import {
  decisionComment, outcomeComment, incidentCohortComment, checkIncubatorDescription,
  checkIncubatorSummary, demoCohortDescription,
} from './adf.js';

export const INCIDENT_LABEL = 'incubator-incident';
export const SETTING_INCIDENT_PROJECT = 'incidentProjectKey';
const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;

// ------------------------------------------------------------------ Function 1

export async function projectOverview({ store, jira }, projectKey) {
  const all = (await store.listCohorts()).filter((c) => c.projectKey === projectKey);
  const visible = new Map((await jira.searchIssues(all.map((c) => c.issueId))).map((i) => [String(i.id), i]));
  const rows = all
    .filter((c) => visible.has(String(c.issueId)))
    .map((c) => {
      const issue = visible.get(String(c.issueId));
      return projectRow({ ...c, issueKey: issue.key }, issue.summary);
    })
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const incidents = (await store.listIncidents())
    .filter((i) => i.projectKey === projectKey)
    .sort((a, b) => (a.start < b.start ? 1 : -1))
    .map((i) => ({
      id: i.id,
      incubatorId: i.incubatorId,
      quantity: i.quantity,
      valueText: `${i.value} ${i.unit}`,
      start: i.start,
      end: i.end,
      checkIssueKey: i.checkIssueKey,
      matchedCodes: (i.matched || []).map((m) => m.code),
      source: i.source,
    }));
  return {
    projectKey,
    rows,
    hiddenCount: all.length - rows.length,
    incidents,
    incidentProjectKey: (await store.getSetting(SETTING_INCIDENT_PROJECT)) ?? null,
    disclaimer: DISCLAIMER,
  };
}

export async function cohortPanel({ store }, issue) {
  const rec = await store.getCohort(issue.id);
  if (!rec) return { found: false, disclaimer: DISCLAIMER };
  return { found: true, ...panelModel({ ...rec, issueKey: issue.key ?? rec.issueKey }) };
}

export async function recordDecision({ store, jira }, issue, input, accountId, nowIso) {
  const rec = await store.getCohort(issue.id);
  if (!rec) return { ok: false, errors: ['No embryo data for this work item.'] };
  const r = applyDecision(rec, input, accountId, nowIso);
  if (!r.ok) return r;
  // Comment first, as the user: Jira enforces that this user may comment here.
  await jira.addComment(issue.id, decisionComment(rec, r.decision));
  await store.putCohort(r.record);
  return { ok: true, model: { found: true, ...panelModel(r.record) } };
}

export async function recordOutcome({ store, jira }, issue, input, accountId, nowIso) {
  const rec = await store.getCohort(issue.id);
  if (!rec) return { ok: false, errors: ['No embryo data for this work item.'] };
  const r = applyOutcome(rec, input, accountId, nowIso);
  if (!r.ok) return r;
  await jira.addComment(issue.id, outcomeComment(rec, r.outcome));
  await store.putCohort(r.record);
  return { ok: true, model: { found: true, ...panelModel(r.record) } };
}

/**
 * Create the synthetic demo cohorts in a project. Idempotent: a cohort whose
 * work item still exists is left as it is (decisions are kept); only missing
 * ones are created. Also records the demo incubator incident once.
 */
export async function loadDemoData({ store, jira }, projectKey, accountId, nowIso) {
  if (!PROJECT_KEY_RE.test(projectKey || '')) throw new Error('Invalid project key.');
  const index = { ...((await store.getDemoIndex(projectKey)) || {}) };
  const created = [];
  const existing = [];
  let issueTypeId = null;

  for (const demo of DEMO_COHORTS) {
    const knownId = index[demo.code];
    if (knownId) {
      const issue = await jira.getIssue(knownId);
      const rec = issue ? await store.getCohort(issue.id) : null;
      if (issue && rec) {
        existing.push(demo.code);
        continue;
      }
    }
    if (!issueTypeId) issueTypeId = await jira.defaultIssueTypeId(projectKey);
    const issue = await jira.createIssue({
      projectKey,
      issueTypeId,
      summary: `Cohort ${demo.code} (synthetic demo)`,
      description: demoCohortDescription(demo),
      labels: [DEMO_LABEL],
    });
    await store.putCohort({
      schema: 1,
      issueId: String(issue.id),
      issueKey: issue.key,
      projectKey,
      demo: true,
      code: demo.code,
      dishId: demo.dishId,
      incubator: demo.incubator,
      cultureStart: demo.cultureStart,
      cultureEnd: demo.cultureEnd,
      scenario: demo.scenario,
      ageYears: demo.ageYears,
      hClinical: demo.hClinical,
      culture: demo.culture,
      embryos: demo.embryos.map((e) => ({ ...e })),
      decision: null,
      outcome: null,
      incidents: [],
      history: [{ type: 'created', at: nowIso, accountId, summary: `Synthetic demo cohort ${demo.code} loaded.` }],
    });
    index[demo.code] = String(issue.id);
    await store.putDemoIndex(projectKey, index); // save progress after each item
    created.push(demo.code);
  }

  if (!(await store.getSetting(SETTING_INCIDENT_PROJECT))) {
    await store.putSetting(SETTING_INCIDENT_PROJECT, projectKey);
  }
  const alarm = validateAlarm(DEMO_ALARM).alarm;
  const incident = await processAlarm({ store, jira }, alarm, { projectKey, source: 'demo', nowIso });
  return {
    created,
    existing,
    incident: { duplicate: incident.duplicate, checkIssueKey: incident.incident.checkIssueKey, flagged: incident.flagged },
  };
}

// ------------------------------------------------------------------ Function 2

/**
 * Record an incubator alarm: one "check incubator" work item per distinct
 * alarm event, then flag and comment every cohort cultured in that incubator
 * during the alarm. Flags never change scores. Re-sending the same event
 * creates nothing new but flags cohorts that were added since.
 */
/** In-app stand-in for the web trigger, so a reviewer can try Function 2 without the CLI. */
export async function simulateAlarm({ store, jira }, projectKey, incubatorId, nowMs, nowIso) {
  if (!PROJECT_KEY_RE.test(projectKey || '')) return { ok: false, errors: ['This action only works inside a project.'] };
  if (!SIMULATED_INCUBATORS.includes(incubatorId)) return { ok: false, errors: ['Choose incubator I1, I2 or I3.'] };
  const v = validateAlarm(simulatedAlarm(incubatorId, nowMs));
  if (!v.ok) return { ok: false, errors: v.errors.map((e) => `${e.field}: ${e.message}`) };
  await store.putSetting(SETTING_INCIDENT_PROJECT, (await store.getSetting(SETTING_INCIDENT_PROJECT)) || projectKey);
  const r = await processAlarm({ store, jira }, v.alarm, { projectKey, source: 'simulated', nowIso });
  return {
    ok: true,
    duplicate: r.duplicate,
    checkIssueKey: r.incident.checkIssueKey,
    flagged: r.flagged,
  };
}

export async function processAlarm({ store, jira }, alarm, { projectKey, source, nowIso }) {
  const id = incidentId(alarm);
  const matched = matchCohorts(alarm, await store.listCohorts());
  let incident = await store.getIncident(id);
  const duplicate = Boolean(incident);

  if (!incident) {
    const issueTypeId = await jira.defaultIssueTypeId(projectKey);
    const check = await jira.createIssue({
      projectKey,
      issueTypeId,
      summary: checkIncubatorSummary(alarm),
      description: checkIncubatorDescription(alarm, matched),
      labels: [INCIDENT_LABEL],
    });
    incident = {
      ...alarm,
      id,
      projectKey,
      source,
      receivedAt: nowIso,
      checkIssueId: String(check.id),
      checkIssueKey: check.key,
      matched: [],
    };
    await store.putIncident(incident);
  }

  const flagged = [];
  const failures = [];
  for (const c of matched) {
    const r = applyIncident(c, incident, nowIso);
    if (!r.changed) continue;
    await store.putCohort(r.record);
    flagged.push(c.code);
    try {
      await jira.addComment(c.issueId, incidentCohortComment(alarm, incident.checkIssueKey));
      await jira.addLabels(c.issueId, [INCIDENT_LABEL]);
    } catch (e) {
      failures.push({ code: c.code, error: String(e?.message || e) });
    }
  }
  if (flagged.length) {
    const known = new Set((incident.matched || []).map((m) => m.issueId));
    const add = matched.filter((c) => !known.has(c.issueId)).map((c) => ({ issueId: c.issueId, issueKey: c.issueKey, code: c.code }));
    incident = { ...incident, matched: [...(incident.matched || []), ...add] };
    await store.putIncident(incident);
  }
  return { duplicate, incident, flagged, failures };
}

// ------------------------------------------------------------------ Rovo

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const CODE_RE = /^P\d{1,4}$/;

/** Find the cohort the user means: a work item key, a cohort code, or the current work item. */
export async function resolveCohort({ store, jira }, ref, contextIssueKey) {
  const raw = String(ref ?? '').trim().toUpperCase() || String(contextIssueKey ?? '').trim().toUpperCase();
  if (!raw) return { error: 'Tell me which cohort: a work item key such as SL-12 or a cohort code such as P05.' };
  if (ISSUE_KEY_RE.test(raw)) {
    const issue = await jira.getIssue(raw);
    if (!issue) return { error: `Work item ${raw} was not found or you cannot see it.` };
    const rec = await store.getCohort(issue.id);
    if (!rec) return { error: `Work item ${raw} has no Second Look embryo data.` };
    return { record: { ...rec, issueKey: issue.key } };
  }
  if (CODE_RE.test(raw)) {
    const candidates = (await store.listCohorts()).filter((c) => String(c.code).toUpperCase() === raw);
    const visible = new Map((await jira.searchIssues(candidates.map((c) => c.issueId))).map((i) => [String(i.id), i]));
    const mine = candidates.filter((c) => visible.has(String(c.issueId)));
    if (mine.length === 0) return { error: `No cohort ${raw} that you can see.` };
    if (mine.length > 1) {
      return { error: `Several work items hold cohort ${raw}: ${mine.map((c) => visible.get(String(c.issueId)).key).join(', ')}. Give the work item key.` };
    }
    return { record: { ...mine[0], issueKey: visible.get(String(mine[0].issueId)).key } };
  }
  return { error: `"${String(ref).slice(0, 40)}" is neither a work item key nor a cohort code.` };
}

export async function agentExplain(deps, ref, contextIssueKey) {
  const r = await resolveCohort(deps, ref, contextIssueKey);
  return r.error ? { error: r.error } : explainForAgent(r.record);
}

export async function agentMissing(deps, ref, contextIssueKey) {
  const r = await resolveCohort(deps, ref, contextIssueKey);
  return r.error ? { error: r.error } : missingForAgent(r.record);
}

export async function agentIncidents(deps, ref, contextIssueKey) {
  const r = await resolveCohort(deps, ref, contextIssueKey);
  return r.error ? { error: r.error } : incidentsForAgent(r.record);
}

export async function agentList({ store, jira }, projectKey) {
  const key = String(projectKey ?? '').trim().toUpperCase();
  const all = (await store.listCohorts()).filter((c) => !key || c.projectKey === key);
  const visible = new Map((await jira.searchIssues(all.map((c) => c.issueId))).map((i) => [String(i.id), i]));
  return listForAgent(all.filter((c) => visible.has(String(c.issueId)))
    .map((c) => ({ ...c, issueKey: visible.get(String(c.issueId)).key })));
}
