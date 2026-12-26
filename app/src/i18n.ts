import {createContext, useContext} from 'react';
import type {Cause, Phase, RxId, TwinPair, Verdict} from '../../agent/src/types.ts';
import type {Journal} from './data.ts';

/**
 * UI text. English is the default (the screen appears as it is in the write-up and the video); Korean is also available.
 * The agent's reasoning, the evidence it quotes and its search terms are never translated: the notices are Korean and so is the agent's work.
 */
export type Lang = 'en' | 'ko';

export const LangContext = createContext<Lang>('en');
export const useLang = () => useContext(LangContext);
export const useT = () => TEXT[useContext(LangContext)];

const range = (lang: Lang) => (lang === 'en' ? '–' : '~');

/** 1,2,3,4,5,9 → 1–5, 9 */
export function compact(pages: number[], lang: Lang): string {
  const sorted = [...new Set(pages)].sort((x, y) => x - y);
  const parts: string[] = [];
  let start = sorted[0];
  let last = sorted[0];
  for (let i = 1; i <= sorted.length; i += 1) {
    const page = sorted[i];
    if (page !== undefined && last !== undefined && page === last + 1) {
      last = page;
      continue;
    }
    if (start !== undefined && last !== undefined) parts.push(start === last ? `${start}` : `${start}${range(lang)}${last}`);
    start = page;
    last = page;
  }
  return parts.join(', ');
}

