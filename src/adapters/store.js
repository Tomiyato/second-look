/**
 * Key-value storage adapter (@forge/kvs, scope storage:app).
 *
 * Keys:
 *   cohort:<issueId>          cohort record (embryo data, decision, history, incident flags)
 *   incident:<id>             incubator incident (id = hash of the alarm event)
 *   setting:<name>            app settings, e.g. incidentProjectKey
 *   demo-index:<projectKey>   demo cohort code -> work item id, for idempotent demo loading
 */
import { kvs, WhereConditions } from '@forge/kvs';

async function listByPrefix(prefix) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    // eslint-disable-next-line no-await-in-loop
    const page = await q.getMany();
    for (const r of page.results) out.push(r.value);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

const safe = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '');

export const kvsStore = {
  getCohort: async (issueId) => kvs.get(`cohort:${safe(issueId)}`),
  putCohort: async (rec) => kvs.set(`cohort:${safe(rec.issueId)}`, rec),
  listCohorts: async () => listByPrefix('cohort:'),
  getIncident: async (id) => kvs.get(`incident:${safe(id)}`),
  putIncident: async (inc) => kvs.set(`incident:${safe(inc.id)}`, inc),
  listIncidents: async () => listByPrefix('incident:'),
  getSetting: async (name) => kvs.get(`setting:${safe(name)}`),
  putSetting: async (name, value) => kvs.set(`setting:${safe(name)}`, value),
  getDemoIndex: async (projectKey) => kvs.get(`demo-index:${safe(projectKey)}`),
  putDemoIndex: async (projectKey, index) => kvs.set(`demo-index:${safe(projectKey)}`, index),
};
