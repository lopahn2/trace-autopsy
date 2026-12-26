/**
 * Asks the agent about each twin and saves the records.
 *
 *   npm run record -- --set mock --phase before
 *   npm run record -- --set real --phase before --driver claude --pairs n1-car,n1-income --repeats 3
 *
 * --driver   mock (canned responses) or claude (real calls). Defaults to AGENT_DRIVER, then mock
 * --pairs    ids of the pairs to run. Default: all
 * --notice   only the pairs of that notice
 * --repeats  how many times to run each pair (default 1)
 * --force    re-run even if a record exists. Without it existing records are skipped, so an interrupted batch can resume
 * --no-sentry  do not send, even if a DSN is set
 */
import {existsSync, readFileSync} from 'node:fs';
import {claudeDriver} from '../src/driver-claude.ts';
import {mockDriver} from '../src/driver-mock.ts';
import type {Driver, RateLimit} from '../src/driver.ts';
import {args, loadEnv} from '../src/env.ts';
import {runOne} from '../src/run.ts';
import {environmentFor, flushSentry, initSentry, sendRun, sentryEnvironment} from '../src/sentry.ts';
import {loadNotice, loadScript, loadSet, recordFile, saveRecord} from '../src/store.ts';
import type {Notice, Phase, RunRecord, Twin} from '../src/types.ts';

const envFile = loadEnv();
const flags = args();
const setId = String(flags.set ?? 'mock');
const phase = String(flags.phase ?? 'before') as Phase;
if (phase !== 'before' && phase !== 'after') throw new Error('--phase must be before or after');
const repeats = Number(flags.repeats ?? 1);
const only = typeof flags.pairs === 'string' ? flags.pairs.split(',') : null;
const onlyNotice = typeof flags.notice === 'string' ? flags.notice : null;
const driverName = String(flags.driver ?? process.env.AGENT_DRIVER ?? 'mock');

// Where to stop so the subscription limit is not used up: share (0 to 1) of the five-hour and seven-day windows.
const STOP_5H = Number(process.env.USAGE_STOP_5H ?? 0.8);
const STOP_7D = Number(process.env.USAGE_STOP_7D ?? 0.7);

const set = loadSet(setId);
const driver: Driver =
  driverName === 'claude'
    ? claudeDriver({model: process.env.AGENT_MODEL ?? 'claude-opus-5-6', effort: process.env.AGENT_EFFORT ?? 'xhigh'})
    : mockDriver(loadScript());
if (driverName !== 'claude' && driverName !== 'mock') throw new Error('--driver must be mock or claude');
if (driver.name === 'mock' && !set.mock) throw new Error('Real notices have no canned responses. Use --driver claude.');

const sentry = flags['no-sentry'] ? false : initSentry(environmentFor(set.mock));
// Marks this batch. Example records get a fixed mark so the files never change.
const now = Date.now().toString(36);
const stamp = driver.name === 'mock' ? 'example' : now;
const pairs = set.pairs.filter((pair) => (!only || only.includes(pair.id)) && (!onlyNotice || pair.notice === onlyNotice));
const notices = new Map<string, Notice>();

console.log(`set ${set.id} · ${phase} · prescription: ${set.phases[phase].rx.join(', ') || 'none'}`);
console.log(`driver ${driver.name} (${driver.model}${driver.effort ? `, ${driver.effort}` : ''}) · ${pairs.length} pairs × ${repeats} · Sentry ${sentry ? 'on' : 'off'}${envFile ? ` · settings ${envFile}` : ''}`);

let stopped: string | null = null;
let ran = 0;
let skipped = 0;

