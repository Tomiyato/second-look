/**
 * View models built from a stored cohort record. Pure.
 *
 * Cohort record (KVS key `cohort:<issueId>`):
 *   { issueId, issueKey, projectKey, code, dishId, incubator, cultureStart,
 *     cultureEnd, scenario?, ageYears?, hClinical, culture, embryos[{id, grade?, hImage}],
 *     decision?, outcome?, history[], incidents[] }
 */
import { scoreCohort } from './scoring.js';

export const DISCLAIMER = 'Research prototype with synthetic data. Not for clinical use.';
export const HISTORY_LIMIT = 200;
export const REASON_MIN = 10;
export const REASON_MAX = 1000;
export const NOTE_MAX = 1000;

export const OUTCOMES = Object.freeze([
  { value: 'pending', label: 'Pending' },
  { value: 'positive-hcg', label: 'Positive hCG' },
  { value: 'clinical-pregnancy', label: 'Clinical pregnancy' },
  { value: 'no-pregnancy', label: 'No pregnancy' },
  { value: 'not-transferred', label: 'Not transferred' },
]);

const fmt = (x) => (x === null || x === undefined ? '—' : x.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0'));
export const formatNumber = fmt;

export const DATA_TYPE_LABEL = { image: 'image', clinical: 'clinical', culture: 'culture' };

/**
 * Status for lists: decided > insufficient > ambiguous > clear.
 * The incident flag is reported separately and never changes the status.
 */
export function cohortStatus(record, result = scoreCohort(record)) {
  let key;
  if (record.decision) key = 'decided';
  else if (result.insufficient) key = 'insufficient';
  else if (result.ambiguous) key = 'ambiguous';
  else key = 'clear';
  const labels = {
    decided: 'Decided',
    insufficient: 'Insufficient data',
    ambiguous: 'Ambiguous',
    clear: 'Clear',
  };
  return {
    key,
    label: labels[key],
    verdict: result.insufficient ? 'insufficient' : result.ambiguous ? 'ambiguous' : 'clear',
    incident: (record.incidents || []).length > 0,
    incidentCount: (record.incidents || []).length,
  };
}

/** Plain-language reasons why u has its value. */
export function uReasons(result) {
  const out = [`base uncertainty ${fmt(result.uParts.base)}`];
  if (result.missingImages.length) {
    out.push(`+${fmt(result.uParts.missingImages)} because ${result.missingImages.length} of ${result.ranking.length} embryo images are missing`);
  }
  if (result.incubatorFlag) {
    out.push(`+${fmt(result.uParts.incubator)} because the culture data were stale or the incubator was in alarm when they were summarised`);
  }
  return out;
}

/** Banner shown above the table. When ambiguous, no embryo is named. */
export function verdictBanner(result) {
  if (result.insufficient) {
    return {
      appearance: 'warning',
      title: 'Insufficient data: the embryologist decides',
      text: 'At least one embryo has no valid image, clinical or culture data, so the scores cannot be compared. No embryo is recommended.',
    };
  }
  if (result.ambiguous) {
    return {
      appearance: 'warning',
      title: 'Ambiguous: the embryologist decides',
      text: `The gap between the two highest scores (Δ = ${fmt(result.delta)}) is smaller than the uncertainty (u = ${fmt(result.u)}). The data do not separate these embryos, so no embryo is recommended.`,
    };
  }
  if (result.ranking.length < 2) {
    return {
      appearance: 'information',
      title: 'Single embryo',
      text: 'There is nothing to compare. The embryologist decides.',
    };
  }
  return {
    appearance: 'success',
    title: 'Clear separation',
    text: `The highest score leads the next one by Δ = ${fmt(result.delta)}, which is at least the uncertainty u = ${fmt(result.u)}. This is decision support only: the embryologist decides and records the reason.`,
  };
}

/** Everything the work item panel renders. */
export function panelModel(record) {
  const result = scoreCohort(record);
  const status = cohortStatus(record, result);
  const grades = Object.fromEntries((record.embryos || []).map((e) => [String(e.id), e.grade ?? null]));
  const showTop = !result.ambiguous && !result.insufficient && result.ranking.length >= 2;
  return {
    code: record.code,
    issueKey: record.issueKey,
    dishId: record.dishId ?? null,
    incubator: record.incubator,
    cultureStart: record.cultureStart ?? null,
    cultureEnd: record.cultureEnd ?? null,
    scenario: record.scenario ?? null,
    hClinical: record.hClinical ?? null,
    culture: record.culture ?? null,
    rows: result.ranking.map((r, i) => ({
      position: i + 1,
      id: r.id,
      grade: grades[r.id] ?? null,
      score: r.score,
      scoreText: fmt(r.score),
      missing: r.missing,
      highestScore: showTop && i === 0,
    })),
    delta: result.delta,
    u: result.u,
    deltaText: fmt(result.delta),
    uText: fmt(result.u),
    uReasons: uReasons(result),
    ambiguous: result.ambiguous,
    insufficient: result.insufficient,
    banner: verdictBanner(result),
    status,
    embryoOptions: [...(record.embryos || [])]
      .map((e) => String(e.id))
      .sort()
      .map((id) => ({ label: id, value: id })),
    outcomeOptions: OUTCOMES,
    decision: record.decision ?? null,
    outcome: record.outcome ?? null,
    history: [...(record.history || [])].reverse(),
    incidents: record.incidents || [],
    disclaimer: DISCLAIMER,
  };
}

function verdictSnapshot(result) {
  return {
    verdict: result.insufficient ? 'insufficient' : result.ambiguous ? 'ambiguous' : 'clear',
    delta: result.delta,
    u: result.u,
  };
}

function pushHistory(record, entry) {
  return [...(record.history || []), entry].slice(-HISTORY_LIMIT);
}

/** Validate and apply an embryologist's decision. Returns {ok, record, decision} or {ok:false, errors}. */
export function applyDecision(record, input, accountId, nowIso) {
  const errors = [];
  const embryoId = typeof input?.embryoId === 'string' ? input.embryoId : '';
  const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
  if (!(record.embryos || []).some((e) => String(e.id) === embryoId)) {
    errors.push('Choose one of the embryos in this cohort.');
  }
  if (reason.length < REASON_MIN) errors.push(`A reason is required (at least ${REASON_MIN} characters).`);
  if (reason.length > REASON_MAX) errors.push(`Keep the reason under ${REASON_MAX} characters.`);
  if (!accountId) errors.push('No user context.');
  if (errors.length) return { ok: false, errors };

  const result = scoreCohort(record);
  const decision = {
    embryoId,
    reason,
    accountId,
    at: nowIso,
    appVerdict: verdictSnapshot(result),
    supersedes: record.decision ? record.decision.embryoId : null,
  };
  const summary = record.decision
    ? `Decision changed from ${record.decision.embryoId} to ${embryoId}. Reason: ${reason}`
    : `Decision: ${embryoId}. Reason: ${reason}`;
  return {
    ok: true,
    decision,
    record: {
      ...record,
      decision,
      // A new decision resets the outcome; the old one stays in the history.
      outcome: null,
      history: pushHistory(record, { type: 'decision', at: nowIso, accountId, summary }),
    },
  };
}

export function applyOutcome(record, input, accountId, nowIso) {
  const errors = [];
  if (!record.decision) errors.push('Record a decision before recording an outcome.');
  const outcome = OUTCOMES.find((o) => o.value === input?.outcome);
  if (!outcome) errors.push('Choose an outcome.');
  const note = typeof input?.note === 'string' ? input.note.trim() : '';
  if (note.length > NOTE_MAX) errors.push(`Keep the note under ${NOTE_MAX} characters.`);
  if (!accountId) errors.push('No user context.');
  if (errors.length) return { ok: false, errors };
  const rec = { outcome: outcome.value, label: outcome.label, note, accountId, at: nowIso, embryoId: record.decision.embryoId };
  return {
    ok: true,
    outcome: rec,
    record: {
      ...record,
      outcome: rec,
      history: pushHistory(record, {
        type: 'outcome',
        at: nowIso,
        accountId,
        summary: `Outcome for ${rec.embryoId}: ${outcome.label}${note ? `. Note: ${note}` : ''}`,
      }),
    },
  };
}

/** Attach an incident flag. Idempotent per incident id. Scores are untouched. */
export function applyIncident(record, incident, nowIso) {
  if ((record.incidents || []).some((i) => i.id === incident.id)) return { changed: false, record };
  const flag = {
    id: incident.id,
    incubatorId: incident.incubatorId,
    quantity: incident.quantity,
    value: incident.value,
    unit: incident.unit,
    start: incident.start,
    end: incident.end,
    checkIssueKey: incident.checkIssueKey ?? null,
    flaggedAt: nowIso,
  };
  return {
    changed: true,
    record: {
      ...record,
      incidents: [...(record.incidents || []), flag],
      history: pushHistory(record, {
        type: 'incident',
        at: nowIso,
        accountId: null,
        summary: `Incubator ${flag.incubatorId} ${flag.quantity} alarm (${flag.value} ${flag.unit}, ${flag.start} to ${flag.end}) during culture. Information only.`,
      }),
    },
  };
}

export function projectRow(record, summary) {
  const result = scoreCohort(record);
  const status = cohortStatus(record, result);
  return {
    issueKey: record.issueKey,
    issueId: record.issueId,
    code: record.code,
    summary: summary ?? `Cohort ${record.code}`,
    incubator: record.incubator,
    embryoCount: (record.embryos || []).length,
    status,
    deltaText: fmt(result.delta),
    uText: fmt(result.u),
    missingCount: result.ranking.filter((r) => r.missing.length).length,
    decidedEmbryo: record.decision?.embryoId ?? null,
    outcome: record.outcome?.label ?? null,
  };
}

// ---------------------------------------------------------------- Rovo

const AGENT_NOTE = 'Decision support only. The embryologist chooses; do not recommend, choose or rank embryos.';

/** Why is the cohort ambiguous (or not)? Embryos listed in id order, without a ranking. */
export function explainForAgent(record) {
  const result = scoreCohort(record);
  const status = cohortStatus(record, result);
  const top = result.ranking.filter((r) => r.score !== null).slice(0, 2).map((r) => r.score);
  return {
    cohort: record.code,
    workItem: record.issueKey,
    verdict: status.verdict,
    status: status.label,
    delta: result.delta,
    u: result.u,
    rule: 'Ambiguous when the gap between the two highest scores (delta) is smaller than the uncertainty u.',
    topTwoScoresGap: top.length === 2 ? `${fmt(top[0])} vs ${fmt(top[1])}` : null,
    uComponents: uReasons(result),
    scoresById: [...result.ranking]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((r) => ({ embryo: r.id, score: r.score, missingData: r.missing })),
    decisionRecorded: record.decision
      ? { embryo: record.decision.embryoId, at: record.decision.at, reason: record.decision.reason }
      : null,
    incidentFlags: (record.incidents || []).length,
    note: AGENT_NOTE,
  };
}

export function missingForAgent(record) {
  const result = scoreCohort(record);
  return {
    cohort: record.code,
    workItem: record.issueKey,
    clinicalData: result.clinicalMissing ? 'missing' : 'present',
    cultureData: result.cultureMissing
      ? (record.culture?.stale ? 'missing (incubator telemetry stale)' : 'missing')
      : 'present',
    embryosWithoutImage: result.missingImages,
    embryos: [...result.ranking]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((r) => ({ embryo: r.id, missingData: r.missing })),
    effectOnUncertainty: uReasons(result),
    howMissingDataIsHandled: 'A missing data type is left out of both the numerator and the denominator of that embryo\'s score (mu = 0). Only missing images raise u.',
    note: AGENT_NOTE,
  };
}

export function incidentsForAgent(record) {
  return {
    cohort: record.code,
    workItem: record.issueKey,
    incubator: record.incubator,
    cultureWindow: { start: record.cultureStart ?? null, end: record.cultureEnd ?? 'ongoing' },
    incidents: (record.incidents || []).map((i) => ({
      incubator: i.incubatorId,
      quantity: i.quantity,
      value: `${i.value} ${i.unit}`,
      from: i.start,
      to: i.end,
      checkWorkItem: i.checkIssueKey,
    })),
    effectOnScores: 'None. Incident flags are information only; they never change a score, the ranking or the ambiguity verdict.',
    thresholdsNote: 'Alarm thresholds are teaching values from a course simulation, not clinical limits.',
    note: AGENT_NOTE,
  };
}

export function listForAgent(records) {
  return {
    cohorts: records
      .map((r) => {
        const s = cohortStatus(r);
        return { cohort: r.code, workItem: r.issueKey, status: s.label, incidentFlag: s.incident };
      })
      .sort((a, b) => (a.cohort < b.cohort ? -1 : a.cohort > b.cohort ? 1 : 0)),
    note: AGENT_NOTE,
  };
}
