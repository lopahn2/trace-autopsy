import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import type {Script} from './driver-mock.ts';
import {ROOT} from './env.ts';
import type {ExperimentSet, Notice, NoticePage, Phase, RunRecord, Twin} from './types.ts';

const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

export function write(file: string, value: unknown): void {
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`);
}

/** The example set lives in mock/, real sets in sets/<id>.json. */
export function loadSet(id: string): ExperimentSet {
  const file = id === 'mock' ? join(ROOT, 'mock', 'set.json') : join(ROOT, 'sets', `${id}.json`);
  if (!existsSync(file)) throw new Error(`Experiment set not found: ${file}`);
  return read<ExperimentSet>(file);
}

/**
 * The body of a notice. The example notice is in mock/notices/ and is part of the repository.
 * Real notices are in notices/<id>/pages.json and are not committed (`npm run ingest` creates them).
 */
export function loadNotice(set: ExperimentSet, id: string): Notice {
  const meta = set.notices.find((each) => each.id === id);
  if (!meta) throw new Error(`Set ${set.id} has no notice ${id}.`);
  const file = set.mock ? join(ROOT, 'mock', 'notices', `${id}.json`) : join(ROOT, 'notices', id, 'pages.json');
  if (!existsSync(file)) {
    throw new Error(`Notice text not found: ${file}\nReal notices are not committed. Fetch them with "npm run ingest -- --set ${set.id}".`);
  }
  const pages = read<{pages: NoticePage[]}>(file).pages;
  return {id, title: meta.title, url: meta.url, mock: set.mock, pages};
}

export function loadScript(): Script {
  return read<Script>(join(ROOT, 'mock', 'script.json'));
}

export const recordsDir = (set: string) => join(ROOT, 'records', set);

export function recordFile(set: string, phase: Phase, pair: string, twin: Twin, repeat: number): string {
  return join(recordsDir(set), phase, `${pair}.${twin}.r${repeat}.json`);
}

export function saveRecord(record: RunRecord): string {
  const file = recordFile(record.set, record.phase, record.pair, record.twin, record.repeat);
  write(file, record);
  return file;
}

export function loadRecords(set: string): RunRecord[] {
  const out: RunRecord[] = [];
  for (const phase of ['before', 'after'] as Phase[]) {
    const dir = join(recordsDir(set), phase);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      if (name.endsWith('.json')) out.push(read<RunRecord>(join(dir, name)));
    }
  }
  return out;
}
