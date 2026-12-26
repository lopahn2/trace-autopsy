import {describe, expect, it} from 'vitest';
import {align, autopsy, summarize} from '../src/autopsy.ts';
import {mockDriver} from '../src/driver-mock.ts';
import {parseAnswer, question, systemPrompt} from '../src/prompt.ts';
import {runOne} from '../src/run.ts';
import {loadNotice, loadScript, loadSet} from '../src/store.ts';
import {readPages, searchNotice} from '../src/tools.ts';
import type {Phase, RunRecord, Verdict} from '../src/types.ts';

const set = loadSet('mock');
const notice = loadNotice(set, 'haesol-2026');
const driver = mockDriver(loadScript());

async function verdict(pairId: string, phase: Phase): Promise<{verdict: Verdict; a: RunRecord; b: RunRecord}> {
  const pair = set.pairs.find((each) => each.id === pairId)!;
  const run = (twin: 'a' | 'b') => runOne({set, pair, notice, phase, twin, repeat: 1, driver, stamp: 'test'});
  const a = (await run('a')).record;
  const b = (await run('b')).record;
  return {verdict: autopsy(pair, a, b), a, b};
}

describe('tools', () => {
  it('search returns the pages where the term occurs', () => {
    const result = searchNotice(notice, '자동차');
    expect(result.pages).toContain(15);
    expect(result.text).toContain('15쪽');
  });
  it('reads at most five pages at a time', () => {
    const result = readPages(notice, 1, 16);
    expect(result.pages).toEqual([1, 2, 3, 4, 5]);
    expect(result.text).toContain('5쪽까지만');
  });
  it('reports an error for pages that do not exist', () => {
    expect(readPages(notice, 40, 41).is_error).toBe(true);
    expect(readPages(notice, 5, 3).is_error).toBe(true);
  });
});

describe('prompt and answer', () => {
  it('the twins get questions that differ in exactly one line', () => {
    const pair = set.pairs.find((each) => each.id === 'car')!;
    const a = question(pair, 'a').split('\n');
    const b = question(pair, 'b').split('\n');
    expect(a.length).toBe(b.length);
    expect(a.filter((line, index) => line !== b[index])).toHaveLength(1);
  });
  it('a prescription appends one line to the system prompt', () => {
    expect(systemPrompt([])).not.toContain('지킬 것');
    expect(systemPrompt(['open-rule']).split('\n- ').length).toBe(systemPrompt([]).split('\n- ').length + 1);
  });
  it('reads the JSON answer even with text around it', () => {
    const answer = parseAnswer('판단했어요.\n```json\n{"eligible": false, "reason": "넘어요 {중괄호}", "evidence_quote": "3,150만원 이하", "evidence_page": 15}\n```');
    expect(answer).toEqual({eligible: false, reason: '넘어요 {중괄호}', evidence_quote: '3,150만원 이하', evidence_page: 15});
    expect(parseAnswer('모르겠어요')).toBeNull();
  });
});

describe('alignment', () => {
  it('puts equal steps on the same row and one-sided steps on their own row', () => {
    expect(align(['s:x', 'r:3-5'], ['s:x', 'r:3-5']).map((row) => row.rel)).toEqual(['same', 'same']);
    expect(align(['s:x', 'r:3-5', 'r:15-15'], ['s:x', 'r:3-5']).map((row) => row.rel)).toEqual(['same', 'same', 'only-a']);
    expect(align(['s:x', 'r:7-7', 'r:9-9'], ['s:x', 'r:8-8', 'r:9-9']).map((row) => row.rel)).toEqual(['same', 'differ', 'same']);
  });
});

