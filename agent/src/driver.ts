import type {ToolResult} from './tools.ts';
import type {ChatStep, ToolStep, Usage} from './types.ts';

/**
 * The place where the model is called. Canned responses (mock) and real calls (claude) plug in the same way.
 * A driver reports each finished step; recording and sending to Sentry are done by the caller.
 */
export interface Driver {
  name: 'mock' | 'claude';
  model: string;
  effort?: string;
  run(input: DriverInput): Promise<DriverOutput>;
}

export interface DriverInput {
  system: string;
  question: string;
  /** Runs a tool for real. Whatever the driver, the same tools read the same notice. */
  callTool(name: string, input: Record<string, unknown>): ToolResult;
  /** Only used by the mock driver, to pick its script */
  key: {phase: string; pair: string; twin: string; repeat: number};
}

export interface DriverOutput {
  /** Times are milliseconds from the start of the run */
  steps: (ChatStep | ToolStep)[];
  duration_ms: number;
  spawn_ms?: number;
  /** The model's last message */
  final_text: string;
  usage: Usage;
  /** Given when the driver knows the cost. Otherwise it is computed from the price list. */
  cost_usd?: number;
  /** Subscription limit status. Only real calls report it. */
  rate_limit?: RateLimit;
  error?: string;
}

export interface RateLimit {
  status: string;
  five_hour?: number;
  seven_day?: number;
  using_overage: boolean;
  overage_status?: string;
  resets_at?: number;
}

const PREVIEW = 280;

/** Keeps only the start of a tool result. The body of a notice is never copied into a record. */
export function preview(text: string): string {
  const flat = text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  return flat.length > PREVIEW ? `${flat.slice(0, PREVIEW)}…` : flat;
}

export function clip(text: string, max = 900): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}
