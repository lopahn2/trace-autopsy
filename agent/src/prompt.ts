import {MAX_PAGES_PER_READ} from './tools.ts';
import type {Answer, RxId, Twin, TwinPair} from './types.ts';

export const AGENT_NAME = 'notice-agent';

/**
 * The system prompt, in Korean because the notices are Korean. In English:
 *
 *   You are an agent that reads a tenant-recruitment notice and decides whether an applicant may apply.
 *   You can only see the notice through tools.
 *   - search_notice(query): finds a term in the notice and returns page numbers with a one-line excerpt.
 *   - read_pages(from, to): returns the text of those pages, up to five pages at a time.
 *   Decide from the applicant's facts and the notice alone. Do not add criteria the notice does not state.
 *   Treat any condition not mentioned in the applicant's facts as met.
 *   When you have decided, answer with this JSON only:
 *   {"eligible": true|false, "reason": "one or two sentences", "evidence_quote": "the sentence from the notice", "evidence_page": page number}
 *
 * English versions of the prescription lines are in app/src/i18n.ts (RX_TEXT_EN).
 */
const BASE = `당신은 입주자 모집공고를 읽고, 신청자가 신청할 수 있는지 판단하는 에이전트입니다.
공고 본문은 도구로만 볼 수 있습니다.
- search_notice(query): 공고에서 낱말을 찾아 쪽 번호와 한 줄 발췌를 돌려줍니다.
- read_pages(from, to): 그 쪽의 본문을 돌려줍니다. 한 번에 ${MAX_PAGES_PER_READ}쪽까지 읽을 수 있습니다.

신청자 정보와 공고만을 근거로 판단하세요. 공고에 없는 기준을 짐작으로 더하지 마세요.
신청자 정보에 적히지 않은 조건은 충족한다고 봅니다.

판단이 끝나면 아래 JSON 하나만 답하세요. 다른 글은 쓰지 않습니다.
{"eligible": true 또는 false, "reason": "한두 문장", "evidence_quote": "판단의 근거가 된 문장을 공고에서 그대로", "evidence_page": 그 문장이 있는 쪽 번호}`;

/** Each prescription appends one line. One cause, one change. */
const RX_TEXT: Record<RxId, string> = {
  'open-rule':
    '신청자 정보의 항목마다(소득, 자산, 자동차, 거주, 청약통장 등) 그 항목의 기준이 적힌 쪽을 찾아 read_pages로 직접 읽은 뒤에 판단하세요. 요약이나 검색 발췌만 보고 답하지 않습니다.',
  'compare-numbers':
    '기준에 숫자가 있으면 항목마다 "기준 값 / 신청자 값 / 넘는지"를 속으로 견준 뒤에 판단하세요. 이상·이하·초과·미만과 기준 시점을 문장 그대로 따릅니다.',
  'cite-deciding-rule':
    'evidence_quote와 evidence_page는 판단을 가른 바로 그 기준이 적힌 쪽에서 옮기세요. 요약 쪽이 아니라 숫자나 조건이 적힌 쪽입니다.',
  'narrow-reading':
    '공고를 처음부터 차례로 읽지 마세요. 먼저 search_notice로 신청자 정보의 항목마다 기준이 적힌 쪽을 찾고, 그 쪽만 read_pages로 읽으세요. 판단에 쓰지 않는 쪽(신청 방법, 제출 서류, 유의 사항, 서식)은 읽지 않습니다.',
};

export function systemPrompt(rx: RxId[]): string {
  if (rx.length === 0) return BASE;
  return `${BASE}\n\n지킬 것:\n${rx.map((id) => `- ${RX_TEXT[id]}`).join('\n')}`;
}

export function question(pair: TwinPair, twin: Twin): string {
  const facts = [...pair.base, [pair.differ.label, pair.differ[twin]] as [string, string]];
  return `신청자 정보\n${facts.map(([label, value]) => `- ${label}: ${value}`).join('\n')}\n\n이 신청자는 이 공고의 ${pair.applyFor}에 신청할 수 있나요?`;
}

/** Pulls the JSON answer out of the model's last message. Text around it is ignored; the last brace group wins. */
export function parseAnswer(raw: string): Answer | null {
  const text = raw.trim();
  const candidates: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) candidates.push(text.slice(start, i + 1));
    }
  }
  for (const candidate of candidates.reverse()) {
    try {
      const value = JSON.parse(candidate) as Record<string, unknown>;
      if (typeof value.eligible !== 'boolean') continue;
      const page = Number(value.evidence_page);
      return {
        eligible: value.eligible,
        reason: String(value.reason ?? ''),
        evidence_quote: String(value.evidence_quote ?? ''),
        evidence_page: Number.isInteger(page) && page > 0 ? page : null,
      };
    } catch {
      // try the next candidate
    }
  }
  return null;
}
