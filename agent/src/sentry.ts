import * as Sentry from '@sentry/node';
import {AGENT_NAME} from './prompt.ts';
import {TOOL_SPECS} from './tools.ts';
import type {RunRecord, Usage} from './types.ts';

let ready = false;
let current = '';

/**
 * The Sentry environment a set's traces go to: `example` for example runs, `final` for the real experiment.
 * (The `experiment` environment holds 75 traces that were sent twice by mistake on 2026-12-26, so a clean set lives in `final`.)
 */
export function environmentFor(mock: boolean): string {
  return process.env.SENTRY_ENVIRONMENT ?? (mock ? 'example' : 'final');
}

export const sentryEnvironment = () => current;

/** Turns Sentry on when SENTRY_DSN is set. Without it, records only go to files. */
export function initSentry(environment: string): boolean {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return false;
  Sentry.init({
    dsn,
    tracesSampleRate: 1,
    // Environments keep example runs and the real experiment apart in Sentry.
    environment,
    release: 'trace-autopsy@0.1.0',
    // Send only the spans created here. Outgoing HTTP requests and the like stay out of the trace.
    defaultIntegrations: false,
  });
  ready = true;
  current = environment;
  return true;
}

export const sentryReady = () => ready;

/**
 * Sends one run in the shape Sentry Agent Tracing expects.
 *   invoke_agent notice-agent        (gen_ai.invoke_agent)
 *     chat <model>                    (gen_ai.chat)          one per model call
 *     execute_tool <tool>             (gen_ai.execute_tool)  one per tool run
 *
 * Spans are created after the run, from the saved record, with the measured start and end times.
 * So the record on disk and the trace in Sentry are the same thing.
 */
