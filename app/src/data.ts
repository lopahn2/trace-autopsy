import type {Journal} from '../../agent/src/journal.ts';
import type {Phase, Verdict} from '../../agent/src/types.ts';

export type {Journal};
export type Run = Journal['runs'][string];

export interface SetEntry {
  id: string;
  title: string;
  mock: boolean;
}

/** The records are JSON files shipped with the build. Nothing is fetched from a server. */
export async function loadIndex(): Promise<SetEntry[]> {
  const response = await fetch('./data/index.json');
  if (!response.ok) throw new Error('Could not read the list of logs. Run "npm run demo" first.');
  return ((await response.json()) as {sets: SetEntry[]}).sets;
}

export async function loadJournal(id: string): Promise<Journal> {
  const response = await fetch(`./data/${id}.json`);
  if (!response.ok) throw new Error(`Could not read the "${id}" log.`);
  return (await response.json()) as Journal;
}

export const runId = (journal: Journal, phase: Phase, pair: string, twin: 'a' | 'b', repeat: number) =>
  `${journal.set.id}/${phase}/${pair}/${twin}/r${repeat}`;

export function verdictsOf(journal: Journal, pair: string, phase: Phase): Verdict[] {
  return journal.verdicts.filter((each) => each.pair === pair && each.phase === phase).sort((x, y) => x.repeat - y.repeat);
}

export const count = (value: number) => Math.round(value).toLocaleString('en-US');
export const dollars = (value: number) => `$${value.toFixed(value < 1 ? 3 : 2)}`;

export function sentryTraceUrl(org: string, traceId: string): string {
  return `https://${org}.sentry.io/explore/traces/trace/${traceId}/`;
}
