import type {Driver, RateLimit} from './driver.ts';
import {estimateCostUsd} from './pricing.ts';
import {parseAnswer, question, systemPrompt} from './prompt.ts';
import {runTool} from './tools.ts';
import type {ExperimentSet, Notice, Phase, RunRecord, Twin, TwinPair} from './types.ts';

/** Start time of example records. It means nothing; it only makes the same script always produce the same record. */
export const MOCK_STARTED_AT = '2026-12-26T00:00:00.000Z';

export interface RunInput {
  set: ExperimentSet;
  pair: TwinPair;
  notice: Notice;
  phase: Phase;
  twin: Twin;
  repeat: number;
  driver: Driver;
  /** Marks one batch of runs, so a re-run does not land in an old conversation in Sentry */
  stamp: string;
}

/** Asks the agent about one applicant and returns the step-by-step record. */
export async function runOne(input: RunInput): Promise<{record: RunRecord; rate_limit?: RateLimit}> {
  const {set, pair, notice, phase, twin, repeat, driver} = input;
  const rx = set.phases[phase].rx;
  const system = systemPrompt(rx);
  const ask = question(pair, twin);
  const started = new Date();
  const out = await driver.run({
    system,
    question: ask,
    callTool: (name, args) => runTool(notice, name, args),
    key: {phase, pair: pair.id, twin, repeat},
  });
  // The run starts once the agent process is up.
  // Example records get a fixed time so the files never change. Only the sender moves it to now when sending to Sentry.
  const started_at = driver.name === 'mock' ? MOCK_STARTED_AT : new Date(started.getTime() + (out.spawn_ms ?? 0)).toISOString();
  const record: RunRecord = {
    id: `${set.id}/${phase}/${pair.id}/${twin}/r${repeat}`,
    set: set.id,
    phase,
    rx,
    pair: pair.id,
    twin,
    repeat,
    driver: driver.name,
    model: driver.model,
    effort: driver.effort,
    // Both twins use the same id.
    conversation_id: `${set.id}.${pair.id}.${phase}.r${repeat}.${input.stamp}`,
    started_at,
    duration_ms: out.duration_ms,
    spawn_ms: out.spawn_ms,
    system,
    question: ask,
    steps: out.steps,
    answer: parseAnswer(out.final_text),
    answer_raw: out.final_text,
    usage: out.usage,
    cost_usd_estimate: out.cost_usd ?? estimateCostUsd(driver.model, out.usage),
    error: out.error,
  };
  return {record, rate_limit: out.rate_limit};
}
