import {autopsy, summarize} from './autopsy.ts';
import type {PhaseSummary} from './autopsy.ts';
import {systemPrompt} from './prompt.ts';
import type {ExperimentSet, Phase, RunRecord, TwinPair, Verdict} from './types.ts';

/** The one file the UI reads. It holds the records and the verdicts, so the page needs no server. */
export interface Journal {
  generated_at: string;
  set: Omit<ExperimentSet, 'pairs'>;
  pairs: TwinPair[];
  /** System prompts. The one after the fix has the prescription line appended. */
  prompts: Record<Phase, string>;
  /** Records, keyed by 'set/phase/pair/twin/rN' */
  runs: Record<string, Omit<RunRecord, 'system'>>;
  verdicts: Verdict[];
  summary: Record<Phase, PhaseSummary | null>;
  /**
   * The same summary split by notice role: `tune` notices were used while fixing the agent, `holdout` notices
   * only for the final check. Whether a fix works on notices it never saw shows on the holdout side.
   */
  by_role: Record<'tune' | 'holdout', Record<Phase, PhaseSummary | null>>;
  /** Which model produced the records */
  ran_with: {driver: string; model: string; effort?: string} | null;
  /** When present, the UI links each run to its Sentry trace */
  sentry: {org: string} | null;
  /** Gaps, such as a pair with only one twin recorded */
  gaps: string[];
}

export function buildJournal(set: ExperimentSet, records: RunRecord[]): Journal {
  const runs: Journal['runs'] = {};
  const verdicts: Verdict[] = [];
  const gaps: string[] = [];
  const used: Record<Phase, RunRecord[]> = {before: [], after: []};
  const key = (record: RunRecord) => `${record.phase}/${record.pair}/r${record.repeat}`;
  const groups = new Map<string, RunRecord[]>();
  for (const record of records) groups.set(key(record), [...(groups.get(key(record)) ?? []), record]);

  for (const [name, group] of groups) {
    const pair = set.pairs.find((each) => each.id === group[0]!.pair);
    if (!pair) {
      gaps.push(`${name}: this pair is not in the set (an old record).`);
      continue;
    }
    const a = group.find((record) => record.twin === 'a');
    const b = group.find((record) => record.twin === 'b');
    if (!a || !b) {
      gaps.push(`${name}: only one twin has a record.`);
      continue;
    }
    for (const record of [a, b]) {
      const {system: _system, ...rest} = record;
      runs[record.id] = rest;
      used[record.phase].push(record);
    }
    verdicts.push(autopsy(pair, a, b));
  }
  verdicts.sort((x, y) => order(set, x.pair) - order(set, y.pair) || x.phase.localeCompare(y.phase) * -1 || x.repeat - y.repeat);

  const roleOf = (pairId: string) => set.notices.find((notice) => notice.id === set.pairs.find((pair) => pair.id === pairId)?.notice)?.role ?? 'tune';
  const part = (role: 'tune' | 'holdout', phase: Phase) => {
    const runsOf = used[phase].filter((record) => roleOf(record.pair) === role);
    return runsOf.length > 0 ? summarize(verdicts.filter((each) => each.phase === phase && roleOf(each.pair) === role), runsOf) : null;
  };
  const first = records[0];
  const org = records.find((record) => record.sentry?.org)?.sentry?.org;
  const {pairs, ...meta} = set;
  return {
    // When the last run ended. Rebuilding from the same records gives the same file.
    generated_at: new Date(Math.max(0, ...records.map((record) => new Date(record.started_at).getTime() + record.duration_ms))).toISOString(),
    set: meta,
    pairs,
    prompts: {before: systemPrompt(set.phases.before.rx), after: systemPrompt(set.phases.after.rx)},
    runs,
    verdicts,
    summary: {
      before: used.before.length > 0 ? summarize(verdicts.filter((each) => each.phase === 'before'), used.before) : null,
      after: used.after.length > 0 ? summarize(verdicts.filter((each) => each.phase === 'after'), used.after) : null,
    },
    by_role: {
      tune: {before: part('tune', 'before'), after: part('tune', 'after')},
      holdout: {before: part('holdout', 'before'), after: part('holdout', 'after')},
    },
    ran_with: first ? {driver: first.driver, model: first.model, effort: first.effort} : null,
    sentry: org ? {org} : null,
    gaps,
  };
}

const order = (set: ExperimentSet, pair: string) => set.pairs.findIndex((each) => each.id === pair);
