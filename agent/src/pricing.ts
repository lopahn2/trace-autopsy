import type {Usage} from './types.ts';

/**
 * Estimated cost from public list prices (US dollars per million tokens).
 * A subscription is not billed per call, so this is what the run would have cost through the API.
 * Cache reads are priced at 0.05x the input price and cache writes at 2x (one-hour cache).
 * The prices were checked against the costUSD that Claude Code reports per run (2026-12-26, claude-opus-5-6).
 */
const PRICE: Record<string, {input: number; output: number}> = {
  'claude-opus-5-6': {input: 4, output: 20},
  'claude-opus-5-5': {input: 4, output: 20},
  'claude-sonnet-5-5': {input: 2, output: 10},
  'claude-haiku-5-5': {input: 0.1, output: 0.5},
  // The fake model of the example mode. Opus prices, so the numbers land in a realistic range.
  'mock-model': {input: 4, output: 20},
};

const CACHE_READ = 0.05;
const CACHE_WRITE = 2;

export function estimateCostUsd(model: string, usage: Usage): number {
  const price = PRICE[model] ?? PRICE['claude-opus-5-6']!;
  const fresh = Math.max(0, usage.input - usage.cache_read - usage.cache_write);
  const input = fresh + usage.cache_read * CACHE_READ + usage.cache_write * CACHE_WRITE;
  return (input * price.input + usage.output * price.output) / 1_000_000;
}

export function addUsage(into: Usage, more: Usage): Usage {
  into.input += more.input;
  into.output += more.output;
  into.cache_read += more.cache_read;
  into.cache_write += more.cache_write;
  into.reasoning += more.reasoning;
  return into;
}

export const zeroUsage = (): Usage => ({input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0});
