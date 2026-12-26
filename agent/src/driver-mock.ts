import {clip, preview} from './driver.ts';
import type {Driver, DriverInput, DriverOutput} from './driver.ts';
import {addUsage, zeroUsage} from './pricing.ts';
import type {Answer, ChatStep, ToolStep} from './types.ts';

/** One turn of a script: request tools, or answer. */
export type ScriptTurn =
  | {say?: string; tools: {name: 'search_notice' | 'read_pages'; input: Record<string, unknown>}[]}
  | {say?: string; answer: Answer};

/** phase → pair → twin → turns */
export type Script = Record<string, Record<string, Record<string, ScriptTurn[]>>>;

/**
 * The mock driver. Calls no model and walks through the script in mock/.
 * The tools run for real, so search results and pages read are actual tool output.
 * Tokens and times are fake values derived from character counts. The same script always gives the same record.
 */
export function mockDriver(script: Script): Driver {
  return {
    name: 'mock',
    model: 'mock-model',
    async run(input: DriverInput): Promise<DriverOutput> {
      const turns = script[input.key.phase]?.[input.key.pair]?.[input.key.twin];
      if (!turns) {
        return fail(`The example script has no entry for ${input.key.phase}/${input.key.pair}/${input.key.twin}. Real notices need AGENT_DRIVER=claude.`);
      }
      const steps: (ChatStep | ToolStep)[] = [];
      const usage = zeroUsage();
      // Characters the model has seen so far. Used to estimate input tokens.
      let context = input.system.length + input.question.length;
      let cached = 0;
      let now = 0;
      let final_text = '';
      let callNo = 0;
      for (const [index, turn] of turns.entries()) {
        const text = 'answer' in turn ? JSON.stringify(turn.answer) : (turn.say ?? '');
        const calls = 'tools' in turn ? turn.tools.map((tool) => ({id: `call_${(callNo += 1)}`, name: tool.name, input: tool.input})) : [];
        const outputChars = text.length + calls.reduce((sum, call) => sum + JSON.stringify(call.input).length + 24, 0);
        const inputTokens = Math.round(context / 2);
        const outputTokens = Math.max(12, Math.round(outputChars / 2) + 40);
        const stepUsage = {input: inputTokens, output: outputTokens, cache_read: cached, cache_write: inputTokens - cached, reasoning: 40};
        const ttft = 600 + (index % 3) * 90;
        const took = ttft + outputTokens * 14;
        steps.push({
          kind: 'chat',
          start_ms: now,
          end_ms: now + took,
          ttft_ms: ttft,
          model: 'mock-model',
          response_id: `mock_${input.key.pair}_${input.key.twin}_${index}`,
          stop_reason: calls.length > 0 ? 'tool_use' : 'end_turn',
          usage: stepUsage,
          text: clip(text),
          tool_calls: calls,
        });
        addUsage(usage, stepUsage);
        cached = inputTokens;
        context += outputChars;
        now += took;
        final_text = text;
        for (const call of calls) {
          const result = input.callTool(call.name, call.input);
          const toolTook = 8 + (result.text.length % 7);
          steps.push({
            kind: 'tool',
            start_ms: now,
            end_ms: now + toolTook,
            call_id: call.id,
            name: call.name,
            input: call.input,
            pages: result.pages,
            output_preview: preview(result.text),
            output_chars: result.text.length,
            is_error: result.is_error,
          });
          context += result.text.length;
          now += toolTook;
        }
      }
      return {steps, duration_ms: now, final_text, usage};
    },
  };
}

function fail(error: string): DriverOutput {
  return {steps: [], duration_ms: 0, final_text: '', usage: zeroUsage(), error};
}
