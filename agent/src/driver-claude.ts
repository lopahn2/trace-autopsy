import {mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSdkMcpServer, query, tool} from '@anthropic-ai/claude-agent-sdk';
import {z} from 'zod';
import {clip, preview} from './driver.ts';
import type {Driver, DriverInput, DriverOutput, RateLimit} from './driver.ts';
import {addUsage, zeroUsage} from './pricing.ts';
import {TOOL_SPECS} from './tools.ts';
import type {ChatStep, ToolName, ToolStep, Usage} from './types.ts';

const SERVER = 'notice';
const RUN_TIMEOUT_MS = 12 * 60 * 1000;

/**
 * The real driver. Runs the Claude Agent SDK on this machine's Claude Code login (a subscription). No API key is used.
 *
 * Isolation matters. With default options the SDK loads this machine's settings, plugins and the tool descriptions
 * of every connected MCP server: one call cost 377,000 tokens (seen on 2026-12-26). The options below make sure
 * only our two tools and our own system prompt are sent.
 */
export function claudeDriver(config: {model: string; effort?: string}): Driver {
  return {
    name: 'claude',
    model: config.model,
    effort: config.effort,
    async run(input: DriverInput): Promise<DriverOutput> {
      const spawnedAt = Date.now();
      let startedAt = spawnedAt;
      const since = () => Date.now() - startedAt;

      const steps: (ChatStep | ToolStep)[] = [];
      const chats = new Map<string, ChatStep>();
      let chatStart = 0;
      let callNo = 0;

      const handler = (name: ToolName) => async (args: Record<string, unknown>) => {
        const start_ms = since();
        const result = input.callTool(name, args);
        steps.push({
          kind: 'tool',
          start_ms,
          end_ms: Math.max(since(), start_ms + 1),
          // The tool_use id the model gave is linked after the run (see linkCalls below).
          call_id: `call_${(callNo += 1)}`,
          name,
          input: args,
          pages: result.pages,
          output_preview: preview(result.text),
          output_chars: result.text.length,
          is_error: result.is_error,
        });
        return {content: [{type: 'text' as const, text: result.text}], isError: result.is_error};
      };

      const describe = (name: ToolName) => TOOL_SPECS.find((spec) => spec.name === name)!.description;
      const server = createSdkMcpServer({
        name: SERVER,
        version: '0.1.0',
        alwaysLoad: true,
        tools: [
          tool('search_notice', describe('search_notice'), {query: z.string().describe('찾을 낱말. 띄어 쓰면 여러 낱말을 함께 찾는다')}, handler('search_notice')),
          tool(
            'read_pages',
            describe('read_pages'),
            {from: z.number().int().describe('읽기 시작할 쪽'), to: z.number().int().describe('마지막으로 읽을 쪽')},
            handler('read_pages'),
          ),
        ],
      });

      const cwd = join(tmpdir(), 'trace-autopsy-agent');
      mkdirSync(cwd, {recursive: true});
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), RUN_TIMEOUT_MS);

      const total = zeroUsage();
      let final_text = '';
      let duration_ms = 0;
      let spawn_ms: number | undefined;
      let cost_usd: number | undefined;
      let rate_limit: RateLimit | undefined;
      let error: string | undefined;
      let current: ChatStep | undefined;

      try {
        for await (const message of query({
          prompt: input.question,
          options: {
            model: config.model,
            effort: config.effort as never,
            systemPrompt: input.system,
            // No built-in tools, only our two.
            tools: [],
            mcpServers: {[SERVER]: server},
            allowedTools: [`mcp__${SERVER}__search_notice`, `mcp__${SERVER}__read_pages`],
            // Do not load this machine's settings, plugins or other MCP servers.
            settingSources: [],
            strictMcpConfig: true,
            plugins: [],
            skills: [],
            persistSession: false,
            includePartialMessages: true,
            maxTurns: 40,
            cwd,
            env: cleanEnv(),
            abortController: abort,
          },
        })) {
          if (message.type === 'system' && message.subtype === 'init') {
            startedAt = Date.now();
            spawn_ms = startedAt - spawnedAt;
            chatStart = 0;
          } else if (message.type === 'stream_event' && message.parent_tool_use_id === null) {
            const event = message.event as {type: string; message?: {id: string; model: string; usage: ApiUsage}; delta?: {stop_reason?: string | null}; usage?: ApiUsage};
            if (event.type === 'message_start' && event.message) {
              current = {
                kind: 'chat',
                start_ms: chatStart,
                end_ms: since(),
                ttft_ms: Math.max(0, since() - chatStart),
                model: event.message.model,
                response_id: event.message.id,
                stop_reason: null,
                usage: toUsage(event.message.usage),
                text: '',
                tool_calls: [],
              };
              chats.set(event.message.id, current);
              steps.push(current);
            } else if (event.type === 'message_delta' && current) {
              if (event.delta?.stop_reason !== undefined) current.stop_reason = event.delta.stop_reason;
              if (event.usage) current.usage = toUsage(event.usage);
            } else if (event.type === 'message_stop' && current) {
              current.end_ms = since();
              current = undefined;
            }
          } else if (message.type === 'assistant' && message.parent_tool_use_id === null) {
            const chat = chats.get(message.message.id);
            for (const block of message.message.content) {
              if (block.type === 'text') {
                if (chat) chat.text = clip(chat.text + block.text);
                final_text = block.text;
              } else if (block.type === 'tool_use') {
                const name = block.name.replace(`mcp__${SERVER}__`, '') as ToolName;
                const args = (block.input ?? {}) as Record<string, unknown>;
                chat?.tool_calls.push({id: block.id, name, input: args});
              }
            }
          } else if (message.type === 'user') {
            // The next model call starts when the tool results go back to the model.
            chatStart = since();
          } else if (message.type === 'rate_limit_event') {
            rate_limit = toRateLimit(message.rate_limit_info as unknown as Record<string, unknown>);
          } else if (message.type === 'result') {
            duration_ms = since();
            if (message.subtype === 'success') {
              if (message.result) final_text = message.result;
            } else {
              error = `The agent did not finish: ${message.subtype}`;
            }
            cost_usd = message.modelUsage?.[config.model]?.costUSD;
          }
        }
      } catch (caught) {
        error = abort.signal.aborted ? `Stopped: the run did not finish within ${RUN_TIMEOUT_MS / 60000} minutes.` : String((caught as Error)?.message ?? caught);
        duration_ms = since();
      } finally {
        clearTimeout(timer);
      }

      steps.sort((x, y) => x.start_ms - y.start_ms || (x.kind === 'chat' ? -1 : 1));
      for (const step of steps) if (step.kind === 'chat') addUsage(total, step.usage);
      linkCalls(steps);
      return {steps, duration_ms, spawn_ms, final_text, usage: total, cost_usd, rate_limit, error};
    },
  };
}

