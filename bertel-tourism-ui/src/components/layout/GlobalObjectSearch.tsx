'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Building2, CircleHelp, Search, X } from 'lucide-react';
import { receiveSearch, transferSearch } from '../../features/help/search-transfer';
import { useNameMatchQuery } from '../../hooks/useNameMatchQuery';
import { STATUS_LABELS } from '../../lib/object-status-labels';
import { NAME_MATCH_MIN_CHARS, type NameMatch } from '../../services/name-search';
import { useExplorerStore } from '../../store/explorer-store';
import { useSessionStore } from '../../store/session-store';
import { useUiStore } from '../../store/ui-store';
import { resolveTypeLabel } from '../../utils/labels';
import styles from './GlobalObjectSearch.module.css';

const BOX_ID = 'global-object-options';
const DASHBOARD_LABEL = 'Rechercher une fiche dans Explorer';

type Option =
  | { key: string; kind: 'object'; match: NameMatch }
  | { key: 'help' | 'explorer'; kind: 'help' | 'explorer' };

function Highlight({ text, term }: { text: string; term: string }) {
  const offset = text.toLowerCase().indexOf(term.toLowerCase());
  if (offset < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, offset)}
      <mark>{text.slice(offset, offset + term.length)}</mark>
      {text.slice(offset + term.length)}
    </>
  );
}

// Le clavier virtuel peut réduire la zone visible sans modifier la taille de la fenêtre.
function usePopupSpace(visible: boolean) {
  const field = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = field.current;
    if (!element || !visible) return;
    const viewport = window.visualViewport;
    function fit() {
      if (!element) return;
      const bottom = element.getBoundingClientRect().bottom;
      const available = (viewport ? viewport.height + viewport.offsetTop : window.innerHeight) - bottom;
      element.toggleAttribute('data-short-popup', available < 275);
      element.style.setProperty('--popup-space', Math.max(56, available - 14) + 'px');
    }
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(element.closest('header') ?? element);
    window.addEventListener('resize', fit);
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', fit);
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
    };
  }, [visible]);
  return field;
}

