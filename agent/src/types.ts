/** One notice. The body is kept page by page. */
export interface Notice {
  id: string;
  title: string;
  /** Where the original can be found. Real notices are linked, never stored in the repository. */
  url?: string;
  /** True for the made-up example notice */
  mock: boolean;
  pages: NoticePage[];
}

export interface NoticePage {
  page: number;
  text: string;
}

/** A pair of twin applicants. They differ in exactly one fact, so one qualifies and the other does not. */
export interface TwinPair {
  id: string;
  /** Which notice the pair is checked against */
  notice: string;
  /** Short name for lists, e.g. 'Car value' (in Korean; see `en` for the English label) */
  title: string;
  /** What they apply for, e.g. 'national rental housing, general supply' */
  applyFor: string;
  /** Facts both twins share: [label, value] */
  base: [string, string][];
  /** The one fact that differs */
  differ: {label: string; a: string; b: string};
  /** Answer key: may this twin apply? */
  truth: {a: boolean; b: boolean};
  /** Where the rule that separates them is written */
  rule: {
    /** Pages that state the rule. List every page if the same rule appears on several. */
    pages: number[];
    /** The sentence, copied from the notice */
    quote: string;
    /** One-line gist, e.g. 'car value of 31.5M won or less' */
    gist: string;
  };
  /**
   * Who checked the answer key.
   * draft: written from the notice · rechecked: compared again, line by line, with the source page · owner: reviewed by the project owner
   */
  checked: 'draft' | 'rechecked' | 'owner';
  /** English labels for the UI. The question sent to the agent always uses the Korean side, because the notices are Korean. */
  en?: {
    title: string;
    applyFor: string;
    base: [string, string][];
    differ: {label: string; a: string; b: string};
    gist: string;
  };
}

/** One experiment: notices, twin pairs, and what changes between the two phases. */
export interface ExperimentSet {
  id: string;
  title: string;
  title_en?: string;
  /** True for made-up data. The UI labels it as example runs. */
  mock: boolean;
  /**
   * url: the page that announces the notice, pdf: the file itself (fetched by `npm run ingest`).
   * role: `tune` notices are used while fixing the agent; `holdout` notices are only used for the final check.
   */
  notices: {id: string; title: string; title_en?: string; url?: string; pdf?: string; pageCount?: number; role?: 'tune' | 'holdout'}[];
  pairs: TwinPair[];
  phases: Record<Phase, {label: string; rx: RxId[]; note: string; note_en?: string}>;
}

export type Phase = 'before' | 'after';
export type Twin = 'a' | 'b';

/**
 * A prescription. Only one thing is changed at a time.
 * The first three match causes of a wrong answer. narrow-reading is for answers that are right but read far too much.
 */
export type RxId = 'open-rule' | 'compare-numbers' | 'cite-deciding-rule' | 'narrow-reading';

/** The agent's final answer */
export interface Answer {
  eligible: boolean;
  reason: string;
  evidence_quote: string;
  evidence_page: number | null;
}

export interface Usage {
  /** All input tokens, including cache reads and cache writes */
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  /** The part of the output tokens spent on thinking */
  reasoning: number;
}

export interface ToolCall {
  id: string;
  name: ToolName;
  input: Record<string, unknown>;
}

export type ToolName = 'search_notice' | 'read_pages';

/** One step: a model call or a tool run. Times are milliseconds from the start of the run. */
export type Step = ChatStep | ToolStep;

export interface ChatStep {
  kind: 'chat';
  start_ms: number;
  end_ms: number;
  /** Time to the first chunk */
  ttft_ms?: number;
  model: string;
  response_id?: string;
  stop_reason: string | null;
  usage: Usage;
  /** What the model wrote (clipped) */
  text: string;
  tool_calls: ToolCall[];
}

