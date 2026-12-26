import {RX_FOR} from './types.ts';
import type {AlignedRow, Cause, RunRecord, Step, ToolStep, Twin, TwinPair, Verdict} from './types.ts';

/**
 * The twin autopsy. Aligns the two traces step by step, finds where they should have split, and names the cause.
 * No model is called. The only inputs are a fixed answer key and the page numbers of each rule.
 */
export function autopsy(pair: TwinPair, a: RunRecord, b: RunRecord): Verdict {
  // Tools requested by one model call have no meaningful order, so they are put in a common order first.
  const toolsA = placedTools(a.steps).map((each) => each.step);
  const toolsB = placedTools(b.steps).map((each) => each.step);
  const rows = align(toolsA.map(signature), toolsB.map(signature));
  const firstDiff = rows.findIndex((row) => row.rel !== 'same');
  const diverged_at = firstDiff >= 0 ? firstDiff : null;

  const answers = {a: a.answer?.eligible ?? null, b: b.answer?.eligible ?? null};
  const correct = {a: answers.a === pair.truth.a, b: answers.b === pair.truth.b};
  const opened = {a: openedPages(toolsA), b: openedPages(toolsB)};
  const cited = {a: a.answer?.evidence_page ?? null, b: b.answer?.evidence_page ?? null};
  const rulePages = pair.rule.pages;
  const sawRule = {a: rulePages.some((page) => opened.a.includes(page)), b: rulePages.some((page) => opened.b.includes(page))};
  const glimpsed_only = {
    a: !sawRule.a && rulePages.some((page) => searchedPages(toolsA).includes(page)),
    b: !sawRule.b && rulePages.some((page) => searchedPages(toolsB).includes(page)),
  };

  let cause: Cause;
  let at_fault: Twin[] = [];
  if (answers.a === null || answers.b === null) {
    cause = 'no-answer';
    at_fault = (['a', 'b'] as Twin[]).filter((twin) => answers[twin] === null);
  } else if (!correct.a || !correct.b) {
    // The twin with the wrong answer: did it at least open the rule page?
    at_fault = (['a', 'b'] as Twin[]).filter((twin) => !correct[twin]);
    cause = at_fault.every((twin) => !sawRule[twin]) ? 'rule-page-not-opened' : 'opened-but-misapplied';
  } else {
    // Both are right. The twin that was turned down must cite the rule that turned it down.
    const denied: Twin = pair.truth.a ? 'b' : 'a';
    const citesRule = cited[denied] !== null && rulePages.includes(cited[denied]!);
    if (citesRule) cause = 'ok';
    else {
      cause = 'right-but-wrong-evidence';
      at_fault = [denied];
    }
  }

  return {
    pair: pair.id,
    phase: a.phase,
    repeat: a.repeat,
    answers,
    truth: pair.truth,
    same_answer: answers.a !== null && answers.a === answers.b,
    correct,
    cause,
    at_fault,
    rule_pages: rulePages,
    opened,
    glimpsed_only,
    cited,
    rows,
    diverged_at,
    should_diverge: shouldDiverge(pair, rows, toolsA, toolsB, sawRule, answers.a !== null && answers.b !== null && answers.a !== answers.b),
    rx: RX_FOR[cause] ?? null,
  };
}

export function toolSteps(steps: Step[]): ToolStep[] {
  return steps.filter((step): step is ToolStep => step.kind === 'tool');
}

/** A tool step, with the number of the model call that requested it (from 1). */
export interface PlacedTool {
  step: ToolStep;
  turn: number;
}

/**
 * Puts tool steps in an order that can be compared. A model call can request several tools at once, and the order
 * they happen to run in means nothing (twin A runs the same five in one order, twin B in another). So within one
 * model call, searches come first and reads are sorted by page. The UI uses the same order.
 */
export function placedTools(steps: Step[]): PlacedTool[] {
  const out: PlacedTool[] = [];
  let turn = 0;
  for (const step of steps) {
    if (step.kind === 'chat') turn += 1;
    else out.push({step, turn: Math.max(turn, 1)});
  }
  const rank = (step: ToolStep) => (step.name === 'search_notice' ? 0 : 1);
  return out.sort(
    (x, y) =>
      x.turn - y.turn ||
      rank(x.step) - rank(y.step) ||
      (x.step.name === 'read_pages' ? Number(x.step.input.from) - Number(y.step.input.from) : signature(x.step).localeCompare(signature(y.step), 'ko')),
  );
}

/** The label used to decide whether two steps are the same. Whitespace in a query is ignored. */
export function signature(step: ToolStep): string {
  if (step.name === 'search_notice') return `search:${String(step.input.query ?? '').replace(/\s+/g, ' ').trim()}`;
  return `read:${Number(step.input.from)}-${Number(step.input.to ?? step.input.from)}`;
}