export function GlobalObjectSearch({ pathname }: { pathname: string | null }) {
  const router = useRouter();
  const isHelp = pathname === '/aide';
  const isLists = pathname === '/listes';
  const canExplore = useSessionStore((state) => state.role !== 'owner');
  const dashboard = canExplore && (pathname === '/dashboard' || pathname?.startsWith('/dashboard/'));
  const placeholder = isLists
    ? 'Nom, ville…'
    : dashboard
      ? DASHBOARD_LABEL
      : pathname?.startsWith('/listes/')
        ? 'Nom, ville, équipement, plat, label…'
        : 'Nom, ville';
  const input = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLLIElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  // Seul le tableau de bord reprend la valeur précédente. La frappe hors
  // Explorer reste locale jusqu’à validation, y compris si le menu est fermé.
  const [draft, setDraft] = useState(() => (dashboard ? useExplorerStore.getState().common.search : ''));
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const term = draft.trim();
  const visible = open && term.length > 0;
  const field = usePopupSpace(visible);
  const query = useNameMatchQuery(visible ? term : '', 'global');
  const matches = query.state === 'ready' ? query.data : [];
  const short = term.length < NAME_MATCH_MIN_CHARS;
  const noMatch = query.state === 'ready' && !matches.length;
  const unavailable = query.state === 'unavailable';
  const options: Option[] = matches.map((match) => ({ kind: 'object', key: 'id:' + match.id, match }));
  if (isHelp && (noMatch || unavailable)) options.push({ kind: 'help', key: 'help' });
  if (canExplore) options.push({ kind: 'explorer', key: 'explorer' });

  // Une réponse tardive peut ajouter des lignes devant l'action déjà visée.
  const active = options.findIndex((option) => option.key === activeKey);
  const expanded = visible && options.length > 0;
  const notice = short
    ? 'Saisissez au moins deux caractères pour les suggestions.'
    : unavailable
      ? 'Suggestions indisponibles.'
      : noMatch
        ? 'Aucun nom de fiche ne correspond à «\u00a0' + term + '\u00a0».'
        : query.state === 'waiting'
          ? 'Recherche de fiches…'
          : '';

  useEffect(() => {
    if (!isHelp) return;
    return receiveSearch('fiches', (text) => {
      setDraft(text);
      setActiveKey(null);
      input.current?.focus();
      setOpen(true);
    });
  }, [isHelp]);

  useLayoutEffect(() => {
    if (!visible) return;
    if (active < 0 && popup.current) popup.current.scrollTop = 0;
    else selected.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  }, [visible, active, activeKey, term]);

  function close() {
    setOpen(false);
    setActiveKey(null);
  }

  function clear() {
    setDraft('');
    input.current?.focus();
    close();
  }

  function choose(option?: Option) {
    close();
    if (option?.kind === 'help') {
      transferSearch('aide', term);
    } else if (option?.kind === 'object') {
      // La route restaure la fiche et les filtres existants. Un propriétaire
      // n'a pas accès à /explorer et conserve l'ouverture du tiroir sur place.
      if (canExplore) router.push('/explorer?' + new URLSearchParams({ fiche: option.match.id }));
      else useUiStore.getState().openDrawer(option.match.id);
    } else if (term && canExplore) {
      useExplorerStore.getState().setSearch(term);
      router.push('/explorer');
    }
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab') {
      close();
    } else if (event.key === 'Escape' && draft) {
      event.preventDefault();
      event.stopPropagation();
      if (visible) close();
      else clear();
    } else if (event.key === 'Enter' && term) {
      event.preventDefault();
      if (active >= 0 || canExplore) choose(options[active]);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && term) {
      event.preventDefault();
      setOpen(true);
      const next = active + (event.key === 'ArrowDown' ? 1 : -1);
      const index = next < -1 ? options.length - 1 : next;
      setActiveKey(options[index]?.key ?? null);
    }
  }

  return (
    <div
      role="search"
      aria-label="Recherche générale"
      className="order-3 flex w-full min-w-0 max-w-[860px] flex-col gap-1 md:order-none md:flex-[1_1_18rem] lg:flex-row lg:items-center lg:gap-3"
    >
      {isLists && (
        <label htmlFor="lists-global-search" className="min-w-0 text-sm font-semibold text-ink-2">
          Rechercher une fiche
        </label>
      )}
      <div ref={field} className={styles.field}>
        <label className={styles.label}>
          <Search size={16} aria-hidden />
          {!isLists && !dashboard && <span className={styles.scope}>Fiches</span>}
          <input
            ref={input}
            id={isLists ? 'lists-global-search' : undefined}
            type="text"
            role="combobox"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            aria-label={isLists ? undefined : dashboard ? DASHBOARD_LABEL : 'Rechercher des fiches'}
            placeholder={placeholder}
            value={draft}
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={expanded ? BOX_ID : undefined}
            aria-activedescendant={expanded && active >= 0 ? BOX_ID + '-' + active : undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              setActiveKey(null);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={close}
            onKeyDown={handleKey}
          />
        </label>
        {draft && (
          <button type="button" className={styles.clear} aria-label="Effacer la recherche de fiches" onClick={clear}>
            <X size={18} aria-hidden />
          </button>
        )}
        {dashboard && (
          <Link
            href="/explorer"
            className={styles.link}
            aria-label="Ouvrir Explorer"
            title="Ouvrir Explorer"
            onNavigate={() => {
              // Le lien valide aussi l’effacement explicite du terme repris depuis Explorer.
              useExplorerStore.getState().setSearch(term);
            }}
          >
            <span>Explorer</span> <ArrowUpRight size={18} aria-hidden />
          </Link>
        )}
        {(!draft || dashboard) && (
          <button
            type="button"
            className={styles.shortcut}
            aria-label="Ouvrir la palette de commandes (Ctrl+K)"
            title="Palette de commandes (Ctrl+K)"
            onClick={() => useUiStore.getState().setCommandPaletteOpen(true)}
          >
            ⌘K
          </button>
        )}
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {visible && !short && query.state !== 'waiting'
            ? notice || matches.length + (matches.length === 1 ? ' suggestion' : ' suggestions')
            : ''}
        </span>
        {visible && (
          <>
            {isHelp && (
              <span className={styles.veil} aria-hidden onMouseDown={(e) => e.preventDefault()} onClick={close} />
            )}
            <div className={styles.popup} ref={popup} onMouseDown={(event) => event.preventDefault()}>
              <p className={styles.heading} id="global-search-heading">
                <strong>Suggestions par nom</strong>
                {canExplore && ' · ouverture dans Explorer'}
              </p>
              {notice && <p className={styles.notice}>{notice}</p>}
              {expanded && (
                <ul role="listbox" id={BOX_ID} aria-labelledby="global-search-heading">
                  {options.map((option, index) => {
                    const match = option.kind === 'object' ? option.match : null;
                    const Icon = match ? Building2 : option.kind === 'help' ? CircleHelp : ArrowRight;
                    const enter = active >= 0 ? index === active : option.kind === 'explorer';
                    return (
                      <li
                        key={option.key}
                        ref={index === active ? selected : undefined}
                        role="option"
                        id={BOX_ID + '-' + index}
                        aria-selected={index === active}
                        className={styles.option}
                        onClick={() => choose(option)}
                      >
                        <span className={styles.icon}>
                          <Icon size={18} aria-hidden />
                        </span>
                        <span className={styles.text}>
                          <strong>
                            {match ? (
                              <Highlight text={match.name} term={term} />
                            ) : option.kind === 'help' ? (
                              'Chercher «\u00a0' + term + '\u00a0» dans l’aide'
                            ) : (
                              'Voir les résultats pour «\u00a0' + term + '\u00a0»'
                            )}
                          </strong>
                          {match && match.status !== 'published' && STATUS_LABELS[match.status] && (
                            <b>{STATUS_LABELS[match.status]}</b>
                          )}
                          <span>
                            {match ? (
                              <Highlight
                                text={[resolveTypeLabel(match.type), match.city].filter(Boolean).join(' · ')}
                                term={term}
                              />
                            ) : option.kind === 'help' ? (
                              'Questions de cette page'
                            ) : (
                              'Dans Explorer'
                            )}
                          </span>
                        </span>
                        {enter && (
                          <span className={styles.enter} aria-hidden>
                            {match && <span>Ouvrir la fiche</span>}
                            <kbd>Entrée</kbd>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {expanded && (
                <p aria-hidden className={styles.hint}>
                  <span>
                    <kbd>↑</kbd> <kbd>↓</kbd> parcourir
                  </span>
                  <span>
                    <kbd>Entrée</kbd> valider
                  </span>
                  <span>
                    <kbd>Échap</kbd> fermer
                  </span>
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
