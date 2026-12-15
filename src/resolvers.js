/**
 * Resolver for the project page and the work item panel (UI Kit).
 * The issue and project always come from the invocation context, never from
 * the payload, and Jira calls run as the user.
 */
import Resolver from '@forge/resolver';
import { asUser } from '@forge/api';
import { kvsStore } from './adapters/store.js';
import { jiraClient } from './adapters/jira.js';
import {
  projectOverview, cohortPanel, recordDecision, recordOutcome, loadDemoData, simulateAlarm,
} from './lib/workflows.js';

const resolver = new Resolver();
const deps = () => ({ store: kvsStore, jira: jiraClient(asUser()) });

function issueFrom(context) {
  const issue = context?.extension?.issue;
  if (!issue?.id) throw new Error('This action only works on a work item.');
  return { id: String(issue.id), key: issue.key };
}

function projectFrom(context) {
  const key = context?.extension?.project?.key;
  if (!key) throw new Error('This action only works inside a project.');
  return key;
}

/** Return errors to the UI instead of failing the invocation. */
function guarded(fn) {
  return async (req) => {
    try {
      return await fn(req);
    } catch (e) {
      console.error(`resolver error: ${e?.message || e}`);
      return { ok: false, errors: [String(e?.message || 'Unexpected error.')] };
    }
  };
}

resolver.define('getProjectOverview', guarded(async ({ context }) => ({
  ok: true, ...(await projectOverview(deps(), projectFrom(context))),
})));

resolver.define('loadDemoData', guarded(async ({ context }) => ({
  ok: true,
  ...(await loadDemoData(deps(), projectFrom(context), context.accountId, new Date().toISOString())),
})));

resolver.define('simulateAlarm', guarded(async ({ context, payload }) => simulateAlarm(
  deps(), projectFrom(context), payload?.incubatorId, Date.now(), new Date().toISOString(),
)));

resolver.define('getCohort', guarded(async ({ context }) => ({
  ok: true, ...(await cohortPanel(deps(), issueFrom(context))),
})));

resolver.define('recordDecision', guarded(async ({ context, payload }) => recordDecision(
  deps(), issueFrom(context),
  { embryoId: payload?.embryoId, reason: payload?.reason },
  context.accountId, new Date().toISOString(),
)));

resolver.define('recordOutcome', guarded(async ({ context, payload }) => recordOutcome(
  deps(), issueFrom(context),
  { outcome: payload?.outcome, note: payload?.note },
  context.accountId, new Date().toISOString(),
)));

export const handler = resolver.getDefinitions();
