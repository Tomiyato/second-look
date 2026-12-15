/**
 * Jira REST adapter. `principal` is asUser() (resolvers, Rovo actions: Jira
 * enforces the user's permissions) or asApp() (web trigger: no user).
 * Scopes: read:jira-work, write:jira-work.
 */
import { route } from '@forge/api';

class JiraError extends Error {
  constructor(what, status, detail) {
    super(`${what} failed (HTTP ${status})${detail ? `: ${detail}` : ''}`);
    this.status = status;
  }
}

async function detail(res) {
  try {
    const body = await res.json();
    const msgs = [...(body.errorMessages || []), ...Object.values(body.errors || {})];
    return msgs.join('; ').slice(0, 300);
  } catch {
    return '';
  }
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };
const NUMERIC_ID = /^\d+$/;

export function jiraClient(principal) {

  async function addComment(idOrKey, adf) {
    const res = await principal.requestJira(route`/rest/api/3/issue/${idOrKey}/comment`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ body: adf }),
    });
    if (!res.ok) throw new JiraError('Adding a comment', res.status, await detail(res));
  }

  return {
    async getIssue(idOrKey) {
      const res = await principal.requestJira(route`/rest/api/3/issue/${idOrKey}?fields=summary,project`, { headers: { Accept: 'application/json' } });
      if (res.status === 404 || res.status === 403 || res.status === 401) return null;
      if (!res.ok) throw new JiraError('Reading a work item', res.status, await detail(res));
      const i = await res.json();
      return { id: String(i.id), key: i.key, summary: i.fields?.summary ?? '', projectKey: i.fields?.project?.key };
    },

    /** Issues among `ids` that the principal can see. */
    async searchIssues(ids) {
      const clean = [...new Set(ids.map(String).filter((id) => NUMERIC_ID.test(id)))];
      const out = [];
      for (let i = 0; i < clean.length; i += 50) {
        const chunk = clean.slice(i, i + 50);
        // eslint-disable-next-line no-await-in-loop
        const res = await principal.requestJira(route`/rest/api/3/search/jql`, {
          method: 'POST',
          headers: JSON_HEADERS,
          body: JSON.stringify({ jql: `id in (${chunk.join(',')})`, fields: ['summary', 'status'], maxResults: 100 }),
        });
        if (!res.ok) throw new JiraError('Searching work items', res.status, await detail(res));
        // eslint-disable-next-line no-await-in-loop
        const body = await res.json();
        for (const it of body.issues || []) {
          out.push({ id: String(it.id), key: it.key, summary: it.fields?.summary ?? '', status: it.fields?.status?.name ?? '' });
        }
      }
      return out;
    },

    /** "Task" if the project has it, otherwise the first standard (non-sub-task) type. */
    async defaultIssueTypeId(projectKey) {
      const res = await principal.requestJira(route`/rest/api/3/project/${projectKey}`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new JiraError('Reading the project', res.status, await detail(res));
      const types = ((await res.json()).issueTypes || []).filter((t) => !t.subtask);
      const pick = types.find((t) => t.name === 'Task') || types.find((t) => t.hierarchyLevel === 0) || types[0];
      if (!pick) throw new Error(`Project ${projectKey} has no work type that can be created.`);
      return String(pick.id);
    },

    /** Create a work item; if the create screen rejects description or labels, retry with the summary only. */
    async createIssue({ projectKey, issueTypeId, summary, description, labels }) {
      const base = { project: { key: projectKey }, issuetype: { id: issueTypeId }, summary };
      const post = (fields) => principal.requestJira(route`/rest/api/3/issue`, {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ fields }),
      });
      let res = await post({ ...base, description, labels });
      let fallback = false;
      if (res.status === 400) {
        res = await post(base);
        fallback = true;
      }
      if (!res.ok) throw new JiraError('Creating a work item', res.status, await detail(res));
      const created = await res.json();
      if (fallback && description) await addComment(created.id, description);
      return { id: String(created.id), key: created.key };
    },

    addComment,

    async addLabels(idOrKey, labels) {
      const res = await principal.requestJira(route`/rest/api/3/issue/${idOrKey}`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ update: { labels: labels.map((l) => ({ add: l })) } }),
      });
      if (!res.ok) throw new JiraError('Adding a label', res.status, await detail(res));
    },
  };
}
