import {useState} from 'react';
import type {Phase, Twin, TwinPair, Verdict} from '../../agent/src/types.ts';
import {count, dollars, runId, sentryTraceUrl, verdictsOf} from './data.ts';
import type {Journal, Run} from './data.ts';
import {compact, divergeText, noticeTitle, pairText, phaseNote, RX_TEXT_EN, useLang, useT} from './i18n.ts';
import {Trace} from './Trace.tsx';

const TWINS: Twin[] = ['a', 'b'];

/**
 * One pair. It can be stepped through in the five steps of the demo, or shown all at once.
 *   1 two applicants who differ in one fact → 2 the agent's two answers → 3 the two traces side by side
 *   → 4 where they should have split, and the cause → 5 the same pair after one change
 */
export function PairDetail({journal, pair}: {journal: Journal; pair: TwinPair}) {
  const t = useT();
  const lang = useLang();
  const hasAfter = verdictsOf(journal, pair.id, 'after').length > 0;
  const [stage, setStage] = useState(0);
  const [all, setAll] = useState(true);
  const [chosen, setChosen] = useState<Phase>('before');
  const [repeat, setRepeat] = useState(1);

  const last = hasAfter ? 4 : 3;
  const phase: Phase = all ? chosen : stage >= 4 ? 'after' : 'before';
  const show = (index: number) => all || stage >= index;
  const verdicts = verdictsOf(journal, pair.id, phase);
  const verdict = verdicts.find((each) => each.repeat === repeat) ?? verdicts[0];
  const notice = journal.set.notices.find((each) => each.id === pair.notice);

  return (
    <article className="detail">
      <header>
        <p className="where">{noticeTitle(notice, lang)}</p>
        <h2>{pairText(pair, lang).title}</h2>
        <div className="steps" role="group" aria-label={t.viewHow}>
          <button className={all ? 'on' : ''} onClick={() => setAll(true)}>
            {t.showAll}
          </button>
          <button
            className={all ? '' : 'on'}
            onClick={() => {
              setAll(false);
              setStage(0);
              setRepeat(1);
            }}
          >
            {t.stepThrough}
          </button>
          {!all && (
            <span className="walker">
              <button onClick={() => setStage(Math.max(0, stage - 1))} disabled={stage === 0} aria-label={t.prevStep}>
                ←
              </button>
              <span aria-live="polite">
                {stage + 1} / {last + 1} · {t.stages[stage]}
              </span>
              <button onClick={() => setStage(Math.min(last, stage + 1))} disabled={stage === last} aria-label={t.nextStep}>
                →
              </button>
            </span>
          )}
          {all && (
            <span className="phases" role="group" aria-label={t.pickPhase}>
              {(['before', 'after'] as Phase[]).map((each) => (
                <button key={each} className={chosen === each ? 'on' : ''} disabled={each === 'after' && !hasAfter} onClick={() => setChosen(each)}>
                  {t.phase[each]}
                </button>
              ))}
            </span>
          )}
        </div>
      </header>

      <Twins pair={pair} />

      {!verdict && <p className="empty">{t.noPhaseRuns(t.phase[phase])}</p>}

      {verdict && verdicts.length > 1 && (
        <p className="repeats">
          {t.ranTimes(verdicts.length)}
          {verdicts.map((each) => (
            <button key={each.repeat} className={each.repeat === verdict.repeat ? 'on' : ''} onClick={() => setRepeat(each.repeat)}>
              {t.nthRun(each.repeat, t.cause[each.cause])}
            </button>
          ))}
        </p>
      )}

      {verdict && !all && stage >= 4 && <Rx journal={journal} />}
      {verdict && show(1) && <Answers journal={journal} pair={pair} verdict={verdict} phase={phase} />}
      {verdict && show(2) && <Trace journal={journal} pair={pair} verdict={verdict} phase={phase} reveal={show(3)} />}
      {verdict && show(3) && <Certificate journal={journal} pair={pair} verdict={verdict} phase={phase} />}
      {verdict && all && chosen === 'after' && <Rx journal={journal} />}
    </article>
  );
}

