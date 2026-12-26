import type {Notice, ToolName} from './types.ts';

/** Pages per read. The agent has to choose what to look at instead of reading the whole notice at once. */
export const MAX_PAGES_PER_READ = 5;
const MAX_HITS = 6;
const SNIPPET_SIDE = 36;

export interface ToolResult {
  text: string;
  /** Pages opened by read_pages, or pages listed in the result of search_notice */
  pages: number[];
  is_error: boolean;
}

// Tool descriptions and tool output are Korean on purpose: the notices are Korean, and the recorded runs were made
// with exactly these strings. Changing them would change what the agent saw.
export const TOOL_SPECS: {name: ToolName; description: string}[] = [
  {
    name: 'search_notice',
    description:
      '공고 본문에서 낱말을 찾아, 그 낱말이 나오는 쪽 번호와 짧은 발췌를 돌려준다. 발췌는 한 줄뿐이니 기준을 확인하려면 read_pages로 그 쪽을 읽는다.',
  },
  {
    name: 'read_pages',
    description: `공고의 from쪽부터 to쪽까지 본문을 돌려준다. 한 번에 ${MAX_PAGES_PER_READ}쪽까지 읽을 수 있다.`,
  },
];

/** Ranks pages by how often the space-separated terms occur. No morphological analysis. */
export function searchNotice(notice: Notice, query: string): ToolResult {
  const terms = [...new Set(query.split(/[\s,·/()]+/).map((t) => t.trim()).filter((t) => t.length >= 2))];
  if (terms.length === 0) {
    return {text: '찾을 낱말을 두 글자 이상으로 적어 주세요.', pages: [], is_error: true};
  }
  const hits: {page: number; score: number; snippet: string}[] = [];
  for (const {page, text} of notice.pages) {
    const flat = text.replace(/\s+/g, ' ');
    let score = 0;
    let first = -1;
    let firstTerm = '';
    for (const term of terms) {
      let from = 0;
      let count = 0;
      for (;;) {
        const at = flat.indexOf(term, from);
        if (at < 0) break;
        if (first < 0 || at < first) {
          first = at;
          firstTerm = term;
        }
        count += 1;
        from = at + term.length;
      }
      // A longer term counts for more. Repeated hits add only a little.
      if (count > 0) score += term.length * (1 + Math.log2(count));
    }
    if (score > 0) {
      const start = Math.max(0, first - SNIPPET_SIDE);
      const end = Math.min(flat.length, first + firstTerm.length + SNIPPET_SIDE);
      const snippet = (start > 0 ? '…' : '') + flat.slice(start, end) + (end < flat.length ? '…' : '');
      hits.push({page, score, snippet});
    }
  }
  hits.sort((x, y) => y.score - x.score || x.page - y.page);
  const top = hits.slice(0, MAX_HITS);
  if (top.length === 0) {
    return {text: `"${query}"가 나오는 쪽이 없어요. 다른 낱말로 찾아보세요.`, pages: [], is_error: false};
  }
  const lines = top.map((hit) => `- ${hit.page}쪽: ${hit.snippet}`);
  const more = hits.length > top.length ? `\n(이 밖에 ${hits.length - top.length}쪽에 더 나와요)` : '';
  return {
    text: `"${query}" 검색 결과 ${top.length}건 (공고는 모두 ${notice.pages.length}쪽)\n${lines.join('\n')}${more}`,
    pages: top.map((hit) => hit.page),
    is_error: false,
  };
}

export function readPages(notice: Notice, from: number, to: number): ToolResult {
  const last = notice.pages.length;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
    return {text: `쪽 번호가 맞지 않아요. from은 1 이상, to는 from 이상이어야 해요. 공고는 1쪽부터 ${last}쪽까지예요.`, pages: [], is_error: true};
  }
  if (from > last) {
    return {text: `공고는 ${last}쪽까지예요.`, pages: [], is_error: true};
  }
  const end = Math.min(to, last, from + MAX_PAGES_PER_READ - 1);
  const picked = notice.pages.filter(({page}) => page >= from && page <= end);
  const body = picked.map(({page, text}) => `[${page}쪽]\n${text.trim()}`).join('\n\n');
  const cut = to > end ? `\n\n(한 번에 ${MAX_PAGES_PER_READ}쪽까지만 읽을 수 있어 ${end}쪽까지만 돌려줬어요.)` : '';
  return {text: body + cut, pages: picked.map(({page}) => page), is_error: false};
}

export function runTool(notice: Notice, name: string, input: Record<string, unknown>): ToolResult {
  if (name === 'search_notice') return searchNotice(notice, String(input.query ?? ''));
  if (name === 'read_pages') return readPages(notice, Number(input.from), Number(input.to ?? input.from));
  return {text: `모르는 도구예요: ${name}`, pages: [], is_error: true};
}
