/**
 * Web trigger: receives an incubator alarm event (Function 2).
 *
 * POST JSON {incubatorId, quantity, value, start, end}
 * Header   Authorization: Bearer <ALARM_SHARED_SECRET>
 *
 * The secret is an encrypted Forge environment variable
 * (forge variables set --encrypt ALARM_SHARED_SECRET), never stored in code.
 * Responses are static (manifest `outputs`), so no data leaves through them.
 * No user is attached to a web trigger, so Jira calls run as the app.
 */
import { asApp } from '@forge/api';
import { kvsStore } from './adapters/store.js';
import { jiraClient } from './adapters/jira.js';
import { checkSecret, parseWebtriggerBody, validateAlarm } from './lib/incidents.js';
import { processAlarm, SETTING_INCIDENT_PROJECT } from './lib/workflows.js';

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;

export async function alarmTrigger(event) {
  const auth = checkSecret(event?.headers, process.env.ALARM_SHARED_SECRET);
  if (auth !== 'ok') {
    console.warn(`alarm rejected: ${auth}`);
    return { outputKey: auth }; // 'unauthorized' | 'not-configured'
  }
  if (String(event?.method || '').toUpperCase() !== 'POST') return { outputKey: 'method-not-allowed' };

  const parsed = parseWebtriggerBody(event?.body);
  if (!parsed.ok) {
    console.warn(`alarm rejected: ${parsed.reason}`);
    return { outputKey: 'bad-request' };
  }
  const v = validateAlarm(parsed.value);
  if (!v.ok) {
    console.warn(`alarm rejected (${v.status}): ${v.errors.map((e) => `${e.field}: ${e.message}`).join(' | ')}`);
    return { outputKey: v.status === 422 ? 'not-an-alarm' : 'bad-request' };
  }

  try {
    const projectKey = process.env.ALARM_PROJECT_KEY || (await kvsStore.getSetting(SETTING_INCIDENT_PROJECT));
    if (!PROJECT_KEY_RE.test(projectKey || '')) {
      console.warn('alarm rejected: no project configured for incidents');
      return { outputKey: 'no-project' };
    }
    const r = await processAlarm(
      { store: kvsStore, jira: jiraClient(asApp()) },
      v.alarm,
      { projectKey, source: 'webtrigger', nowIso: new Date().toISOString() },
    );
    console.log(`alarm ${r.incident.id} ${r.duplicate ? 'duplicate' : 'recorded'}: check ${r.incident.checkIssueKey}, flagged [${r.flagged.join(', ')}]`
      + (r.failures.length ? `, comment failures ${JSON.stringify(r.failures)}` : ''));
    return { outputKey: r.duplicate ? 'duplicate' : 'accepted' };
  } catch (e) {
    console.error(`alarm processing failed: ${e?.message || e}`);
    return { outputKey: 'error' };
  }
}
