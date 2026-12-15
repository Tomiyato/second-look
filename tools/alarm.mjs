#!/usr/bin/env node
/**
 * One-command incubator alarm demo.
 *
 *   node tools/alarm.mjs setup --site example.atlassian.net   set secret, deploy, create web trigger, send one alarm
 *   node tools/alarm.mjs send                                 send another new alarm (--incubator I1|I2|I3, default I2)
 *   add --dry-run to print the steps without doing anything
 *
 * The secret is generated here, passed to Forge over stdin and kept with the
 * web trigger URL in .alarm.local.json (git-ignored). It is never printed.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const STATE = fileURLToPath(new URL('../.alarm.local.json', import.meta.url));

const argv = process.argv.slice(2);
const command = argv[0];
const dryRun = argv.includes('--dry-run');
const site = argv[argv.indexOf('--site') + 1];

function fail(message) {
  console.error(message);
  process.exit(1);
}

function forge(args, { input, capture } = {}) {
  console.log(`> forge ${args}`);
  if (dryRun) return '';
  const r = spawnSync(`forge ${args}`, {
    cwd: APP_DIR,
    shell: true,
    encoding: 'utf8',
    input,
    stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'],
  });
  if (r.status !== 0) {
    if (capture) console.log(r.stdout);
    fail(`Stopped: "forge ${args}" failed.`);
  }
  return r.stdout || '';
}

const incubator = argv.includes('--incubator') ? argv[argv.indexOf('--incubator') + 1] : 'I2';

/** A new temperature fault inside the demo culture window; a new time each run. */
function newEvent() {
  const start = new Date(Date.UTC(2026, 11, 11, 8, 0, 0) + (Math.floor(Date.now() / 1000) % 86400) * 1000);
  const end = new Date(start.getTime() + 3 * 60 * 1000);
  return { incubatorId: incubator, quantity: 'temperature', value: 38.2, start: start.toISOString(), end: end.toISOString() };
}

async function send({ url, secret }) {
  const event = newEvent();
  console.log(`Sending alarm: ${JSON.stringify(event)}`);
  if (dryRun) return;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
    body: JSON.stringify(event),
  });
  console.log(`HTTP ${res.status}`);
  console.log(await res.text());
  if (!res.ok) process.exitCode = 1;
}

async function setup() {
  if (!argv.includes('--site') || !/^[a-z0-9-]+\.atlassian\.net$/.test(site || '')) {
    fail('Give your site: node tools/alarm.mjs setup --site name.atlassian.net');
  }
  const secret = randomBytes(32).toString('hex');
  forge('variables set --encrypt --read-secret-value ALARM_SHARED_SECRET', { input: `${secret}\n` });
  forge('deploy');
  const out = forge(`webtrigger create --functionKey incubator-alarm --site ${site} --product Jira`, { capture: true });
  const url = dryRun ? '<url>' : out.match(/https:\/\/\S+/g)?.pop();
  if (!url) fail(`Could not find the web trigger URL in:\n${out}`);
  if (!dryRun) writeFileSync(STATE, JSON.stringify({ url, secret }), { mode: 0o600 });
  await send({ url, secret });
}

if (command === 'setup') {
  await setup();
} else if (command === 'send') {
  let state = { url: '<url>', secret: '' };
  try {
    state = JSON.parse(readFileSync(STATE, 'utf8'));
  } catch {
    if (!dryRun) fail('Run "node tools/alarm.mjs setup --site name.atlassian.net" first.');
  }
  await send(state);
} else {
  fail('Usage: node tools/alarm.mjs setup --site name.atlassian.net | send   [--dry-run]');
}
