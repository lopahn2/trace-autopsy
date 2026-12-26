/**
 * Pulls traces back from Sentry and rebuilds records from them, to check that the autopsy works on what Sentry holds.
 *
 *   npm run pull -- --set real            (the last 14 days)
 *   npm run autopsy -- --set real --source sentry
 *
 * Needs SENTRY_ORG and SENTRY_AUTH_TOKEN (read scopes: event:read, org:read, project:read).
 * Rebuilt records go to records/<set>.sentry/. Local records are left alone.
 */
import {args, loadEnv} from '../src/env.ts';
import {estimateCostUsd} from '../src/pricing.ts';
import {parseAnswer} from '../src/prompt.ts';
import {findRuns, sentryAccess, sentryGet} from '../src/sentry-api.ts';
import type {FoundRun} from '../src/sentry-api.ts';
import {environmentFor} from '../src/sentry.ts';
import {loadSet, saveRecord} from '../src/store.ts';
import type {ChatStep, Phase, RunRecord, RxId, ToolCall, ToolName, ToolStep, Twin, Usage} from '../src/types.ts';

loadEnv();
const flags = args();
const setId = String(flags.set ?? 'real');
const period = String(flags.period ?? '14d');
const access = sentryAccess();
const org = access.org;
const set = loadSet(setId);
const environment = typeof flags.env === 'string' ? flags.env : environmentFor(set.mock);

async function get(path: string, params: [string, string][]): Promise<{body: unknown}> {
  return {body: await sentryGet(access, path, params)};
}

// 1. Find this set's runs (agent spans) by tag. If a slot was run several times, keep the latest.
type Found = FoundRun;
const all = await findRuns(access, set, environment, period);
const found = new Map<string, Found>();
for (const each of all) {
  const key = `${each.phase}/${each.pair}/${each.twin}/r${each.repeat}`;
  if (!found.has(key)) found.set(key, each);
}

console.log(`Found ${all.length} runs of ${setId} in the Sentry environment "${environment}" (last ${period}), covering ${found.size} slots.`);

// 2. Fetch the spans of each trace and rebuild a record.
const WANT = [
  'gen_ai.system_instructions',
  'gen_ai.input.messages',
  'gen_ai.output.messages',
  'gen_ai.request.model',
  'gen_ai.response.model',
  'gen_ai.response.id',
  'gen_ai.request.reasoning.level',
  'gen_ai.response.finish_reasons',
  'gen_ai.response.time_to_first_chunk',
  'gen_ai.conversation.id',
  'gen_ai.usage.input_tokens',
  'gen_ai.usage.output_tokens',
  'gen_ai.usage.cache_read.input_tokens',
  'gen_ai.usage.cache_creation.input_tokens',
  'gen_ai.usage.reasoning.output_tokens',
  'gen_ai.tool.name',
  'gen_ai.tool.call.id',
  'gen_ai.tool.call.arguments',
  'gen_ai.tool.call.result',
  'autopsy.pages',
  'autopsy.rx',
  'autopsy.driver',
  'tags[autopsy.output_chars,number]',
  'tags[autopsy.cost_usd_estimate,number]',
  'span.status',
];

interface Span {
  op: string;
  start_timestamp: number;
  end_timestamp: number;
  additional_attributes: Record<string, unknown>;
  children: Span[];
}

let saved = 0;
for (const each of found.values()) {
  if (!set.pairs.some((pair) => pair.id === each.pair)) continue;
  const {body} = await get(`trace/${each.trace}/`, [['statsPeriod', period], ...WANT.map((name): [string, string] => ['additional_attributes', name])]);
  const root = (body as Span[]).find((span) => span.op === 'gen_ai.invoke_agent');
  if (!root) {
    console.log(`  ${each.pair} ${each.twin}: trace ${each.trace.slice(0, 8)} has no agent span.`);
    continue;
  }
  saveRecord(rebuild(root, each));
  saved += 1;
}
console.log(`Wrote ${saved} records to records/${setId}.sentry/. Next: "npm run autopsy -- --set ${setId} --source sentry".`);

