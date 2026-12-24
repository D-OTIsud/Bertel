'use client';

// Centre d'aide /aide (spec 2026-07-03-faq-aide-design.md) : recherche métier instantanée
// (searchFaq — accents/préfixes/keywords), rubriques en chips, questions en accordéon,
// deep-links ?question=<id> (ouvre + scrolle) et ?q=<texte> (préremplit la recherche).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, Search, X } from 'lucide-react';
import { MarkdownContent } from '../components/markdown/MarkdownContent';
import { ALL_FAQ_ENTRIES } from '../features/help/content';
import { FAQ_RUBRIQUES, type FaqEntry, type FaqRubriqueId } from '../features/help/content/types';
import { receiveSearch, transferSearch } from '../features/help/search-transfer';
import { buildHelpUrl, helpUrlMatches } from '../features/help/help-url';
import { searchFaq } from '../features/help/faq-search';
import { createTypeLabel } from '../features/object-editor/create/create-object-options';
import { cn } from '@/lib/utils';

const SEARCH_DEBOUNCE_MS = 150;

const RUBRIQUE_LABEL = new Map<string, string>(FAQ_RUBRIQUES.map((r) => [r.id, r.label]));
const ENTRY_BY_ID = new Map(ALL_FAQ_ENTRIES.map((e) => [e.id, e]));

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function FaqEntryCard({
  entry,
  open,
  showRubrique,
  onToggle,
  onOpenRelated,
}: {
  entry: FaqEntry;
  open: boolean;
  showRubrique: boolean;
  onToggle: () => void;
  onOpenRelated: (id: string) => void;
}) {
  const questionId = `faq-question-${entry.id}`;
  const answerId = `faq-answer-${entry.id}`;
  const related = (entry.related ?? [])
    .map((id) => ENTRY_BY_ID.get(id))
    .filter((e): e is FaqEntry => Boolean(e));
  return (
    <article id={`faq-${entry.id}`} className={cn('help-qa', open && 'help-qa--open')}>
      <button
        type="button"
        id={questionId}
        className="help-qa__question"
        aria-expanded={open}
        aria-controls={answerId}
        onClick={onToggle}
      >
        <span className="help-qa__text">{entry.question.replace(/ \?$/, '\u00a0?')}</span>
        {showRubrique && (
          <span className="help-qa__rubrique">{RUBRIQUE_LABEL.get(entry.rubrique)}</span>
        )}
        {(entry.types ?? []).map((code) => (
          <span key={code} className="help-qa__badge">{createTypeLabel(code)}</span>
        ))}
        <ChevronDown className="help-qa__chevron" aria-hidden />
      </button>
      {open && (
        <div
          id={answerId}
          role="region"
          aria-labelledby={questionId}
          className="help-qa__answer"
        >
          <MarkdownContent markdown={entry.answer} />
          {related.length > 0 && (
            <p className="help-qa__related">
              <span>Voir aussi :</span>
              {related.map((r) => (
                <button key={r.id} type="button" onClick={() => onOpenRelated(r.id)}>
                  {r.question}
                </button>
              ))}
            </p>
          )}
        </div>
      )}
    </article>
  );
}

function questionInSearchResults(questionId: string | null, debouncedQuery: string): boolean {
  if (!questionId || !debouncedQuery.trim()) return false;
  return searchFaq(ALL_FAQ_ENTRIES, debouncedQuery).some((e) => e.id === questionId);
}

