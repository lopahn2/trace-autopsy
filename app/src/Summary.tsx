import type {Cause, Phase} from '../../agent/src/types.ts';
import {count, dollars} from './data.ts';
import type {Journal} from './data.ts';
import {noticeTitle, phaseNote, useLang, useT} from './i18n.ts';

type Row = {label: string; value: (phase: Phase) => string | null; delta?: (before: number, after: number) => string; raw?: (phase: Phase) => number | null};

const percentOf = (before: number, after: number) => (before > 0 ? Math.round(((after - before) / before) * 100) : 0);

/** Before and after in one table: not only right and wrong, but also how time, tokens and cost moved. */
export function Summary({journal}: {journal: Journal}) {
  const t = useT();
  const lang = useLang();
  const {before, after} = journal.summary;
  const pick = (phase: Phase) => journal.summary[phase];
  const percent = (x: number, y: number) => {
    if (x === 0) return '';
    const change = percentOf(x, y);
    return change === 0 ? t.same : `${change > 0 ? '+' : '−'}${Math.abs(change)}%`;
  };
  const rows: Row[] = [
    {
      label: t.rowPairsOk,
      value: (phase) => (pick(phase) ? t.pairsOf(pick(phase)!.pairs_ok, pick(phase)!.pairs) : null),
      raw: (phase) => pick(phase)?.pairs_ok ?? null,
      delta: (x, y) => (y === x ? t.same : `${y > x ? '+' : '−'}${Math.abs(y - x)}`),
    },
    {label: t.rowSameAnswer, value: (phase) => (pick(phase) ? t.timesOf(pick(phase)!.same_answer, pick(phase)!.verdicts) : null)},
    {label: t.rowTime, value: (phase) => (pick(phase) ? t.seconds(pick(phase)!.median_ms) : null), raw: (phase) => pick(phase)?.median_ms ?? null, delta: percent},
    {label: t.rowTokens, value: (phase) => (pick(phase) ? count(pick(phase)!.median_tokens) : null), raw: (phase) => pick(phase)?.median_tokens ?? null, delta: percent},
    {label: t.rowTools, value: (phase) => (pick(phase) ? t.times(count(pick(phase)!.median_tool_calls)) : null), raw: (phase) => pick(phase)?.median_tool_calls ?? null, delta: percent},
    {label: t.rowPages, value: (phase) => (pick(phase) ? t.pagesCount(count(pick(phase)!.median_pages_opened)) : null), raw: (phase) => pick(phase)?.median_pages_opened ?? null, delta: percent},
    {label: t.rowTotalTokens, value: (phase) => (pick(phase) ? `${count(pick(phase)!.total_tokens)} (${t.runsCount(pick(phase)!.runs)})` : null), raw: (phase) => pick(phase)?.total_tokens ?? null, delta: percent},
    {label: t.rowTotalCost, value: (phase) => (pick(phase) ? dollars(pick(phase)!.total_cost_usd) : null), raw: (phase) => pick(phase)?.total_cost_usd ?? null, delta: percent},
  ];
  const causes = (phase: Phase) =>
    pick(phase)
      ? (Object.entries(pick(phase)!.causes) as [Cause, number][])
          .filter(([cause, n]) => n > 0 && cause !== 'ok')
          .map(([cause, n]) => `${t.cause[cause]} ${n}`)
          .join(' · ') || t.none
      : null;
  const rx = journal.set.phases.after.rx;
  const headline = !before
    ? t.headlineNone
    : t.headlineBefore(before.pairs_ok, before.pairs) + (after ? t.headlineAfter(after.pairs_ok, after.pairs, percentOf(before.median_tokens, after.median_tokens)) : t.headlineNoAfter);
  const held = journal.by_role.holdout;
  const heldTitle = journal.set.notices.filter((notice) => notice.role === 'holdout').map((notice) => noticeTitle(notice, lang)).join(', ');

  return (
    <section className="summary" aria-label={t.summaryLabel}>
      <p className="headline">{headline}</p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col" />
              <th scope="col">{t.phase.before}</th>
              <th scope="col">{t.phase.after}</th>
              <th scope="col">{t.change}</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 2).map((row) => (
              <Line key={row.label} row={row} both={Boolean(before && after)} />
            ))}
            <tr>
              <th scope="row">{t.rowCauses}</th>
              <td>{causes('before') ?? t.noRuns}</td>
              <td>{causes('after') ?? t.notRunYet}</td>
              <td />
            </tr>
            <tr className="sub">
              <th scope="row" colSpan={4}>
                {t.perRun}
              </th>
            </tr>
            {rows.slice(2, 6).map((row) => (
              <Line key={row.label} row={row} both={Boolean(before && after)} />
            ))}
            <tr className="sub">
              <th scope="row" colSpan={4}>
                {t.allRuns}
              </th>
            </tr>
            {rows.slice(6).map((row) => (
              <Line key={row.label} row={row} both={Boolean(before && after)} />
            ))}
          </tbody>
        </table>
      </div>
      {/* How the notice that was never used for tuning did. It shows whether the fix only fits what it was tuned on. */}
      {held.before && (
        <p className="rx">
          <b>{t.heldOutNotice}</b>
          {t.holdout(
            heldTitle,
            [held.before.pairs_ok, held.before.pairs],
            held.after ? [held.after.pairs_ok, held.after.pairs] : null,
            held.after ? percentOf(held.before.median_tokens, held.after.median_tokens) : 0,
            held.after ? percentOf(held.before.median_ms, held.after.median_ms) : 0,
            dollars(held.before.total_cost_usd),
            held.after ? dollars(held.after.total_cost_usd) : '',
          )}
        </p>
      )}
      <p className="rx">
        <b>{t.theOneChange}</b>
        {rx.length > 0 ? rx.map((id) => t.rx[id]).join(', ') : t.notDecided}. {phaseNote(journal, 'after', lang)}
      </p>
    </section>
  );
}

function Line({row, both}: {row: Row; both: boolean}) {
  const t = useT();
  const before = row.raw?.('before') ?? null;
  const after = row.raw?.('after') ?? null;
  return (
    <tr>
      <th scope="row">{row.label}</th>
      <td>{row.value('before') ?? t.noRuns}</td>
      <td>{row.value('after') ?? t.notRunYet}</td>
      <td className="delta">{both && row.delta && before !== null && after !== null ? row.delta(before, after) : ''}</td>
    </tr>
  );
}