outer: for (const pair of pairs) {
  if (!notices.has(pair.notice)) notices.set(pair.notice, loadNotice(set, pair.notice));
  const notice = notices.get(pair.notice)!;
  for (let repeat = 1; repeat <= repeats; repeat += 1) {
    const done: Partial<Record<Twin, RunRecord>> = {};
    for (const twin of ['a', 'b'] as Twin[]) {
      const file = recordFile(set.id, phase, pair.id, twin, repeat);
      if (existsSync(file) && !flags.force) {
        const kept = JSON.parse(readFileSync(file, 'utf8')) as RunRecord;
        // After the prescription or the model changes, old records must not be reused. Skip only runs made under the same conditions.
        const same =
          JSON.stringify(kept.rx) === JSON.stringify(set.phases[phase].rx) && kept.driver === driver.name && kept.model === driver.model && (kept.effort ?? '') === (driver.effort ?? '');
        if (same) {
          done[twin] = kept;
          skipped += 1;
          continue;
        }
        console.log(`  ↻ ${pair.id} ${twin.toUpperCase()} r${repeat}: the existing record was made under other conditions (prescription ${kept.rx.join(', ') || 'none'}, ${kept.model}). Running again.`);
      }
      const {record, rate_limit} = await runOne({set, pair, notice, phase, twin, repeat, driver, stamp});
      // The twins share a conversation id. If the other twin already ran, reuse its id.
      const other = done[twin === 'a' ? 'b' : 'a'];
      if (other) record.conversation_id = other.conversation_id;
      if (record.error && record.steps.length === 0) {
        console.log(`  ✗ ${pair.id} ${twin.toUpperCase()} r${repeat}: ${record.error}`);
        stopped = record.error;
        break outer;
      }
      saveRecord(record);
      done[twin] = record;
      ran += 1;
      console.log(line(record, pair.truth[twin], rate_limit));
      const why = overLimit(rate_limit);
      if (why) {
        stopped = why;
        // Do not stop with half a pair: finish the other twin first (unless overage has started).
        if (rate_limit?.using_overage || twin === 'b') break outer;
      }
    }
    // When both exist, send them to Sentry, tagged with whether their answers were equal.
    if (sentry && done.a && done.b) {
      const equal = done.a.answer !== null && done.b.answer !== null && done.a.answer.eligible === done.b.answer.eligible;
      for (const twin of ['a', 'b'] as Twin[]) {
        const record = done[twin]!;
        if (record.sentry) continue;
        // Example records have a fixed time. Send them as if they had just finished (Sentry rejects spans that are too old).
        const sending =
          record.driver === 'mock'
            ? {...record, started_at: new Date(Date.now() - record.duration_ms).toISOString(), conversation_id: `${record.conversation_id}.${now}`}
            : record;
        const trace_id = sendRun(sending, {pair_title: pair.title, expected: pair.truth[twin], twin_answer_equal: equal});
        record.sentry = {trace_id, org: process.env.SENTRY_ORG, sent_at: new Date().toISOString(), environment: sentryEnvironment()};
        saveRecord(record);
      }
      // Wait until each pair has gone out. Queuing everything and flushing at the end can drop some.
      await flushSentry();
    }
    if (stopped) break outer;
  }
}

const flushed = await flushSentry();
console.log(`${ran} runs made, ${skipped} skipped (already recorded)${sentry ? ` · Sentry ${flushed ? 'sent' : 'did not finish sending in time'}` : ''}`);
if (stopped) {
  console.log(`Stopped: ${stopped}`);
  console.log('Run the same command again to continue with what is left.');
  process.exitCode = 2;
}

function line(record: RunRecord, truth: boolean, limit?: RateLimit): string {
  const tools = record.steps.filter((step) => step.kind === 'tool');
  const opened = [...new Set(tools.filter((step) => step.kind === 'tool' && step.name === 'read_pages').flatMap((step) => (step.kind === 'tool' ? step.pages : [])))].sort((x, y) => x - y);
  const said = record.answer === null ? 'no answer' : record.answer.eligible ? 'eligible' : 'not eligible';
  const mark = record.answer !== null && record.answer.eligible === truth ? '○' : '×';
  const usage = limit ? ` · limit 5h ${pct(limit.five_hour)} 7d ${pct(limit.seven_day)}` : '';
  return `  ${mark} ${record.pair} ${record.twin.toUpperCase()} r${record.repeat}: ${said} (key: ${truth ? 'eligible' : 'not eligible'}) · cites p. ${record.answer?.evidence_page ?? '-'} · ${tools.length} tool calls · read p. ${opened.join(',') || '-'} · ${(record.duration_ms / 1000).toFixed(1)}s · ${record.usage.input + record.usage.output} tokens · $${record.cost_usd_estimate.toFixed(3)}${usage}`;
}

function pct(value?: number): string {
  return value === undefined ? '?' : `${Math.round(value * 100)}%`;
}

/** Stops near the subscription limit. Overage (the part that costs money) stops everything at once. */
function overLimit(limit?: RateLimit): string | null {
  if (!limit) return null;
  if (limit.using_overage) return 'Overage has started. It may cost money, so everything was stopped at once.';
  if (limit.status === 'rejected') return 'The subscription limit was reached.';
  if (limit.five_hour !== undefined && limit.five_hour >= STOP_5H) return `${pct(limit.five_hour)} of the five-hour limit is used (stop line ${pct(STOP_5H)}).`;
  if (limit.seven_day !== undefined && limit.seven_day >= STOP_7D) return `${pct(limit.seven_day)} of the seven-day limit is used (stop line ${pct(STOP_7D)}).`;
  return null;
}
