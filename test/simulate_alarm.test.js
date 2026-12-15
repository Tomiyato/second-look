import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateAlarm, checkSecret } from '../src/lib/incidents.js';

const script = fileURLToPath(new URL('../tools/simulate_alarm.mjs', import.meta.url));

function runScript(args, env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

test('simulator sends a valid alarm with the bearer secret from the environment', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, headers: req.headers, body });
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end('{"status":"accepted"}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const r = await runScript(['--quantity', 'temperature', '--value', '38.2', '--end', '2026-12-10T10:09:00Z'], {
      SECOND_LOOK_ALARM_URL: `http://127.0.0.1:${port}/hook`,
      SECOND_LOOK_ALARM_SECRET: 'local-test-secret',
    });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /HTTP 202/);
    assert.equal(r.out.includes('local-test-secret'), false, 'secret must not be printed');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].method, 'POST');
    assert.equal(checkSecret({ authorization: [seen[0].headers.authorization] }, 'local-test-secret'), 'ok');
    const v = validateAlarm(JSON.parse(seen[0].body));
    assert.equal(v.ok, true);
    assert.equal(v.alarm.quantity, 'temperature');
  } finally {
    server.close();
  }
});

test('simulator default event is a valid alarm; missing env is an error', async () => {
  const dry = await runScript(['--dry-run'], { SECOND_LOOK_ALARM_URL: '', SECOND_LOOK_ALARM_SECRET: '' });
  assert.equal(dry.code, 0);
  const body = JSON.parse(dry.out.trim().split('\n').at(-1));
  assert.equal(validateAlarm(body).ok, true);
  const missing = await runScript([], { SECOND_LOOK_ALARM_URL: '', SECOND_LOOK_ALARM_SECRET: '' });
  assert.equal(missing.code, 2);
});

test('simulator refuses plain HTTP to a remote host', async () => {
  const r = await runScript([], { SECOND_LOOK_ALARM_URL: 'http://example.com/x', SECOND_LOOK_ALARM_SECRET: 's' });
  assert.equal(r.code, 2);
  assert.match(r.err, /plain HTTP/);
});
