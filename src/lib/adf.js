/**
 * Atlassian Document Format bodies for comments and descriptions. Pure.
 */
import { DISCLAIMER, formatNumber as fmt } from './views.js';

const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const strong = (t) => text(t, [{ type: 'strong' }]);
const para = (...content) => ({ type: 'paragraph', content });
const mention = (accountId) => ({ type: 'mention', attrs: { id: accountId } });
const doc = (...content) => ({ type: 'doc', version: 1, content });
const disclaimer = () => para(text(DISCLAIMER, [{ type: 'em' }]));
const bullets = (items) => ({
  type: 'bulletList',
  content: items.map((i) => ({ type: 'listItem', content: [para(text(i))] })),
});

function verdictWords(v) {
  if (v.verdict === 'ambiguous') return `ambiguous (Δ ${fmt(v.delta)} < u ${fmt(v.u)}), no embryo was recommended`;
  if (v.verdict === 'insufficient') return 'insufficient data, no embryo was recommended';
  return `clear (Δ ${fmt(v.delta)} ≥ u ${fmt(v.u)})`;
}

export function decisionComment(record, decision) {
  const head = decision.supersedes
    ? [strong('Second Look: decision changed'), text(` from ${decision.supersedes} to `), strong(decision.embryoId), text(' by ')]
    : [strong('Second Look: decision recorded'), text(': embryo '), strong(decision.embryoId), text(' chosen by ')];
  return doc(
    para(...head, mention(decision.accountId), text('.')),
    para(strong('Reason: '), text(decision.reason)),
    para(text(`App status at the time of the decision: ${verdictWords(decision.appVerdict)}. Cohort ${record.code}.`)),
    disclaimer(),
  );
}

export function outcomeComment(record, outcome) {
  const content = [
    para(strong('Second Look: outcome recorded'), text(` for embryo ${outcome.embryoId}: `), strong(outcome.label), text(' by '), mention(outcome.accountId), text('.')),
  ];
  if (outcome.note) content.push(para(strong('Note: '), text(outcome.note)));
  content.push(disclaimer());
  return doc(...content);
}

function alarmLine(alarm) {
  return `Incubator ${alarm.incubatorId}: ${alarm.quantity.toUpperCase()} ${alarm.value} ${alarm.unit} `
    + `(${alarm.direction} the teaching limit ${alarm.limit} ${alarm.unit}) from ${alarm.start} to ${alarm.end}, ${alarm.durationS} s.`;
}

export function incidentCohortComment(alarm, checkIssueKey) {
  return doc(
    para(strong('Second Look: incubator incident during culture.')),
    para(text(alarmLine(alarm))),
    para(text(checkIssueKey ? `Check work item: ${checkIssueKey}. ` : ''),
      text('This flag is information only. It does not change any score, the ranking or the ambiguity verdict.')),
    para(text('Thresholds are teaching values from a course simulation, not clinical limits.')),
    disclaimer(),
  );
}

export function checkIncubatorDescription(alarm, matched) {
  return doc(
    para(text(alarmLine(alarm))),
    para(text(`Teaching range ${alarm.range[0]}-${alarm.range[1]} ${alarm.unit}, raised after more than ${alarm.holdS} s out of range. These are teaching values, not clinical limits.`)),
    para(strong(matched.length ? `Cohorts cultured in ${alarm.incubatorId} during the alarm (${matched.length}):` : `No cohorts recorded in ${alarm.incubatorId} during the alarm.`)),
    ...(matched.length ? [bullets(matched.map((c) => `${c.code} (${c.issueKey})`))] : []),
    para(text('Each matched cohort was flagged and commented. Flags are information only and never change scores.')),
    disclaimer(),
  );
}

export function checkIncubatorSummary(alarm) {
  return `Check incubator ${alarm.incubatorId}: ${alarm.quantity.toUpperCase()} ${alarm.value} ${alarm.unit} at ${alarm.start.slice(0, 16).replace('T', ' ')} UTC`;
}

export function demoCohortDescription(c) {
  return doc(
    para(strong(`Synthetic demo cohort ${c.code}`), text(` (${c.scenario}).`)),
    para(text(`Dish ${c.dishId}, incubator ${c.incubator}, culture ${c.cultureStart} to ${c.cultureEnd}. ${c.embryos.length} embryos. Open the Second Look panel on this work item.`)),
    disclaimer(),
  );
}