function Twins({pair}: {pair: TwinPair}) {
  const t = useT();
  const lang = useLang();
  const text = pairText(pair, lang);
  const [lead, what, tail] = t.twinsAsk(text.applyFor);
  return (
    <section className="block twins">
      <h3>{t.twins}</h3>
      <p className="ask">
        {lead}
        <b>{what}</b>
        {tail}
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">{t.applicant('A')}</th>
            <th scope="col">{t.applicant('B')}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="differ">
            <th scope="row">{text.differ.label}</th>
            <td>{text.differ.a}</td>
            <td>{text.differ.b}</td>
          </tr>
          {text.base.map(([label, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td colSpan={2}>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Answers({journal, pair, verdict, phase}: {journal: Journal; pair: TwinPair; verdict: Verdict; phase: Phase}) {
  const t = useT();
  const lang = useLang();
  const text = pairText(pair, lang);
  const line = verdict.same_answer ? t.answersSame : verdict.answers.a === null || verdict.answers.b === null ? t.answersMissing : t.answersSplit;
  return (
    <section className="block answers">
      <h3>{t.answers}</h3>
      <p>{line}</p>
      <div className="pairgrid">
        {TWINS.map((twin) => {
          const run = journal.runs[runId(journal, phase, pair.id, twin, verdict.repeat)];
          const right = verdict.correct[twin];
          return (
            <div key={twin} className={`answer ${right ? 'right' : 'wrong'}`}>
              <p className="who">
                {t.applicant(twin.toUpperCase())} <span className="fact">{text.differ[twin]}</span>
              </p>
              <p className="say">{t.said(verdict.answers[twin])}</p>
              <p className="truth">{t.truthLine(right, t.said(pair.truth[twin]))}</p>
              {run?.answer && (
                <>
                  {t.reasonNote && <p className="note">{t.reasonNote}</p>}
                  <p className="reason" lang="ko">
                    {run.answer.reason}
                  </p>
                  <p className="quote">
                    {t.evidence(run.answer.evidence_page)} <q lang="ko">{run.answer.evidence_quote}</q>
                  </p>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The autopsy result: cause, who is at fault, where they should have split, the rule and its page, the next prescription. */
function Certificate({journal, pair, verdict, phase}: {journal: Journal; pair: TwinPair; verdict: Verdict; phase: Phase}) {
  const t = useT();
  const lang = useLang();
  const text = pairText(pair, lang);
  const fault = verdict.at_fault.map((twin) => t.applicant(twin.toUpperCase())).join(', ');
  const runs = TWINS.map((twin) => journal.runs[runId(journal, phase, pair.id, twin, verdict.repeat)]);
  const read = (twin: Twin) => t.readBy(twin.toUpperCase(), verdict.opened[twin].length > 0 ? compact(verdict.opened[twin], lang) : null);
  return (
    <section className={`block cert ${verdict.cause === 'ok' ? 'ok' : 'bad'}`}>
      <h3>{t.certificate}</h3>
      <dl>
        <div className="cause">
          <dt>{t.dtCause}</dt>
          <dd>{t.cause[verdict.cause]}</dd>
        </div>
        {fault && (
          <div>
            <dt>{verdict.cause === 'right-but-wrong-evidence' ? t.dtWrongEvidence : t.dtFault}</dt>
            <dd>{fault}</dd>
          </div>
        )}
        <div>
          <dt>{t.dtShould}</dt>
          <dd>{divergeText(lang, verdict, pair)}</dd>
        </div>
        <div>
          <dt>{t.dtRule}</dt>
          <dd>
            {t.ruleAt(text.gist, compact(pair.rule.pages, lang))}
            <q className="rule" lang="ko">
              {pair.rule.quote.replace(/\s+/g, ' ')}
            </q>
          </dd>
        </div>
        <div>
          <dt>{t.dtRead}</dt>
          <dd>
            {read('a')} · {read('b')}
            {(verdict.glimpsed_only.a || verdict.glimpsed_only.b) && <span className="aside">{t.glimpsed}</span>}
          </dd>
        </div>
        <div>
          <dt>{t.dtCost}</dt>
          <dd>
            {runs.map((run, index) =>
              run ? (
                <span key={index}>
                  {index === 0 ? '' : ' · '}
                  {t.costOf(index === 0 ? 'A' : 'B', t.seconds(run.duration_ms), count(run.usage.input + run.usage.output), dollars(run.cost_usd_estimate))}
                </span>
              ) : null,
            )}
          </dd>
        </div>
        <Across journal={journal} pair={pair} repeat={verdict.repeat} />
        {verdict.rx && (
          <div>
            <dt>{t.dtRx}</dt>
            <dd>{t.rx[verdict.rx]}</dd>
          </div>
        )}
        {pair.checked !== 'owner' && !journal.set.mock && (
          <div>
            <dt>{t.dtKey}</dt>
            <dd className="aside">{pair.checked === 'rechecked' ? t.keyRechecked : t.keyDraft}</dd>
          </div>
        )}
      </dl>
      {journal.sentry && (
        <p className="links">
          {t.openInSentry}
          {runs.map((run, index) =>
            run?.sentry ? (
              <a key={index} href={sentryTraceUrl(journal.sentry!.org, run.sentry.trace_id)} target="_blank" rel="noreferrer">
                {t.traceOf(index === 0 ? 'A' : 'B')}
              </a>
            ) : null,
          )}
        </p>
      )}
    </section>
  );
}

/** The same pair before and after: how pages read and tokens changed after the one fix, in one line. */
function Across({journal, pair, repeat}: {journal: Journal; pair: TwinPair; repeat: number}) {
  const t = useT();
  const pick = (phase: Phase, twin: Twin) => journal.runs[runId(journal, phase, pair.id, twin, repeat)] ?? journal.runs[runId(journal, phase, pair.id, twin, 1)];
  const pages = (run: Run) => new Set(run.steps.flatMap((step) => (step.kind === 'tool' && step.name === 'read_pages' && !step.is_error ? step.pages : []))).size;
  const line = (twin: Twin) => {
    const before = pick('before', twin);
    const after = pick('after', twin);
    if (!before || !after) return null;
    return t.across(twin.toUpperCase(), pages(before), count(before.usage.input + before.usage.output), pages(after), count(after.usage.input + after.usage.output));
  };
  const a = line('a');
  const b = line('b');
  if (!a || !b) return null;
  return (
    <div>
      <dt>{t.dtAcross}</dt>
      <dd>
        {a} · {b}
      </dd>
    </div>
  );
}

/** What was changed. Shows the line added to the system prompt as sent (Korean), and its English translation in the English UI. */
function Rx({journal}: {journal: Journal}) {
  const t = useT();
  const lang = useLang();
  const added = journal.prompts.after.replace(journal.prompts.before, '').trim();
  const rx = journal.set.phases.after.rx;
  return (
    <section className="block rxbox">
      <h3>{t.theOneChange}</h3>
      <p>
        {rx.length > 0 ? rx.map((id) => t.rx[id]).join(', ') : t.notDecided}. {phaseNote(journal, 'after', lang)}
      </p>
      {added && (
        <>
          <p className="aside">{t.addedLine}</p>
          <pre lang="ko">{added}</pre>
          {t.addedLineEn && (
            <>
              <p className="aside">{t.addedLineEn}</p>
              <pre>{rx.map((id) => `- ${RX_TEXT_EN[id]}`).join('\n')}</pre>
            </>
          )}
        </>
      )}
    </section>
  );
}