function rebuild(root: Span, each: Found): RunRecord {
  const attr = root.additional_attributes;
  const t0 = root.start_timestamp;
  const ms = (seconds: number) => Math.round((seconds - t0) * 1000);
  const model = String(attr['gen_ai.request.model'] ?? '');
  const steps: (ChatStep | ToolStep)[] = [...root.children]
    .sort((x, y) => x.start_timestamp - y.start_timestamp || (x.op === 'gen_ai.chat' ? -1 : 1))
    .flatMap((span): (ChatStep | ToolStep)[] => {
      const own = span.additional_attributes;
      if (span.op === 'gen_ai.chat') {
        const {text, calls} = readOutput(String(own['gen_ai.output.messages'] ?? ''));
        const ttft = Number(own['gen_ai.response.time_to_first_chunk'] ?? 0);
        return [
          {
            kind: 'chat',
            start_ms: ms(span.start_timestamp),
            end_ms: ms(span.end_timestamp),
            ttft_ms: ttft > 0 ? Math.round(ttft * 1000) : undefined,
            model: String(own['gen_ai.response.model'] ?? model),
            response_id: own['gen_ai.response.id'] ? String(own['gen_ai.response.id']) : undefined,
            stop_reason: firstOf(String(own['gen_ai.response.finish_reasons'] ?? '')),
            usage: readUsage(own),
            text,
            tool_calls: calls,
          },
        ];
      }
      if (span.op === 'gen_ai.execute_tool') {
        const preview = String(own['gen_ai.tool.call.result'] ?? '');
        return [
          {
            kind: 'tool',
            start_ms: ms(span.start_timestamp),
            end_ms: ms(span.end_timestamp),
            call_id: String(own['gen_ai.tool.call.id'] ?? ''),
            name: String(own['gen_ai.tool.name'] ?? '') as ToolName,
            input: safeJson(String(own['gen_ai.tool.call.arguments'] ?? '{}')) as Record<string, unknown>,
            pages: String(own['autopsy.pages'] ?? '').split(',').filter(Boolean).map(Number),
            output_preview: preview,
            output_chars: Number(own['tags[autopsy.output_chars,number]'] ?? 0) || preview.length,
            is_error: String(own['span.status'] ?? 'ok') !== 'ok',
          },
        ];
      }
      return [];
    });
  const answer_raw = readOutput(String(attr['gen_ai.output.messages'] ?? '')).text;
  const usage = readUsage(attr);
  const rx = String(attr['autopsy.rx'] ?? 'none');
  const cost = Number(attr['tags[autopsy.cost_usd_estimate,number]'] ?? 0);
  return {
    id: `${setId}/${each.phase}/${each.pair}/${each.twin}/r${each.repeat}`,
    // Pulled records are kept apart. In the log they are grouped under the original set name again.
    set: `${setId}.sentry`,
    phase: each.phase,
    rx: rx === 'none' || rx === '' ? [] : (rx.split(',') as RxId[]),
    pair: each.pair,
    twin: each.twin,
    repeat: each.repeat,
    driver: String(attr['autopsy.driver'] ?? 'claude') === 'mock' ? 'mock' : 'claude',
    model,
    effort: attr['gen_ai.request.reasoning.level'] ? String(attr['gen_ai.request.reasoning.level']) : undefined,
    conversation_id: String(attr['gen_ai.conversation.id'] ?? ''),
    started_at: new Date(t0 * 1000).toISOString(),
    duration_ms: ms(root.end_timestamp),
    system: String(attr['gen_ai.system_instructions'] ?? ''),
    question: firstUserText(String(attr['gen_ai.input.messages'] ?? '')),
    steps,
    answer: parseAnswer(answer_raw),
    answer_raw,
    usage,
    cost_usd_estimate: cost > 0 ? cost : estimateCostUsd(model, usage),
    sentry: {trace_id: each.trace, org, sent_at: each.at, environment},
  };
}

function readUsage(attr: Record<string, unknown>): Usage {
  const number = (name: string) => Number(attr[name] ?? 0) || 0;
  return {
    input: number('gen_ai.usage.input_tokens'),
    output: number('gen_ai.usage.output_tokens'),
    cache_read: number('gen_ai.usage.cache_read.input_tokens'),
    cache_write: number('gen_ai.usage.cache_creation.input_tokens'),
    reasoning: number('gen_ai.usage.reasoning.output_tokens'),
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

interface Part {
  type: string;
  content?: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
}

function readOutput(json: string): {text: string; calls: ToolCall[]} {
  const messages = safeJson(json) as {parts?: Part[]}[];
  const parts = Array.isArray(messages) ? messages.flatMap((message) => message.parts ?? []) : [];
  return {
    text: parts.filter((part) => part.type === 'text').map((part) => part.content ?? '').join(''),
    calls: parts.filter((part) => part.type === 'tool_call').map((part) => ({id: part.id ?? '', name: (part.name ?? '') as ToolName, input: part.arguments ?? {}})),
  };
}

function firstUserText(json: string): string {
  const messages = safeJson(json) as {role?: string; parts?: Part[]}[];
  if (!Array.isArray(messages)) return '';
  return messages.find((message) => message.role === 'user')?.parts?.find((part) => part.type === 'text')?.content ?? '';
}

function firstOf(json: string): string | null {
  const list = safeJson(json);
  return Array.isArray(list) && typeof list[0] === 'string' ? list[0] : null;
}