/** For each tool step, finds the model's tool_use with the same name and input, in order, and links the ids. */
function linkCalls(steps: (ChatStep | ToolStep)[]): void {
  const key = (name: string, input: unknown) => `${name}:${JSON.stringify(input)}`;
  const asked = steps.flatMap((step) => (step.kind === 'chat' ? step.tool_calls : []));
  const taken = new Set<string>();
  for (const step of steps) {
    if (step.kind !== 'tool') continue;
    const match = asked.find((call) => !taken.has(call.id) && key(call.name, call.input) === key(step.name, step.input));
    if (match) {
      taken.add(match.id);
      step.call_id = match.id;
    }
  }
}

interface ApiUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  output_tokens_details?: {thinking_tokens?: number} | null;
}

/** The API counts cache tokens apart from input tokens. Here they are all added into input, as Sentry's convention asks. */
function toUsage(usage: ApiUsage): Usage {
  const cache_read = usage.cache_read_input_tokens ?? 0;
  const cache_write = usage.cache_creation_input_tokens ?? 0;
  return {
    input: (usage.input_tokens ?? 0) + cache_read + cache_write,
    output: usage.output_tokens ?? 0,
    cache_read,
    cache_write,
    reasoning: usage.output_tokens_details?.thinking_tokens ?? 0,
  };
}

function toRateLimit(info: Record<string, unknown>): RateLimit {
  const windows = (info.unifiedWindows ?? {}) as Record<string, {utilization?: number}>;
  return {
    status: String(info.status ?? ''),
    five_hour: windows.five_hour?.utilization,
    seven_day: windows.seven_day?.utilization,
    using_overage: info.isUsingOverage === true || info.overageInUse === true || info.rateLimitType === 'overage',
    overage_status: info.overageStatus === undefined ? undefined : String(info.overageStatus),
    resets_at: typeof info.resetsAt === 'number' ? info.resetsAt : undefined,
  };
}

/**
 * When this command is run from inside Claude Code, the parent session's environment variables come along.
 * Passed on as they are, they can make the child behave like part of the parent session, so they are removed.
 */
function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_EFFORT$|CLAUDE_PID$|AI_AGENT$|ANTHROPIC_API_KEY$)/.test(key)) continue;
    env[key] = value;
  }
  env.CLAUDE_AGENT_SDK_CLIENT_APP = 'trace-autopsy/0.1.0';
  return env;
}
