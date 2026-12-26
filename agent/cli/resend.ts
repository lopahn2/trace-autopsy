/**
 * Re-sends runs that did not reach Sentry.
 *
 *   npm run resend -- --set real            only shows what is missing
 *   npm run resend -- --set real --send     sends what is missing
 *   npm run resend -- --set real --all --send   sends everything once, for an environment that has nothing yet
 *
 * Always look at the count before sending. On 2026-12-26 a listing fetched page by page without a stable order
 * made existing runs look missing, and 75 were sent twice. Traces cannot be deleted from Sentry. So:
 *   - the listing is fetched pair by pair, never paged (agent/src/sentry-api.ts),
 *   - nothing is sent without --send,
 *   - and more than ten missing runs are only sent together with --all.
 */
import {args, loadEnv} from '../src/env.ts';
import {findRuns, sentryAccess} from '../src/sentry-api.ts';
import {environmentFor, flushSentry, initSentry, sendRun} from '../src/sentry.ts';
import {loadRecords, loadSet, saveRecord} from '../src/store.ts';

loadEnv();
const flags = args();
const setId = String(flags.set ?? 'real');
const period = String(flags.period ?? '14d');
const access = sentryAccess();
const org = access.org;
const set = loadSet(setId);
const environment = typeof flags.env === 'string' ? flags.env : environmentFor(set.mock);

// Collect the trace ids of this set in that environment, pair by pair.
const runs = await findRuns(access, set, environment, period);
const there = new Set(runs.map((each) => each.trace));
const rows = runs.length;

const records = loadRecords(setId);
const missing = records.filter((record) => record.sentry?.environment !== environment || !there.has(record.sentry.trace_id));
console.log(`Sentry environment "${environment}": ${rows} runs (${there.size} traces). ${missing.length} of ${records.length} local records are not there.`);
for (const record of missing.slice(0, 12)) console.log(`  missing: ${record.id}`);
if (missing.length > 12) console.log(`  … and ${missing.length - 12} more`);

if (missing.length === 0 || !flags.send) {
  if (missing.length > 0) console.log('Add --send to send them.');
  process.exit(0);
}
if (missing.length > 10 && !flags.all) {
  console.log('More than ten are missing. The listing may be wrong, so nothing was sent. Add --all if you really mean to send them all.');
  process.exit(1);
}
if (!initSentry(environment)) throw new Error('SENTRY_DSN is required.');

let slow = 0;
for (const record of missing) {
  const pair = set.pairs.find((each) => each.id === record.pair);
  if (!pair) continue;
  // When moving to another environment, give the conversation a new id so it is not grouped with the old traces.
  if (record.sentry && record.sentry.environment !== environment && !record.conversation_id.endsWith(`.${environment}`)) {
    record.conversation_id = `${record.conversation_id}.${environment}`;
  }
  const other = records.find((each) => each.phase === record.phase && each.pair === record.pair && each.repeat === record.repeat && each.twin !== record.twin);
  const equal = other?.answer && record.answer ? other.answer.eligible === record.answer.eligible : undefined;
  const trace_id = sendRun(record, {pair_title: pair.title, expected: pair.truth[record.twin], twin_answer_equal: equal});
  record.sentry = {trace_id, org, sent_at: new Date().toISOString(), environment};
  saveRecord(record);
  // Wait for each one to go out. Queuing them all overflows the send buffer and some are dropped.
  if (!(await flushSentry())) slow += 1;
}
console.log(`Sent ${missing.length}.${slow > 0 ? ` ${slow} did not go out in time; check the count again.` : ''} They show up in Sentry within a minute or two.`);
