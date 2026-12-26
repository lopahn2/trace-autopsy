import {useEffect, useMemo, useState} from 'react';
import type {Phase} from '../../agent/src/types.ts';
import {loadIndex, loadJournal, verdictsOf} from './data.ts';
import type {Journal, SetEntry} from './data.ts';
import {LangContext, noticeTitle, pairText, TEXT, useLang, useT} from './i18n.ts';
import type {Lang} from './i18n.ts';
import {PairDetail} from './PairDetail.tsx';
import {Summary} from './Summary.tsx';

const asked = () => new URLSearchParams(location.search);

export function App() {
  // English is the default: this screen appears as it is in the write-up and the video. ?lang=ko or the button switches to Korean.
  const [lang, setLang] = useState<Lang>(asked().get('lang') === 'ko' ? 'ko' : 'en');
  const [sets, setSets] = useState<SetEntry[] | null>(null);
  const [setId, setSetId] = useState<string | null>(null);
  const [journal, setJournal] = useState<Journal | null>(null);
  const [pairId, setPairId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const t = TEXT[lang];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = t.title;
  }, [lang, t.title]);

  useEffect(() => {
    loadIndex()
      .then((list) => {
        setSets(list);
        // Open the real runs if there are any, otherwise the example.
        setSetId(list.find((each) => each.id === asked().get('set'))?.id ?? list[0]?.id ?? null);
      })
      .catch((caught: Error) => setError(caught.message));
  }, []);

  useEffect(() => {
    if (!setId) return;
    setJournal(null);
    loadJournal(setId)
      .then((loaded) => {
        setJournal(loaded);
        setPairId(loaded.pairs.find((pair) => pair.id === asked().get('pair'))?.id ?? firstInteresting(loaded));
      })
      .catch((caught: Error) => setError(caught.message));
  }, [setId]);

  if (error) return <p className="empty">{error}</p>;
  if (!sets || !journal) return <p className="empty">{t.loading}</p>;

  const pair = journal.pairs.find((each) => each.id === pairId) ?? journal.pairs[0];
  const ran = journal.ran_with;

  return (
    <LangContext.Provider value={lang}>
      <div className="page">
        <header className="top">
          <div>
            <h1>{t.title}</h1>
            <p className="lede">{t.lede}</p>
          </div>
          <div className="switches">
            {sets.length > 1 && (
              <nav className="sets" aria-label={t.pickSet}>
                {sets.map((each) => (
                  <button key={each.id} className={each.id === setId ? 'on' : ''} onClick={() => setSetId(each.id)}>
                    {each.mock ? t.exampleRuns : t.realRuns}
                  </button>
                ))}
              </nav>
            )}
            <nav className="sets lang" aria-label={t.pickLang}>
              <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')} lang="en">
                EN
              </button>
              <button className={lang === 'ko' ? 'on' : ''} onClick={() => setLang('ko')} lang="ko">
                한국어
              </button>
            </nav>
          </div>
        </header>

        {journal.set.mock && (
          <p className="notice" role="note">
            <b>{t.mockBold}</b>
            {t.mockRest}
          </p>
        )}

        <Summary journal={journal} />

        <div className="work">
          <PairList journal={journal} selected={pair?.id ?? null} onSelect={setPairId} />
          {pair ? <PairDetail key={`${journal.set.id}/${pair.id}`} journal={journal} pair={pair} /> : <p className="empty">{t.noPairs}</p>}
        </div>

        <footer className="foot">
          <p>
            {t.footCode}
            {ran && t.footRan(ran.driver === 'mock' ? t.cannedResponses : `${ran.model}${ran.effort ? ` (${ran.effort})` : ''}`)}
          </p>
          <p>{t.footCost}</p>
          {journal.gaps.length > 0 && (
            <p>
              {t.footGaps}
              {journal.gaps.join(' ')}
            </p>
          )}
        </footer>
      </div>
    </LangContext.Provider>
  );
}

/** Opens a pair worth looking at first: the first one that did not split correctly before the fix, or simply the first. */
function firstInteresting(journal: Journal): string | null {
  const odd = journal.verdicts.find((each) => each.phase === 'before' && each.cause !== 'ok');
  return odd?.pair ?? journal.pairs[0]?.id ?? null;
}

function PairList({journal, selected, onSelect}: {journal: Journal; selected: string | null; onSelect: (id: string) => void}) {
  const t = useT();
  const lang = useLang();
  const groups = useMemo(
    () => journal.set.notices.map((notice) => ({notice, pairs: journal.pairs.filter((pair) => pair.notice === notice.id)})).filter((group) => group.pairs.length > 0),
    [journal],
  );
  return (
    <nav className="pairs" aria-label={t.pickPair}>
      {groups.map(({notice, pairs}) => (
        <section key={notice.id}>
          <h2>
            {notice.url ? (
              <a href={notice.url} target="_blank" rel="noreferrer">
                {noticeTitle(notice, lang)}
              </a>
            ) : (
              noticeTitle(notice, lang)
            )}
            {notice.role === 'holdout' && <span className="tag">{t.holdoutTag}</span>}
          </h2>
          <ul>
            {pairs.map((pair) => (
              <li key={pair.id}>
                <button className={pair.id === selected ? 'on' : ''} onClick={() => onSelect(pair.id)} aria-current={pair.id === selected}>
                  <span className="name">{pairText(pair, lang).title}</span>
                  <span className="marks">
                    <Mark journal={journal} pair={pair.id} phase="before" />
                    <Mark journal={journal} pair={pair.id} phase="after" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

/** The small marks in the list: how the pair did before and after. With repeats, how many of them split correctly. */
function Mark({journal, pair, phase}: {journal: Journal; pair: string; phase: Phase}) {
  const t = useT();
  const verdicts = verdictsOf(journal, pair, phase);
  if (verdicts.length === 0) return <span className="mark none" title={t.markNone(t.phase[phase])} />;
  const ok = verdicts.filter((each) => each.cause === 'ok').length;
  const worst = verdicts.find((each) => each.cause !== 'ok');
  const text = verdicts.length > 1 ? t.markMany(t.phase[phase], ok, verdicts.length) : t.markOne(t.phase[phase], t.cause[worst ? worst.cause : 'ok']);
  return (
    <span className={`mark ${ok === verdicts.length ? 'ok' : ok === 0 ? 'bad' : 'mixed'}`} title={text}>
      <span className="sr">{text}</span>
    </span>
  );
}
