/**
 * Runs the autopsy on the saved records and writes the log file the UI reads. No model is called.
 *
 *   npm run autopsy -- --set mock
 *   npm run autopsy -- --set real --source sentry   (autopsy on traces pulled back from Sentry; run `npm run pull` first)
 */
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {args, loadEnv, ROOT} from '../src/env.ts';
import {buildJournal} from '../src/journal.ts';
import {loadRecords, loadSet, write} from '../src/store.ts';
import {CAUSE_LABEL} from '../src/types.ts';
import type {Cause, Phase} from '../src/types.ts';

loadEnv();
const flags = args();
const setId = String(flags.set ?? 'mock');
const source = String(flags.source ?? 'local');
const set = loadSet(setId);
const records = loadRecords(source === 'sentry' ? `${setId}.sentry` : setId).map((record) => ({...record, set: setId}));
if (records.length === 0) {
  console.error(`No records for ${setId}. Run "npm run record -- --set ${setId} --phase before" first.`);
  process.exit(1);
}

const journal = buildJournal(set, records);
const dataDir = join(ROOT, 'app', 'public', 'data');
write(join(dataDir, `${setId}.json`), journal);

// Keep the list of logs the UI can open up to date.
const indexFile = join(dataDir, 'index.json');
const index: {sets: {id: string; title: string; mock: boolean}[]} = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : {sets: []};
index.sets = [...index.sets.filter((each) => each.id !== setId), {id: setId, title: set.title, mock: set.mock}].sort((x, y) => Number(x.mock) - Number(y.mock));
write(indexFile, index);

for (const phase of ['before', 'after'] as Phase[]) {
  const summary = journal.summary[phase];
  if (!summary) continue;
  const causes = (Object.entries(summary.causes) as [Cause, number][]).filter(([, count]) => count > 0).map(([cause, count]) => `${CAUSE_LABEL[cause]} ${count}`).join(' · ');
  console.log(
    `${phase}: ${summary.pairs_ok}/${summary.pairs} pairs split correctly (${causes}) · median run ${(summary.median_ms / 1000).toFixed(1)}s, ${Math.round(summary.median_tokens)} tokens, ${summary.median_tool_calls} tool calls · total ${summary.total_tokens} tokens, est. $${summary.total_cost_usd.toFixed(2)}`,
  );
}
for (const verdict of journal.verdicts) {
  const pair = journal.pairs.find((each) => each.id === verdict.pair)!;
  const said = (value: boolean | null) => (value === null ? 'no answer' : value ? 'eligible' : 'not eligible');
  console.log(`  [${verdict.phase} r${verdict.repeat}] ${pair.en?.title ?? pair.title}: A ${said(verdict.answers.a)} · B ${said(verdict.answers.b)} → ${CAUSE_LABEL[verdict.cause]}. ${verdict.should_diverge.text}`);
}
for (const gap of journal.gaps) console.log(`  gap: ${gap}`);

// When the autopsy ran on traces from Sentry, compare it with the autopsy on the local records.
if (source === 'sentry') {
  const local = buildJournal(set, loadRecords(setId));
  const key = (each: {phase: string; pair: string; repeat: number}) => `${each.phase}/${each.pair}/r${each.repeat}`;
  const mine = new Map(local.verdicts.map((each) => [key(each), each]));
  let same = 0;
  const differ: string[] = [];
  for (const verdict of journal.verdicts) {
    const other = mine.get(key(verdict));
    if (!other) continue;
    if (other.cause === verdict.cause && JSON.stringify(other.rows) === JSON.stringify(verdict.rows) && JSON.stringify(other.opened) === JSON.stringify(verdict.opened)) same += 1;
    else differ.push(key(verdict));
  }
  const missing = local.verdicts.filter((each) => !journal.verdicts.some((verdict) => key(verdict) === key(each))).map(key);
  console.log(`compared with local records: ${same} autopsies agree on cause, aligned rows and pages opened${differ.length > 0 ? `; different: ${differ.join(', ')}` : ''}${missing.length > 0 ? `; not in Sentry: ${missing.join(', ')}` : ''}`);
}
console.log(`wrote app/public/data/${setId}.json (records from ${source === 'sentry' ? 'Sentry' : 'local files'})`);