export function sendRun(record: RunRecord, extra: {pair_title: string; expected: boolean; twin_answer_equal?: boolean}): string {
  const t0 = new Date(record.started_at).getTime();
  const at = (ms: number) => new Date(t0 + ms);
  const provider = record.driver === 'claude' ? 'anthropic' : 'mock';
  const common = {
    'gen_ai.agent.name': AGENT_NAME,
    'gen_ai.provider.name': provider,
    'gen_ai.request.model': record.model,
    'gen_ai.conversation.id': record.conversation_id,
    // Experiment tags. In Sentry they select a pair, a twin, or a phase.
    'autopsy.set': record.set,
    'autopsy.phase': record.phase,
    'autopsy.pair': record.pair,
    'autopsy.twin': record.twin,
    'autopsy.repeat': record.repeat,
    'autopsy.driver': record.driver,
  };
  const question = JSON.stringify([{role: 'user', parts: [{type: 'text', content: record.question}]}]);

  return Sentry.startNewTrace(() =>
    Sentry.withIsolationScope((scope) => {
      // The twins share a conversation id, so Sentry Conversations shows them as one group.
      Sentry.setConversationId(record.conversation_id);
      scope.setTags({'autopsy.pair': record.pair, 'autopsy.twin': record.twin, 'autopsy.phase': record.phase, 'autopsy.set': record.set});

      const root = Sentry.startInactiveSpan({
        name: `invoke_agent ${AGENT_NAME}`,
        op: 'gen_ai.invoke_agent',
        startTime: at(0),
        forceTransaction: true,
        attributes: {
          ...common,
          'gen_ai.operation.name': 'invoke_agent',
          'gen_ai.response.model': record.model,
          ...(record.effort ? {'gen_ai.request.reasoning.level': record.effort} : {}),
          'gen_ai.system_instructions': record.system,
          'gen_ai.tool.definitions': JSON.stringify(TOOL_SPECS),
          'gen_ai.input.messages': question,
          'gen_ai.output.messages': JSON.stringify([{role: 'assistant', parts: [{type: 'text', content: record.answer_raw}]}]),
          ...usageAttributes(record.usage),
          'autopsy.pair_title': extra.pair_title,
          'autopsy.rx': record.rx.join(',') || 'none',
          'autopsy.expected_eligible': extra.expected,
          'autopsy.answer_eligible': record.answer ? String(record.answer.eligible) : 'none',
          'autopsy.answer_correct': record.answer ? record.answer.eligible === extra.expected : false,
          'autopsy.evidence_page': record.answer?.evidence_page ?? -1,
          ...(extra.twin_answer_equal === undefined ? {} : {'autopsy.twin_answer_equal': extra.twin_answer_equal}),
          'autopsy.cost_usd_estimate': Number(record.cost_usd_estimate.toFixed(6)),
        },
      });

      Sentry.withActiveSpan(root, () => {
        let previousResults: {id: string; name: string; text: string}[] = [];
        let first = true;
        for (const step of record.steps) {
          if (step.kind === 'chat') {
            // Only what this model call newly received: the question for the first call, then the previous tool results (their start).
            const input = first
              ? question
              : JSON.stringify([
                  {role: 'tool', parts: previousResults.map((each) => ({type: 'tool_call_response', id: each.id, name: each.name, result: each.text}))},
                ]);
            const parts = [
              ...(step.text ? [{type: 'text', content: step.text}] : []),
              ...step.tool_calls.map((call) => ({type: 'tool_call', id: call.id, name: call.name, arguments: call.input})),
            ];
            const span = Sentry.startInactiveSpan({
              name: `chat ${record.model}`,
              op: 'gen_ai.chat',
              startTime: at(step.start_ms),
              attributes: {
                ...common,
                'gen_ai.operation.name': 'chat',
                'gen_ai.response.model': step.model,
                ...(step.response_id ? {'gen_ai.response.id': step.response_id} : {}),
                ...(record.effort ? {'gen_ai.request.reasoning.level': record.effort} : {}),
                ...(first ? {'gen_ai.system_instructions': record.system, 'gen_ai.tool.definitions': JSON.stringify(TOOL_SPECS)} : {}),
                'gen_ai.input.messages': input,
                'gen_ai.output.messages': JSON.stringify([{role: 'assistant', parts}]),
                'gen_ai.response.finish_reasons': JSON.stringify([step.stop_reason ?? 'unknown']),
                'gen_ai.response.streaming': true,
                ...(step.ttft_ms === undefined ? {} : {'gen_ai.response.time_to_first_chunk': step.ttft_ms / 1000}),
                ...usageAttributes(step.usage),
              },
            });
            span.end(at(step.end_ms));
            previousResults = [];
            first = false;
          } else {
            const span = Sentry.startInactiveSpan({
              name: `execute_tool ${step.name}`,
              op: 'gen_ai.execute_tool',
              startTime: at(step.start_ms),
              attributes: {
                ...common,
                'gen_ai.operation.name': 'execute_tool',
                'gen_ai.tool.name': step.name,
                'gen_ai.tool.type': 'function',
                'gen_ai.tool.description': TOOL_SPECS.find((spec) => spec.name === step.name)?.description ?? '',
                'gen_ai.tool.call.id': step.call_id,
                'gen_ai.tool.call.arguments': JSON.stringify(step.input),
                // The start of the result, not the full text of the notice.
                'gen_ai.tool.call.result': step.output_preview,
                'autopsy.pages': step.pages.join(','),
                'autopsy.output_chars': step.output_chars,
              },
            });
            if (step.is_error) {
              span.setStatus({code: 2, message: 'invalid_argument'});
              span.setAttribute('error.type', 'tool_error');
            }
            span.end(at(step.end_ms));
            previousResults.push({id: step.call_id, name: step.name, text: step.output_preview});
          }
        }
      });

      if (record.error) {
        root.setStatus({code: 2, message: 'internal_error'});
        root.setAttribute('error.type', 'agent_error');
      }
      root.end(at(record.duration_ms));
      return root.spanContext().traceId;
    }),
  );
}

function usageAttributes(usage: Usage): Record<string, number> {
  // Sentry's convention: input tokens include cache reads and writes, output tokens include reasoning. The parts are reported too.
  return {
    'gen_ai.usage.input_tokens': usage.input,
    'gen_ai.usage.output_tokens': usage.output,
    'gen_ai.usage.total_tokens': usage.input + usage.output,
    'gen_ai.usage.cache_read.input_tokens': usage.cache_read,
    'gen_ai.usage.cache_creation.input_tokens': usage.cache_write,
    'gen_ai.usage.reasoning.output_tokens': usage.reasoning,
  };
}

export async function flushSentry(): Promise<boolean> {
  if (!ready) return true;
  return Sentry.flush(15000);
}