export default function HelpPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQuestion = searchParams.get('question');
  const validInitialQuestion =
    initialQuestion && ENTRY_BY_ID.has(initialQuestion) ? initialQuestion : null;

  const [query, setQuery] = useState(() => searchParams.get('q') ?? '');
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  const [openId, setOpenId] = useState<string | null>(validInitialQuestion);
  const [rubrique, setRubrique] = useState<FaqRubriqueId | 'all'>('all');
  const [scrollTargetId, setScrollTargetId] = useState<string | null>(validInitialQuestion);

  const helpInput = useRef<HTMLInputElement>(null);
  const chips = useRef<HTMLDivElement>(null);

  useEffect(() => receiveSearch('aide', (term) => {
    setRubrique('all');
    if (chips.current) chips.current.scrollLeft = 0;
    setOpenId(null);
    setScrollTargetId(null);
    setQuery(term);
    setDebouncedQuery(term);
    helpInput.current?.focus();
    helpInput.current?.scrollIntoView?.({ block: 'nearest' });
  }), []);

  function clearSearch() {
    setQuery('');
    setDebouncedQuery('');
    setOpenId(null);
    helpInput.current?.focus();
  }

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query]);

  // Unique point d'appel du routeur : ces navigations ne changent jamais de page,
  // elles synchronisent seulement l'état de l'aide dans l'URL — { scroll: false }
  // évite que Next.js repositionne la page et concurrence le scrollIntoView explicite.
  function replaceWithoutScroll(url: string) {
    router.replace(url, { scroll: false });
  }

  // URL → state : navigation navigateur, liens internes, historique.
  const qParam = searchParams.get('q') ?? '';
  const questionParam = searchParams.get('question');
  useEffect(() => {
    setQuery(qParam);
    setDebouncedQuery(qParam);

    if (questionParam && ENTRY_BY_ID.has(questionParam)) {
      setRubrique((current) => current === ENTRY_BY_ID.get(questionParam)?.rubrique ? current : 'all');
      setOpenId(questionParam);
      setScrollTargetId(questionParam);
    } else {
      setOpenId(null);
      if (questionParam) {
        replaceWithoutScroll(buildHelpUrl({ query: qParam.trim() || null, question: null }));
      }
    }
    // router.replace is stable for our navigation mock; omit router object from deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync from URL params only
  }, [qParam, questionParam]);

  // Recherche → URL (après debounce) : préserve question si encore dans les résultats.
  useEffect(() => {
    const trimmed = debouncedQuery.trim();
    let questionForUrl: string | null = null;
    if (openId && ENTRY_BY_ID.has(openId)) {
      if (trimmed) {
        if (questionInSearchResults(openId, debouncedQuery)) questionForUrl = openId;
      } else {
        questionForUrl = openId;
      }
    }
    const desired: { query?: string | null; question?: string | null } = {
      query: trimmed || null,
      question: questionForUrl,
    };
    if (!helpUrlMatches(searchParams, desired)) {
      replaceWithoutScroll(buildHelpUrl(desired));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- compare semantic URL params only
  }, [debouncedQuery, openId, qParam, questionParam]);

  // Scroll différé : la cible peut ne pas exister avant le prochain rendu.
  useEffect(() => {
    if (!scrollTargetId) return;
    const el = document.getElementById(`faq-${scrollTargetId}`);
    if (!el) return;
    el.scrollIntoView({
      block: 'start',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
    setScrollTargetId(null);
  }, [scrollTargetId, openId, debouncedQuery, rubrique]);

  function replaceHelpUrl(state: { query?: string | null; question?: string | null }) {
    if (!helpUrlMatches(searchParams, state)) {
      replaceWithoutScroll(buildHelpUrl(state));
    }
  }

  function toggleEntry(id: string) {
    const next = openId === id ? null : id;
    setOpenId(next);
    replaceHelpUrl({
      query: debouncedQuery.trim() || null,
      question: next,
    });
  }

  function openRelated(id: string) {
    if (!ENTRY_BY_ID.has(id)) return;
    setQuery('');
    setDebouncedQuery('');
    setRubrique('all');
    setOpenId(id);
    setScrollTargetId(id);
    replaceHelpUrl({ question: id });
  }

  const results = useMemo(() => {
    if (!debouncedQuery.trim()) return null;
    const entries = rubrique === 'all' ? ALL_FAQ_ENTRIES : ALL_FAQ_ENTRIES.filter((e) => e.rubrique === rubrique);
    return searchFaq(entries, debouncedQuery);
  }, [debouncedQuery, rubrique]);

  const sections = FAQ_RUBRIQUES.filter((r) => rubrique === 'all' || r.id === rubrique).map(
    (r) => ({ ...r, entries: ALL_FAQ_ENTRIES.filter((e) => e.rubrique === r.id) }),
  );

  return (
    <div className="help-app">
      <header className="help-head">
        <h1>Aide</h1>
        <p className="help-head__sub">
          Cherchez un mot du métier comme « artisan », « gîte », « atelier » ou « publier ».
        </p>
        <label className="help-label" htmlFor="help-search">Rechercher dans l'aide</label>
        <div className="help-search">
          <Search className="help-search__icon" aria-hidden />
          <input
            id="help-search"
            ref={helpInput}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                clearSearch();
              }
            }}
            placeholder="Ex. artisan"
          />
          {query && (
            <button type="button" className="help-clear" aria-label="Effacer la recherche dans l’aide" onClick={clearSearch}>
              <X size={18} aria-hidden />
            </button>
          )}
        </div>
      </header>

      <div
        role="group"
        ref={chips}
        className="help-chips"
        aria-label="Rubriques de l'aide"
        onFocus={(event) => event.target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })}
      >
        <button
          type="button"
          className={cn('help-chip', rubrique === 'all' && 'help-chip--on')}
          aria-pressed={rubrique === 'all'}
          onClick={() => setRubrique('all')}
        >
          Toutes
        </button>
        {FAQ_RUBRIQUES.map((r) => (
          <button
            key={r.id}
            type="button"
            className={cn('help-chip', rubrique === r.id && 'help-chip--on')}
            aria-pressed={rubrique === r.id}
            onClick={() => setRubrique(rubrique === r.id ? 'all' : r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>

      {results ? (
        <section className="help-results" aria-label="Résultats de recherche">
          <p className="help-count" role="status">
            {results.length} résultat{results.length > 1 ? 's' : ''}
          </p>
          {results.length === 0 ? (
            <div className="help-empty">
              <p>Aucune question ne correspond à « {debouncedQuery.trim()} ».</p>
              <p>La recherche d’aide ne parcourt pas les fiches.</p>
              {debouncedQuery.trim() === query.trim() && (
                <button className="help-search-switch" type="button" onClick={() => transferSearch('fiches', query.trim())}>
                  <Search size={16} aria-hidden />
                  <span>Chercher « {query.trim()} » dans les fiches</span>
                </button>
              )}
            </div>
          ) : (
            results.map((entry) => (
              <FaqEntryCard
                key={entry.id}
                entry={entry}
                open={openId === entry.id}
                showRubrique
                onToggle={() => toggleEntry(entry.id)}
                onOpenRelated={openRelated}
              />
            ))
          )}
        </section>
      ) : (
        <>
          {sections.map((section) => (
            <section key={section.id} className="help-section" aria-label={section.label}>
              <h2 className="help-section__title">{section.label}</h2>
              {section.entries.map((entry) => (
                <FaqEntryCard
                  key={entry.id}
                  entry={entry}
                  open={openId === entry.id}
                  showRubrique={false}
                  onToggle={() => toggleEntry(entry.id)}
                  onOpenRelated={openRelated}
                />
              ))}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