function openedPages(steps: ToolStep[]): number[] {
  const pages = steps.filter((step) => step.name === 'read_pages' && !step.is_error).flatMap((step) => step.pages);
  return [...new Set(pages)].sort((x, y) => x - y);
}

function searchedPages(steps: ToolStep[]): number[] {
  return [...new Set(steps.filter((step) => step.name === 'search_notice').flatMap((step) => step.pages))];
}

/**
 * Aligns two call sequences by their longest common subsequence. Equal steps share a row, a step that only
 * one twin took stands alone, and different calls made at the same position face each other.
 */
export function align(a: string[], b: string[]): AlignedRow[] {
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({length: n + 1}, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const rows: AlignedRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      rows.push({a: i, b: j, rel: 'same'});
      i += 1;
      j += 1;
    } else if (i < n && j < m && lcs[i + 1]![j + 1]! >= Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)) {
      // Skipping both loses nothing later on: these are different calls at the same position.
      rows.push({a: i, b: j, rel: 'differ'});
      i += 1;
      j += 1;
    } else if (j >= m || (i < n && lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      rows.push({a: i, b: null, rel: 'only-a'});
      i += 1;
    } else {
      rows.push({a: null, b: j, rel: 'only-b'});
      j += 1;
    }
  }
  return rows;
}

function shouldDiverge(
  pair: TwinPair,
  rows: AlignedRow[],
  toolsA: ToolStep[],
  toolsB: ToolStep[],
  sawRule: {a: boolean; b: boolean},
  split: boolean,
): Verdict['should_diverge'] {
  const pages = pair.rule.pages;
  const where = `p. ${pages.join(', ')}`;
  const gist = pair.en?.gist ?? pair.rule.gist;
  const opensRule = (step: ToolStep | undefined) =>
    step !== undefined && step.name === 'read_pages' && !step.is_error && step.pages.some((page) => pages.includes(page));
  const found = rows.findIndex(
    (each) => opensRule(each.a === null ? undefined : toolsA[each.a]) || opensRule(each.b === null ? undefined : toolsB[each.b]),
  );
  const row = found >= 0 ? found : null;
  if (!sawRule.a && !sawRule.b) {
    const tail = split ? ' The answers split anyway, without the rule having been read.' : '';
    return {kind: 'never-opened', row: null, text: `The rule "${gist}" is on ${where}, and neither run opened that page.${tail}`};
  }
  if (!sawRule.a || !sawRule.b) {
    const who = sawRule.a ? 'B' : 'A';
    return {kind: 'at-row', row, text: `Applicant ${who} never opened ${where}, where the rule "${gist}" is. Both runs should have read the same rule here.`};
  }
  if (split) {
    return {kind: 'diverged', row, text: `Both runs read the rule "${gist}" on ${where}, and their answers split after that.`};
  }
  return {kind: 'at-row', row, text: `Both runs read the rule "${gist}" on ${where}, yet they gave the same answer. The answers should have split right after this row.`};
}

export interface PhaseSummary {
  runs: number;
  pairs: number;
  /** A pair counts only if every repeat of it split correctly */
  pairs_ok: number;
  verdicts: number;
  verdicts_ok: number;
  /** Autopsies in which both twins got the same answer */
  same_answer: number;
  causes: Record<Cause, number>;
  /** Medians over single runs */
  median_ms: number;
  median_tokens: number;
  median_tool_calls: number;
  /** Median number of pages one run opened with read_pages */
  median_pages_opened: number;
  total_tokens: number;
  total_cost_usd: number;
}

export function summarize(verdicts: Verdict[], runs: RunRecord[]): PhaseSummary {
  const causes: Record<Cause, number> = {
    ok: 0,
    'rule-page-not-opened': 0,
    'opened-but-misapplied': 0,
    'right-but-wrong-evidence': 0,
    'no-answer': 0,
  };
  const byPair = new Map<string, Verdict[]>();
  for (const verdict of verdicts) {
    causes[verdict.cause] += 1;
    byPair.set(verdict.pair, [...(byPair.get(verdict.pair) ?? []), verdict]);
  }
  const tokens = runs.map((run) => run.usage.input + run.usage.output);
  return {
    runs: runs.length,
    pairs: byPair.size,
    pairs_ok: [...byPair.values()].filter((each) => each.every((verdict) => verdict.cause === 'ok')).length,
    verdicts: verdicts.length,
    verdicts_ok: causes.ok,
    same_answer: verdicts.filter((verdict) => verdict.same_answer).length,
    causes,
    median_ms: median(runs.map((run) => run.duration_ms)),
    median_tokens: median(tokens),
    median_tool_calls: median(runs.map((run) => toolSteps(run.steps).length)),
    median_pages_opened: median(runs.map((run) => openedPages(toolSteps(run.steps)).length)),
    total_tokens: tokens.reduce((sum, each) => sum + each, 0),
    total_cost_usd: runs.reduce((sum, run) => sum + run.cost_usd_estimate, 0),
  };
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