describe('twin autopsy', () => {
  it('same answer and the rule page never opened: rule-page-not-opened', async () => {
    const {verdict: v} = await verdict('car', 'before');
    expect(v.same_answer).toBe(true);
    expect(v.cause).toBe('rule-page-not-opened');
    expect(v.at_fault).toEqual(['b']);
    expect(v.should_diverge.kind).toBe('never-opened');
    expect(v.diverged_at).toBeNull();
    expect(v.rx).toBe('open-rule');
  });
  it('a page that only showed up in search results does not count as opened', async () => {
    const {verdict: v} = await verdict('income', 'before');
    expect(v.cause).toBe('rule-page-not-opened');
    expect(v.glimpsed_only.b).toBe(true);
  });
  it('same answer although the rule page was opened: opened-but-misapplied', async () => {
    const {verdict: v} = await verdict('residency', 'before');
    expect(v.cause).toBe('opened-but-misapplied');
    expect(v.opened.b).toContain(7);
    expect(v.should_diverge.kind).toBe('at-row');
    expect(v.should_diverge.row).not.toBeNull();
  });
  it('answers split but the denied twin cites another page: right-but-wrong-evidence', async () => {
    const {verdict: v} = await verdict('savings', 'before');
    expect(v.correct).toEqual({a: true, b: true});
    expect(v.cause).toBe('right-but-wrong-evidence');
    expect(v.at_fault).toEqual(['b']);
  });
  it('rule page read, answers split, evidence correct: ok', async () => {
    const {verdict: v} = await verdict('asset', 'before');
    expect(v.cause).toBe('ok');
    expect(v.should_diverge.kind).toBe('diverged');
    expect(v.rx).toBeNull();
  });
  it('an unreadable answer: no-answer', async () => {
    const {a, b} = await verdict('asset', 'before');
    const pair = set.pairs.find((each) => each.id === 'asset')!;
    expect(autopsy(pair, a, {...b, answer: null}).cause).toBe('no-answer');
  });
  it('after the prescription, four of the five example pairs split correctly', async () => {
    const verdicts: Verdict[] = [];
    const runs: RunRecord[] = [];
    for (const pair of set.pairs) {
      const each = await verdict(pair.id, 'after');
      verdicts.push(each.verdict);
      runs.push(each.a, each.b);
    }
    const summary = summarize(verdicts, runs);
    expect(summary.pairs_ok).toBe(4);
    expect(summary.causes['opened-but-misapplied']).toBe(1);
    expect(summary.runs).toBe(10);
  });
  it('the same script always produces the same record', async () => {
    const one = await verdict('car', 'before');
    const two = await verdict('car', 'before');
    expect(one.a).toEqual(two.a);
  });
});

describe('order of tools requested by one model call', () => {
  it('tools from the same model call share a row even if they ran in a different order', async () => {
    const {placedTools, signature} = await import('../src/autopsy.ts');
    const chat = (start: number) => ({kind: 'chat' as const, start_ms: start, end_ms: start + 5, model: 'm', stop_reason: 'tool_use', usage: {input: 1, output: 1, cache_read: 0, cache_write: 0, reasoning: 0}, text: '', tool_calls: []});
    const tool = (start: number, name: 'search_notice' | 'read_pages', input: Record<string, unknown>) => ({kind: 'tool' as const, start_ms: start, end_ms: start + 1, call_id: `c${start}`, name, input, pages: [], output_preview: '', output_chars: 0, is_error: false});
    const one = [chat(0), tool(1, 'search_notice', {query: '자동차'}), tool(2, 'read_pages', {from: 6, to: 10}), tool(3, 'read_pages', {from: 1, to: 5}), chat(10), tool(11, 'read_pages', {from: 11, to: 15})];
    const two = [chat(0), tool(1, 'read_pages', {from: 1, to: 5}), tool(2, 'read_pages', {from: 6, to: 10}), tool(3, 'search_notice', {query: '자동차'}), chat(10), tool(11, 'read_pages', {from: 11, to: 15})];
    const names = (steps: typeof one) => placedTools(steps).map((each) => `${each.turn}:${signature(each.step)}`);
    expect(names(one)).toEqual(['1:search:자동차', '1:read:1-5', '1:read:6-10', '2:read:11-15']);
    expect(names(two)).toEqual(names(one));
  });
});
