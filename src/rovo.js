/**
 * Read-only Rovo actions. Each returns facts the app already computed; none
 * chooses, ranks or recommends an embryo. Jira visibility is checked as the
 * invoking user (asUser), so the agent only sees cohorts the user can see.
 */
import { asUser } from '@forge/api';
import { kvsStore } from './adapters/store.js';
import { jiraClient } from './adapters/jira.js';
import { agentExplain, agentMissing, agentIncidents, agentList } from './lib/workflows.js';

const deps = () => ({ store: kvsStore, jira: jiraClient(asUser()) });
const contextIssueKey = (payload) => payload?.context?.jira?.issueKey;
const contextProjectKey = (payload) => payload?.context?.jira?.projectKey;

function guarded(name, fn) {
  return async (payload) => {
    try {
      return await fn(payload);
    } catch (e) {
      console.error(`${name} failed: ${e?.message || e}`);
      return { error: 'The Second Look data could not be read just now.' };
    }
  };
}

export const explainAmbiguity = guarded('explain-ambiguity',
  (payload) => agentExplain(deps(), payload?.cohort, contextIssueKey(payload)));

export const listMissingData = guarded('list-missing-data',
  (payload) => agentMissing(deps(), payload?.cohort, contextIssueKey(payload)));

export const listIncidents = guarded('list-cohort-incidents',
  (payload) => agentIncidents(deps(), payload?.cohort, contextIssueKey(payload)));

export const listCohorts = guarded('list-cohorts',
  (payload) => agentList(deps(), payload?.projectKey || contextProjectKey(payload)));
