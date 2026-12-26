/**
 * Finds runs (agent spans) that reached Sentry.
 *
 * Asking for everything and paging through it drops or repeats rows when rows with the same timestamp straddle a page.
 * On 2026-12-26 that made existing traces look missing, and 75 runs were sent twice. So runs are queried pair by pair.
 * One pair has a few dozen runs at most, well under one page (100 rows). If a pair ever exceeds a page, this throws.
 */
import type {ExperimentSet, Phase, Twin} from './types.ts';

export interface FoundRun {
  trace: string;
  phase: Phase;
  pair: string;
  twin: Twin;
  repeat: number;
  at: string;
}

export interface SentryAccess {
  host: string;
  org: string;
  token: string;
}

export function sentryAccess(): SentryAccess {
  const org = process.env.SENTRY_ORG;
  const token = process.env.SENTRY_AUTH_TOKEN;
  if (!org || !token) throw new Error('SENTRY_ORG and SENTRY_AUTH_TOKEN are required. See .env.example.');
  return {host: process.env.SENTRY_API ?? 'https://us.sentry.io', org, token};
}

export async function sentryGet(access: SentryAccess, path: string, params: [string, string][]): Promise<unknown> {
  const url = new URL(`${access.host}/api/0/organizations/${access.org}/${path}`);
  for (const [key, value] of params) url.searchParams.append(key, value);
  const response = await fetch(url, {headers: {Authorization: `Bearer ${access.token}`}});
  if (!response.ok) throw new Error(`Sentry answered ${response.status}: ${path} ${(await response.text()).slice(0, 200)}`);
  return response.json();
}

const PAGE = 100;

/** Every run of this set in that environment, newest first. */
export async function findRuns(access: SentryAccess, set: ExperimentSet, environment: string, period: string): Promise<FoundRun[]> {
  const out: FoundRun[] = [];
  for (const pair of set.pairs) {
    const body = (await sentryGet(access, 'events/', [
      ['dataset', 'spans'],
      ['statsPeriod', period],
      ['query', `span.op:gen_ai.invoke_agent autopsy.set:${set.id} autopsy.pair:${pair.id} environment:${environment}`],
      ['sort', '-timestamp'],
      ['per_page', String(PAGE)],
      ...['trace', 'autopsy.twin', 'autopsy.phase', 'tags[autopsy.repeat,number]', 'timestamp'].map((field): [string, string] => ['field', field]),
    ])) as {data: Record<string, unknown>[]};
    if (body.data.length >= PAGE) {
      throw new Error(`${pair.id} has more than ${PAGE} runs, so not all were fetched. Use a shorter --period.`);
    }
    for (const row of body.data) {
      out.push({
        trace: String(row.trace),
        phase: String(row['autopsy.phase']) as Phase,
        pair: pair.id,
        twin: String(row['autopsy.twin']) as Twin,
        repeat: Number(row['tags[autopsy.repeat,number]'] ?? 1),
        at: String(row.timestamp),
      });
    }
  }
  return out;
}