export interface ToolStep {
  kind: 'tool';
  start_ms: number;
  end_ms: number;
  call_id: string;
  name: ToolName;
  input: Record<string, unknown>;
  /** Pages opened by read_pages, or pages listed in the result of search_notice */
  pages: number[];
  /** The start of the result. The full text of the notice is never recorded. */
  output_preview: string;
  output_chars: number;
  is_error: boolean;
}

/** The record of one run for one applicant */
export interface RunRecord {
  id: string;
  set: string;
  phase: Phase;
  rx: RxId[];
  pair: string;
  twin: Twin;
  repeat: number;
  driver: 'mock' | 'claude';
  model: string;
  effort?: string;
  /** Shared by the two twins. Sentry Conversations groups them by this id. */
  conversation_id: string;
  started_at: string;
  duration_ms: number;
  /** Time it took the agent process to start. Not counted in the run time. */
  spawn_ms?: number;
  system: string;
  question: string;
  steps: Step[];
  answer: Answer | null;
  answer_raw: string;
  usage: Usage;
  /** Computed from public list prices. Nothing is billed per call when the run uses a subscription. */
  cost_usd_estimate: number;
  /** environment: the Sentry environment this trace was sent to. Pulling traces back only looks there. */
  sentry?: {trace_id: string; org?: string; sent_at: string; environment?: string};
  error?: string;
}

/** Cause. Decided by code. */
export type Cause =
  | 'ok'
  | 'rule-page-not-opened'
  | 'opened-but-misapplied'
  | 'right-but-wrong-evidence'
  | 'no-answer';

export const CAUSE_LABEL: Record<Cause, string> = {
  ok: 'split correctly',
  'rule-page-not-opened': 'rule page never opened',
  'opened-but-misapplied': 'opened, then misapplied',
  'right-but-wrong-evidence': 'right answer, wrong evidence',
  'no-answer': 'no answer',
};

export const RX_LABEL: Record<RxId, string> = {
  'open-rule': 'open the page that states each criterion',
  'compare-numbers': 'put the threshold and the applicant value side by side',
  'cite-deciding-rule': 'cite the page that decided the answer',
  'narrow-reading': 'read only the pages you searched for, not front to back',
};

/** The prescription that matches each cause */
export const RX_FOR: Partial<Record<Cause, RxId>> = {
  'rule-page-not-opened': 'open-rule',
  'opened-but-misapplied': 'compare-numbers',
  'right-but-wrong-evidence': 'cite-deciding-rule',
};

/** One aligned row */
export interface AlignedRow {
  a: number | null;
  b: number | null;
  /** same: same tool, same input · differ: different calls at the same position · only-a / only-b: one side only */
  rel: 'same' | 'differ' | 'only-a' | 'only-b';
}

/** The result of the autopsy for one pair */
export interface Verdict {
  pair: string;
  phase: Phase;
  repeat: number;
  answers: {a: boolean | null; b: boolean | null};
  truth: {a: boolean; b: boolean};
  /** Did both twins get the same answer? If so, one of them is wrong. */
  same_answer: boolean;
  correct: {a: boolean; b: boolean};
  cause: Cause;
  /** Which twin is at fault. For wrong evidence, the twin whose evidence is off. */
  at_fault: Twin[];
  rule_pages: number[];
  /** Pages opened with read_pages */
  opened: {a: number[]; b: number[]};
  /** True if a rule page showed up in search results but was never opened */
  glimpsed_only: {a: boolean; b: boolean};
  /** The page each twin cited as evidence */
  cited: {a: number | null; b: number | null};
  rows: AlignedRow[];
  /** The first row where the two traces actually differ. null if they are identical. */
  diverged_at: number | null;
  /** Where they should have split */
  should_diverge: {
    kind: 'never-opened' | 'at-row' | 'diverged';
    /** For at-row and diverged: the first row that opens a rule page */
    row: number | null;
    text: string;
  };
  /** The prescription to try next */
  rx: RxId | null;
}