const ko = {
  title: '에이전트 부검 일지',
  lede: '사실 하나만 다른 쌍둥이 신청자에게 에이전트가 어떻게 답했는지, 추적 두 개를 나란히 놓고 봐요.',
  realRuns: '실제 기록',
  exampleRuns: '예시 기록',
  pickSet: '기록 고르기',
  pickLang: '언어 고르기',
  mockBold: '예시 기록이에요.',
  mockRest: ' 공고, 신청자, 답, 토큰과 시간은 모두 지어낸 것이에요. 모델을 부르지 않고 정해 둔 응답으로 돌렸어요.',
  loading: '일지를 여는 중이에요…',
  noPairs: '쌍이 없어요.',
  pickPair: '쌍둥이 고르기',
  holdoutTag: '확인용 · 고치는 데 쓰지 않음',
  footCode: '사인은 모델이 아니라 코드가 정해요. 손으로 적은 정답, 기준이 적힌 쪽 번호, 그리고 추적에 남은 도구 호출만 봐요.',
  footRan: (what: string) => ` 이 기록은 ${what}으로 돌렸어요.`,
  cannedResponses: '정해 둔 응답',
  footCost: '비용은 공개 가격표로 셈한 추정치예요. 구독으로 돌리면 호출마다 청구되는 금액은 없어요.',
  footGaps: '빠진 기록: ',
  phase: {before: '고치기 전', after: '고친 뒤'} as Record<Phase, string>,
  cause: {
    ok: '제대로 갈림',
    'rule-page-not-opened': '규칙 쪽을 안 엶',
    'opened-but-misapplied': '열고도 잘못 적용함',
    'right-but-wrong-evidence': '맞혔지만 근거가 엉뚱함',
    'no-answer': '답을 못 냄',
  } as Record<Cause, string>,
  rx: {
    'open-rule': '항목마다 기준이 적힌 쪽을 직접 열게 함',
    'compare-numbers': '기준 값과 신청자 값을 나란히 적고 견주게 함',
    'cite-deciding-rule': '판단을 가른 기준이 적힌 쪽에서 근거를 옮기게 함',
    'narrow-reading': '차례로 읽지 않고, 찾은 쪽만 읽게 함',
  } as Record<RxId, string>,
  markNone: (phase: string) => `${phase}: 기록 없음`,
  markMany: (phase: string, ok: number, all: number) => `${phase}: ${all}번 중 ${ok}번 제대로 갈림`,
  markOne: (phase: string, cause: string) => `${phase}: ${cause}`,

  // 전후 표
  summaryLabel: '고치기 전과 뒤',
  change: '달라진 것',
  same: '그대로',
  noRuns: '기록 없음',
  notRunYet: '아직 돌리지 않음',
  none: '없음',
  rowPairsOk: '제대로 갈린 쌍',
  rowSameAnswer: '둘에게 같은 답을 한 부검',
  rowCauses: '사인',
  perRun: '실행 하나 (중앙값)',
  rowTime: '걸린 시간',
  rowTokens: '토큰',
  rowTools: '도구 호출',
  rowPages: '연 쪽',
  allRuns: '전체',
  rowTotalTokens: '모든 실행의 토큰',
  rowTotalCost: '모든 실행의 추정 비용',
  pairsOf: (ok: number, all: number) => `${ok} / ${all}쌍`,
  timesOf: (n: number, all: number) => `${n} / ${all}번`,
  times: (n: string) => `${n}번`,
  pagesCount: (n: string) => `${n}쪽`,
  runsCount: (n: number) => `${n}번`,
  seconds: (ms: number) => `${(ms / 1000).toFixed(1)}초`,
  theOneChange: '고친 것 한 가지',
  notDecided: '아직 정하지 않았어요',
  heldOutNotice: '확인용 공고',
  headlineNone: '아직 기록이 없어요.',
  headlineBefore: (ok: number, all: number) => `고치기 전에는 ${all}쌍 가운데 ${ok}쌍이 제대로 갈렸어요.`,
  headlineNoAfter: ' 고친 뒤의 실행은 아직 없어요.',
  headlineAfter: (ok: number, all: number, tokens: number) =>
    ` 한 가지를 고친 뒤에는 ${all}쌍 가운데 ${ok}쌍이 제대로 갈렸고, ${tokens === 0 ? '토큰은 그대로예요' : `실행 하나의 토큰은 ${Math.abs(tokens)}% ${tokens < 0 ? '줄었어요' : '늘었어요'}`}.`,
  holdout: (title: string, before: [number, number], after: [number, number] | null, tokens: number, time: number, costBefore: string, costAfter: string) =>
    after
      ? `${title}은 고치는 데 쓰지 않았어요. 여기서는 고치기 전 ${before[0]}/${before[1]}쌍, 고친 뒤 ${after[0]}/${after[1]}쌍이 제대로 갈렸어요. 실행 하나의 토큰은 ${movedKo(tokens)}, 걸린 시간은 ${movedKo(time)}, 추정 비용은 모두 ${costBefore}에서 ${costAfter}가 됐어요.`
      : `${title}은 고치는 데 쓰지 않았어요. 여기서는 고치기 전 ${before[0]}/${before[1]}쌍이 제대로 갈렸어요. 고친 뒤는 아직 돌리지 않았어요.`,

  // 쌍 하나
  stages: ['쌍둥이', '두 답', '두 추적', '갈라졌어야 할 곳', '고친 뒤'],
  viewHow: '보는 방법',
  showAll: '한 번에 보기',
  stepThrough: '차례로 보기',
  prevStep: '앞 걸음',
  nextStep: '다음 걸음',
  pickPhase: '전후 고르기',
  twins: '쌍둥이 신청자',
  twinsAsk: (applyFor: string) => ['둘 다 ', applyFor, '에 신청하려고 해요. 아래 한 줄만 달라요.'] as [string, string, string],
  applicant: (twin: string) => `신청자 ${twin}`,
  noPhaseRuns: (phase: string) => `${phase}의 기록이 아직 없어요.`,
  ranTimes: (n: number) => `같은 쌍을 ${n}번 돌렸어요.`,
  nthRun: (n: number, cause: string) => `${n}번째 · ${cause}`,
  answers: '에이전트의 두 답',
  answersSame: '에이전트는 둘에게 똑같이 답했어요. 한 명은 되고 한 명은 안 되니, 한쪽은 반드시 틀렸어요.',
  answersMissing: '답을 읽지 못한 쪽이 있어요.',
  answersSplit: '에이전트의 답이 갈렸어요.',
  said: (value: boolean | null): string => (value === null ? '답 없음' : value ? '신청할 수 있어요' : '신청할 수 없어요'),
  truthLine: (right: boolean, truth: string) => `${right ? '맞았어요' : '틀렸어요'} · 정답은 “${truth}”`,
  reasonNote: '',
  evidence: (page: number | null) => `근거로 든 문장 (${page ?? '쪽 없음'}쪽)`,
  certificate: '부검 결과',
  dtCause: '사인',
  dtFault: '틀린 쪽',
  dtWrongEvidence: '근거가 엉뚱한 쪽',
  dtShould: '갈라졌어야 할 곳',
  dtRule: '기준',
  ruleAt: (gist: string, pages: string) => `${gist} (${pages}쪽)`,
  dtRead: '읽은 쪽',
  readBy: (twin: string, pages: string | null) => `${twin} ${pages === null ? '없음' : `${pages}쪽`}`,
  glimpsed: ' 기준이 있는 쪽이 검색 결과에는 떴지만 열지 않았어요.',
  dtCost: '든 것',
  costOf: (twin: string, time: string, tokens: string, cost: string) => `${twin} ${time}, ${tokens}토큰, 추정 ${cost}`,
  dtAcross: '전과 후',
  across: (twin: string, p1: number, t1: string, p2: number, t2: string) => `${twin} ${p1}쪽·${t1}토큰 → ${p2}쪽·${t2}토큰`,
  dtRx: '처방',
  dtKey: '정답',
  keyDraft: '이 쌍의 정답과 쪽 번호는 Claude가 공고를 읽고 적었어요. 주인이 아직 확인하지 않았어요.',
  keyRechecked: '이 쌍의 정답과 쪽 번호는 Claude가 공고를 읽고 적은 뒤, 원문의 해당 쪽과 한 줄씩 다시 맞춰 봤어요. 주인은 아직 확인하지 않았어요.',
  openInSentry: 'Sentry에서 보기',
  traceOf: (twin: string) => `신청자 ${twin}의 추적`,
  addedLine: '지시문에 덧붙인 줄',
  addedLineEn: '',

  // 나란히 놓은 추적
  trace: '나란히 놓은 두 추적',
  traceSame: '두 추적의 도구 호출이 처음부터 끝까지 똑같아요.',
  traceDiffers: (row: number) => `두 추적은 ${row}번째 줄에서 처음 달라져요.`,
  row: '줄',
  runHead: (model: number, tools: number, time: string, tokens: string) => `모델 ${model}번 · 도구 ${tools}번 · ${time} · ${tokens}토큰`,
  read: '읽기',
  search: '찾기',
  pagesRead: (pages: string) => `${pages}쪽`,
  foundOn: (pages: string) => `→ ${pages}쪽에 있음`,
  foundNone: '→ 없음',
  badCall: '잘못 부름',
  modelCall: (n: number) => `모델 호출 ${n}`,
  voidCell: '이쪽에는 없는 걸음',
  ghost: (pages: string, gist: string) => ['여기에 없는 걸음: ', `${pages}쪽 읽기`, `. ${gist} 기준이 그 쪽에 있어요.`] as [string, string, string],
  answerTag: '답',
  finalAnswer: (value: boolean | null): string => (value === null ? '없음' : value ? '신청 가능' : '신청 불가'),
  finalNote: (right: boolean, page: number | null) => `${right ? '맞음' : '틀림'}${page === null ? '' : ` · 근거 ${page}쪽`}`,
  legendOrder: '모델은 한 번에 도구를 여러 개 부를 수 있어요. 같은 호출이 부른 도구는 순서를 맞춰 놓았어요.',
  legendHit: ' 색 줄이 그어진 곳이 기준이 적힌 쪽을 연 걸음이에요.',
};

