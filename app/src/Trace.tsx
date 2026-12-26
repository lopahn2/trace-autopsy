import {placedTools} from '../../agent/src/autopsy.ts';
import type {PlacedTool} from '../../agent/src/autopsy.ts';
import type {Phase, Twin, TwinPair, Verdict} from '../../agent/src/types.ts';
import {count, runId} from './data.ts';
import type {Journal, Run} from './data.ts';
import {compact, pairText, useLang, useT} from './i18n.ts';

/**
 * Lays the two traces side by side, like a split diff view: equal steps share a row, a step only one twin took
 * faces an empty cell, and different calls at the same position are marked.
 * With `reveal` on, the row that opened the rule page is highlighted, and a missing read of that page is shown.
 */
export function Trace({journal, pair, verdict, phase, reveal}: {journal: Journal; pair: TwinPair; verdict: Verdict; phase: Phase; reveal: boolean}) {
  const t = useT();
  const lang = useLang();
  const a = journal.runs[runId(journal, phase, pair.id, 'a', verdict.repeat)];
  const b = journal.runs[runId(journal, phase, pair.id, 'b', verdict.repeat)];
  if (!a || !b) return null;
  const toolsA = placedTools(a.steps);
  const toolsB = placedTools(b.steps);
  const same = verdict.rows.every((row) => row.rel === 'same');
  const head = (run: Run, tools: PlacedTool[]) => (
    <span className="sum">{t.runHead(run.steps.filter((step) => step.kind === 'chat').length, tools.length, t.seconds(run.duration_ms), count(run.usage.input + run.usage.output))}</span>
  );
  const [ghostLead, ghostStep, ghostTail] = t.ghost(compact(pair.rule.pages, lang), pairText(pair, lang).gist);

  return (
    <section className="block trace">
      <h3>{t.trace}</h3>
      <p>{same ? t.traceSame : t.traceDiffers((verdict.diverged_at ?? 0) + 1)}</p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col" className="no">
                <span className="sr">{t.row}</span>
              </th>
              <th scope="col">
                {t.applicant('A')} {head(a, toolsA)}
              </th>
              <th scope="col">
                {t.applicant('B')} {head(b, toolsB)}
              </th>
            </tr>
          </thead>
          <tbody>
            {verdict.rows.map((row, index) => {
              const stepA = row.a === null ? undefined : toolsA[row.a];
              const stepB = row.b === null ? undefined : toolsB[row.b];
              // Is this step the first tool of a new model call? If so, label it with the call number.
              const firstA = stepA !== undefined && row.a !== null && toolsA[row.a - 1]?.turn !== stepA.turn;
              const firstB = stepB !== undefined && row.b !== null && toolsB[row.b - 1]?.turn !== stepB.turn;
              const marked = reveal && verdict.should_diverge.row === index;
              return (
                <tr key={index} className={`${row.rel}${marked ? ' marked' : ''}`} style={{animationDelay: `${Math.min(index, 14) * 40}ms`}}>
                  <td className="no">{index + 1}</td>
                  <Cell placed={stepA} first={firstA} rule={pair.rule.pages} reveal={reveal} />
                  <Cell placed={stepB} first={firstB} rule={pair.rule.pages} reveal={reveal} />
                </tr>
              );
            })}
            {reveal && verdict.should_diverge.kind === 'never-opened' && (
              <tr className="ghost">
                <td className="no" />
                <td colSpan={2}>
                  {ghostLead}
                  <b>{ghostStep}</b>
                  {ghostTail}
                </td>
              </tr>
            )}
            <tr className="final">
              <td className="no" />
              <Final twin="a" verdict={verdict} />
              <Final twin="b" verdict={verdict} />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="legend">
        {t.legendOrder}
        {reveal && verdict.should_diverge.row !== null && t.legendHit}
      </p>
    </section>
  );
}

function Cell({placed, first, rule, reveal}: {placed: PlacedTool | undefined; first: boolean; rule: number[]; reveal: boolean}) {
  const t = useT();
  const lang = useLang();
  if (!placed) return <td className="void" aria-label={t.voidCell} />;
  const {step, turn} = placed;
  const read = step.name === 'read_pages';
  const hitsRule = read && step.pages.some((page) => rule.includes(page));
  return (
    <td className={`${reveal && hitsRule ? 'hit' : ''}${first ? ' turn' : ''}`}>
      {first && <span className="call">{t.modelCall(turn)}</span>}
      <span className={`tool ${read ? 'read' : 'search'}`}>{read ? t.read : t.search}</span>
      {read ? (
        <span className="arg">{t.pagesRead(step.pages.length > 0 ? compact(step.pages, lang) : `${String(step.input.from)}–${String(step.input.to)}`)}</span>
      ) : (
        <>
          <span className="arg" lang="ko">
            “{String(step.input.query ?? '')}”
          </span>
          <span className="found">{step.pages.length > 0 ? t.foundOn(compact(step.pages, lang)) : t.foundNone}</span>
        </>
      )}
      {step.is_error && <span className="err">{t.badCall}</span>}
    </td>
  );
}

function Final({twin, verdict}: {twin: Twin; verdict: Verdict}) {
  const t = useT();
  return (
    <td className={verdict.correct[twin] ? 'right' : 'wrong'}>
      <span className="tool said">{t.answerTag}</span>
      <span className="arg">{t.finalAnswer(verdict.answers[twin])}</span>
      <span className="found">{t.finalNote(verdict.correct[twin], verdict.cited[twin])}</span>
    </td>
  );
}
