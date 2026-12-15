#!/usr/bin/env node
/**
 * Send a sample incubator alarm to the Second Look web trigger.
 *
 *   SECOND_LOOK_ALARM_URL     web trigger URL (from `forge webtrigger create`)
 *   SECOND_LOOK_ALARM_SECRET  the same value as the encrypted Forge variable ALARM_SHARED_SECRET
 *
 * Default event: the course simulation's I3 CO2 fault (CO2 at 4.8 % for 5 min),
 * the same event the demo data records, so sending it again answers "duplicate".
 * Override any field:
 *
 *   node tools/simulate_alarm.mjs --incubator I1 --quantity temperature --value 38.2 \
 *        --start 2026-12-11T08:00:00Z --end 2026-12-11T08:03:00Z
 *   node tools/simulate_alarm.mjs --dry-run      # print the request, send nothing
 *
 * Thresholds are teaching values from the course, not clinical limits:
 * temperature 36.5-37.5 °C over 60 s, CO2 5.5-6.5 % over 120 s, O2 4.5-5.5 % over 120 s.
 */

const DEFAULT_EVENT = {
  incubatorId: 'I3',
  quantity: 'co2',
  value: 4.8,
  start: '2026-12-10T10:07:30Z',
  end: '2026-12-10T10:12:30Z',
};

const FLAGS = { '--incubator': 'incubatorId', '--quantity': 'quantity', '--value': 'value', '--start': 'start', '--end': 'end' };

function parseArgs(argv) {
  const event = { ...DEFAULT_EVENT };
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') { dryRun = true; continue; }
    if (a === '--help' || a === '-h') return { help: true };
    const field = FLAGS[a];
    if (!field || i + 1 >= argv.length) throw new Error(`Unknown or incomplete argument: ${a}`);
    const v = argv[i + 1];
    i += 1;
    event[field] = field === 'value' ? Number(v) : v;
  }
  return { event, dryRun };
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  if (args.help) {
    console.log('Usage: node tools/simulate_alarm.mjs [--incubator I3] [--quantity co2|temperature|o2] [--value 4.8] [--start ISO] [--end ISO] [--dry-run]');
    return;
  }
  const url = process.env.SECOND_LOOK_ALARM_URL;
  const secret = process.env.SECOND_LOOK_ALARM_SECRET;
  const body = JSON.stringify(args.event);

  if (args.dryRun) {
    console.log(`POST ${url || '<SECOND_LOOK_ALARM_URL>'}`);
    console.log('Authorization: Bearer <SECOND_LOOK_ALARM_SECRET>');
    console.log(body);
    return;
  }
  if (!url || !secret) {
    console.error('Set SECOND_LOOK_ALARM_URL and SECOND_LOOK_ALARM_SECRET first (see README). Use --dry-run to only print the request.');
    process.exit(2);
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    console.error('SECOND_LOOK_ALARM_URL is not a valid URL.');
    process.exit(2);
  }
  if (parsed.protocol !== 'https:' && parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    console.error('Refusing to send the secret over plain HTTP.');
    process.exit(2);
  }

  console.log(`Sending ${body}`);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
    body,
  });
  const text = await res.text();
  console.log(`HTTP ${res.status}`);
  console.log(text);
  if (!res.ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`Request failed: ${e.message}`);
  process.exit(1);
});