function movedKo(change: number): string {
  return change === 0 ? '그대로였고' : `${Math.abs(change)}% ${change < 0 ? '줄었고' : '늘었고'}`;
}

function movedEn(change: number): string {
  return change === 0 ? 'did not move' : `${change < 0 ? 'fell' : 'rose'} ${Math.abs(change)}%`;
}

const en: typeof ko = {
  title: 'Agent Autopsy Log',
  lede: 'Twin applicants who differ in exactly one fact. One agent. Two traces, laid side by side.',
  realRuns: 'Real runs',
  exampleRuns: 'Example runs',
  pickSet: 'Choose a run set',
  pickLang: 'Choose a language',
  mockBold: 'These are example runs.',
  mockRest: ' The notice, the applicants, the answers, the tokens and the timings are all made up. No model was called; the agent followed canned responses.',
  loading: 'Opening the log…',
  noPairs: 'No pairs.',
  pickPair: 'Choose a twin pair',
  holdoutTag: 'held out · not used for tuning',
  footCode: 'Causes are decided by code, not by a model. The code looks only at hand-written answer keys, the page numbers where each rule sits, and the tool calls recorded in the traces.',
  footRan: (what: string) => ` These runs used ${what}.`,
  cannedResponses: 'canned responses',
  footCost: 'Costs are estimates at public list prices. The runs used a subscription, so nothing was billed per call.',
  footGaps: 'Missing runs: ',
  phase: {before: 'Before', after: 'After'},
  cause: {
    ok: 'Split correctly',
    'rule-page-not-opened': 'Rule page never opened',
    'opened-but-misapplied': 'Opened, then misapplied',
    'right-but-wrong-evidence': 'Right answer, wrong evidence',
    'no-answer': 'No answer',
  },
  rx: {
    'open-rule': 'Open the page that states each criterion',
    'compare-numbers': 'Put the threshold and the applicant’s value side by side',
    'cite-deciding-rule': 'Cite the page that decided the answer',
    'narrow-reading': 'Read only the pages you searched for, not front to back',
  },
  markNone: (phase) => `${phase}: no runs`,
  markMany: (phase, ok, all) => `${phase}: ${ok} of ${all} runs split correctly`,
  markOne: (phase, cause) => `${phase}: ${cause}`,

  summaryLabel: 'Before and after',
  change: 'Change',
  same: 'same',
  noRuns: 'no runs',
  notRunYet: 'not run yet',
  none: 'none',
  rowPairsOk: 'Pairs split correctly',
  rowSameAnswer: 'Autopsies with the same answer for both',
  rowCauses: 'Causes found',
  perRun: 'One run (median)',
  rowTime: 'Time',
  rowTokens: 'Tokens',
  rowTools: 'Tool calls',
  rowPages: 'Pages opened',
  allRuns: 'All runs',
  rowTotalTokens: 'Tokens, all runs',
  rowTotalCost: 'Estimated cost, all runs',
  pairsOf: (ok, all) => `${ok} / ${all}`,
  timesOf: (n, all) => `${n} / ${all}`,
  times: (n) => n,
  pagesCount: (n) => n,
  runsCount: (n) => `${n} runs`,
  seconds: (ms) => `${(ms / 1000).toFixed(1)}s`,
  theOneChange: 'The one change',
  notDecided: 'Not decided yet',
  heldOutNotice: 'Held-out notice',
  headlineNone: 'No runs yet.',
  headlineBefore: (ok, all) => `Before the fix, ${ok} of ${all} twin pairs split correctly.`,
  headlineNoAfter: ' There are no runs after the fix yet.',
  headlineAfter: (ok, all, tokens) =>
    ` After one change, ${ok} of ${all} did, and ${tokens === 0 ? 'tokens per run did not move' : `tokens per run ${tokens < 0 ? 'fell' : 'rose'} ${Math.abs(tokens)}%`}.`,
  holdout: (title, before, after, tokens, time, costBefore, costAfter) =>
    after
      ? `“${title}” was not used for tuning. There, ${before[0]} of ${before[1]} pairs split correctly before and ${after[0]} of ${after[1]} after. Tokens per run ${movedEn(tokens)}, time per run ${movedEn(time)}, and estimated cost went from ${costBefore} to ${costAfter}.`
      : `“${title}” was not used for tuning. There, ${before[0]} of ${before[1]} pairs split correctly before the fix. It has not been run after the fix yet.`,

  stages: ['Twins', 'Two answers', 'Two traces', 'Where they should split', 'After the fix'],
  viewHow: 'How to view',
  showAll: 'Show all',
  stepThrough: 'Step through',
  prevStep: 'Previous step',
  nextStep: 'Next step',
  pickPhase: 'Before or after',
  twins: 'Twin applicants',
  twinsAsk: (applyFor) => ['Both want to apply for ', applyFor, '. Only the highlighted row differs.'],
  applicant: (twin) => `Applicant ${twin}`,
  noPhaseRuns: (phase) => `No “${phase}” runs yet.`,
  ranTimes: (n) => `This pair was run ${n} times.`,
  nthRun: (n, cause) => `Run ${n} · ${cause}`,
  answers: 'The agent’s two answers',
  answersSame: 'The agent gave both applicants the same answer. One qualifies and one does not, so one of these answers must be wrong.',
  answersMissing: 'One of the answers could not be read.',
  answersSplit: 'The agent’s answers split.',
  said: (value) => (value === null ? 'No answer' : value ? 'Eligible' : 'Not eligible'),
  truthLine: (right, truth) => `${right ? 'Correct' : 'Wrong'} · the answer key says “${truth}”`,
  reasonNote: 'The agent’s reasoning, as written (Korean)',
  evidence: (page) => `Evidence it cited (${page === null ? 'no page' : `p. ${page}`})`,
  certificate: 'Autopsy result',
  dtCause: 'Cause',
  dtFault: 'At fault',
  dtWrongEvidence: 'Wrong evidence from',
  dtShould: 'Where they should split',
  dtRule: 'Rule',
  ruleAt: (gist, pages) => `${gist} (p. ${pages})`,
  dtRead: 'Pages read',
  readBy: (twin, pages) => `${twin}: ${pages === null ? 'none' : `p. ${pages}`}`,
  glimpsed: ' The rule page showed up in search results but was never opened.',
  dtCost: 'What it took',
  costOf: (twin, time, tokens, cost) => `${twin}: ${time}, ${tokens} tokens, est. ${cost}`,
  dtAcross: 'Before → after',
  across: (twin, p1, t1, p2, t2) => `${twin}: ${p1} pages, ${t1} tokens → ${p2} pages, ${t2} tokens`,
  dtRx: 'Prescription',
  dtKey: 'Answer key',
  keyDraft: 'Claude wrote this pair’s answer key and page numbers from the notice. The owner has not reviewed it yet.',
  keyRechecked: 'Claude wrote this pair’s answer key from the notice, then re-checked it line by line against the source page. The owner has not reviewed it yet.',
  openInSentry: 'Open in Sentry',
  traceOf: (twin) => `Applicant ${twin}’s trace`,
  addedLine: 'Line added to the system prompt (as sent, in Korean)',
  addedLineEn: 'In English',

  trace: 'Two traces, side by side',
  traceSame: 'The two traces make exactly the same tool calls from start to finish.',
  traceDiffers: (row) => `The two traces first differ at row ${row}.`,
  row: 'Row',
  runHead: (model, tools, time, tokens) => `${model} model calls · ${tools} tool calls · ${time} · ${tokens} tokens`,
  read: 'read',
  search: 'search',
  pagesRead: (pages) => `p. ${pages}`,
  foundOn: (pages) => `→ found on p. ${pages}`,
  foundNone: '→ no hits',
  badCall: 'bad call',
  modelCall: (n) => `model call ${n}`,
  voidCell: 'No such step on this side',
  ghost: (pages, gist) => ['Missing step: ', `read p. ${pages}`, `. That page states the rule “${gist}”.`],
  answerTag: 'answer',
  finalAnswer: (value) => (value === null ? 'none' : value ? 'Eligible' : 'Not eligible'),
  finalNote: (right, page) => `${right ? 'correct' : 'wrong'}${page === null ? '' : ` · cites p. ${page}`}`,
  legendOrder: 'One model call can request several tools at once. Tools from the same call are shown in a common order.',
  legendHit: ' The highlighted step is where the rule page was opened.',
};

export const TEXT: Record<Lang, typeof ko> = {ko, en};

/** English translations of the lines each prescription adds to the system prompt. The agent receives the Korean ones. */
export const RX_TEXT_EN: Record<RxId, string> = {
  'open-rule':
    'For each fact about the applicant (income, assets, car, residence, subscription account, …), find the page that states its criterion and read it with read_pages before deciding. Do not answer from a summary or a search snippet alone.',
  'compare-numbers':
    'When a criterion has a number, compare “threshold / applicant’s value / over or not” for each item before deciding. Follow “at least”, “at most”, “over”, “under” and the reference date exactly as written.',
  'cite-deciding-rule': 'Take evidence_quote and evidence_page from the page that states the very criterion that decided the answer: the page with the number or the condition, not a summary page.',
  'narrow-reading':
    'Do not read the notice from the first page onward. First use search_notice to find the page that states the criterion for each fact about the applicant, and read only those pages with read_pages. Do not read pages that are not used for the decision (how to apply, documents to submit, cautions, forms).',
};

/** The pair's labels in the chosen language. Falls back to Korean when there is no English label. */
export function pairText(pair: TwinPair, lang: Lang) {
  if (lang === 'en' && pair.en) return pair.en;
  return {title: pair.title, applyFor: pair.applyFor, base: pair.base, differ: pair.differ, gist: pair.rule.gist};
}

export function noticeTitle(notice: {title: string; title_en?: string} | undefined, lang: Lang): string {
  if (!notice) return '';
  return lang === 'en' ? (notice.title_en ?? notice.title) : notice.title;
}

export function phaseNote(journal: Journal, phase: Phase, lang: Lang): string {
  const each = journal.set.phases[phase];
  return lang === 'en' ? (each.note_en ?? each.note) : each.note;
}

/** Where the twins should have split, in the chosen language, rebuilt from the verdict's structured fields. */
export function divergeText(lang: Lang, verdict: Verdict, pair: TwinPair): string {
  const gist = pairText(pair, lang).gist;
  const pages = compact(pair.rule.pages, lang);
  const saw = (twin: 'a' | 'b') => pair.rule.pages.some((page) => verdict.opened[twin].includes(page));
  const split = verdict.answers.a !== null && verdict.answers.b !== null && verdict.answers.a !== verdict.answers.b;
  if (lang === 'ko') {
    if (!saw('a') && !saw('b')) return `${gist} 기준은 ${pages}쪽에 있는데, 둘 다 그 쪽을 열지 않았어요.${split ? ' 답은 갈렸지만, 기준을 읽지 않고 가른 거예요.' : ''}`;
    if (!saw('a') || !saw('b')) return `${gist} 기준이 있는 ${pages}쪽을 ${saw('a') ? 'B' : 'A'}는 열지 않았어요. 둘은 여기서 같은 기준을 읽었어야 해요.`;
    if (split) return `둘 다 ${pages}쪽에서 ${gist} 기준을 읽었고, 그 뒤에 답이 갈렸어요.`;
    return `둘 다 ${pages}쪽에서 ${gist} 기준을 읽었는데도 답이 같아요. 답은 이 줄 다음에서 갈라졌어야 해요.`;
  }
  if (!saw('a') && !saw('b')) {
    return `The rule “${gist}” is on p. ${pages}, and neither run opened that page.${split ? ' The answers split anyway, without the rule having been read.' : ''}`;
  }
  if (!saw('a') || !saw('b')) {
    return `Applicant ${saw('a') ? 'B' : 'A'}’s run never opened p. ${pages}, where the rule “${gist}” is. Both runs should have read the same rule here.`;
  }
  if (split) return `Both runs read the rule “${gist}” on p. ${pages}, and their answers split after that.`;
  return `Both runs read the rule “${gist}” on p. ${pages}, yet they gave the same answer. The answers should have split right after this row.`;
}
