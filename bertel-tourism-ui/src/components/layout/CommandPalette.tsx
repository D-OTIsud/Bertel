'use client';
import { stripCombiningMarks } from '../../lib/text-fold';


import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { CornerDownLeft, Keyboard, MapPin, Plus, Search } from 'lucide-react';
import { visibleNavItems } from '../../config/nav-items';
import { searchPaletteObjects, PALETTE_SEARCH_MIN_CHARS } from '../../services/palette-search';
import { useSessionStore } from '../../store/session-store';
import { sessionQueryScopeKey } from '../../app/session-query-cache';
import { useUiStore } from '../../store/ui-store';
import { resolveTypeLabel } from '../../utils/labels';
import { Modal } from '../common/Modal';
import { CreateObjectDialog } from '../../features/object-editor/create/CreateObjectDialog';
import { clearAbandonedCreation, rememberCreationOutcome } from '../../features/object-editor/create/creation-notice';
import { confirmNavigation } from '@/lib/navigation-guard';
import { cn } from '@/lib/utils';

const SEARCH_DEBOUNCE_MS = 250;

function searchOwner(session: ReturnType<typeof useSessionStore.getState>) {
  const subject = session.authAuthority;
  if (subject && (!subject.hydrated || subject.userId !== session.userId)) return null;
  return JSON.stringify([sessionQueryScopeKey(session), subject?.epoch, session.demoMode]);
}

interface PaletteEntry {
  key: string;
  group: 'nav' | 'action' | 'object';
  label: string;
  caption?: string;
  run: () => void;
}

function normalize(value: string): string {
  return stripCombiningMarks(value
    .toLowerCase())
    .trim();
}

/** Feuille des raccourcis (D24) — dresse ce que l'app écoute réellement. */
function ShortcutHelpModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const rows: Array<[string, string]> = [
    ['Ctrl/⌘ + K', 'Ouvrir la palette de commandes'],
    ['↑ / ↓', 'Naviguer dans la palette'],
    ['Entrée', 'Exécuter l’élément en surbrillance'],
    ['Échap', 'Fermer palette, modales et tiroirs'],
    ['Tab / Maj + Tab', 'Circuler dans une modale (focus bouclé)'],
    ['← / → · Début / Fin', 'Changer d’onglet (Tableau de bord)'],
  ];
  return (
    <Modal title="Raccourcis clavier" open={open} onOpenChange={onOpenChange}>
      <table className="shortcut-table">
        <tbody>
          {rows.map(([keys, action]) => (
            <tr key={keys}>
              <td>
                <kbd>{keys}</kbd>
              </td>
              <td>{action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

/**
 * D24 — palette de commandes ⌘K (le raccourci affiché dans la TopBar était
 * décoratif) : navigation rôle-filtrée (registre partagé avec la Sidebar),
 * actions (créer une fiche, raccourcis) et recherche d'objets (tsvector
 * `object.search_document` via le RPC markers). Sélection d'une fiche = drawer.
 */
export function CommandPalette() {
  const open = useUiStore((state) => state.commandPaletteOpen);
  const setOpen = useUiStore((state) => state.setCommandPaletteOpen);
  const openDrawer = useUiStore((state) => state.openDrawer);
  const role = useSessionStore((state) => state.role);
  const demoMode = useSessionStore((state) => state.demoMode);
  const canEditObjects = useSessionStore((state) => state.canEditObjects);
  const canCreateObjects = useSessionStore((state) => state.canCreateObjects);
  const router = useRouter();
  const pathname = usePathname();
  // The palette stays mounted across AppShell navigations from both creation buttons.
  useEffect(() => { if (pathname) clearAbandonedCreation(pathname); }, [pathname]);

  const [query, setQuery] = useState('');
  const owner = useSessionStore(searchOwner);
  const authEpoch = useSessionStore((state) => state.authAuthority?.epoch ?? null);
  const [inputOwner, setInputOwner] = useState<string | null>(null);
  const owned = inputOwner !== null && inputOwner === owner;
  const [debouncedQuery, setDebouncedQuery] = useState('');
  // undefined sélectionne le premier résultat, null attend un nouveau choix.
  const [chosenKey, setChosenKey] = useState<string | null>();
  const [createOpen, setCreateOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const listRef = useRef<HTMLUListElement | null>(null);

  // Raccourci global : Ctrl/⌘+K bascule la palette (y compris depuis un champ).
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(!useUiStore.getState().commandPaletteOpen);
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [setOpen]);

  // Remise à zéro à la fermeture (la prochaine ouverture repart propre).
  useEffect(() => {
    if (!open) {
      setQuery('');
      setDebouncedQuery('');
      setChosenKey(undefined);
    }
  }, [open]);

  // An observer can retain its last value after the session cache was cleared.
  // Expire the request even if two transitions are batched into a single render.
  useEffect(() => useSessionStore.subscribe((next, previous) => {
    if (searchOwner(next) === searchOwner(previous)) return;
    setInputOwner(null);
    setDebouncedQuery('');
  }), []);

  useEffect(() => {
    if (!owned) return;
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, owned]);

  const objectsQuery = useQuery({
    // A rapid A → B → A transition can leave the visible profile unchanged.
    queryKey: [demoMode ? 'palette-search-demo' : 'palette-search', debouncedQuery,
      ...(authEpoch === null ? [] : [authEpoch])],
    queryFn: () => searchPaletteObjects(debouncedQuery),
    enabled: open && owned && debouncedQuery.trim().length >= PALETTE_SEARCH_MIN_CHARS,
    staleTime: 30 * 1000,
  });
  const currentSearch = open && owned && query === debouncedQuery && query.trim().length >= PALETTE_SEARCH_MIN_CHARS;
  const matchingObjects = currentSearch && !objectsQuery.isPlaceholderData && !objectsQuery.isError
    ? objectsQuery.data : undefined;

  const entries = useMemo<PaletteEntry[]>(() => {
    if (!open) return [];
    const needle = normalize(query);
    // The session or its grants can change before a pending render commits,
    // including while the editor asks for permission to leave.
    function mayLeave() {
      const current = () => {
        const session = useSessionStore.getState();
        return owner !== null && owner === searchOwner(session)
          && canEditObjects === session.canEditObjects
          && canCreateObjects === session.canCreateObjects;
      };
      return current() && confirmNavigation() && current();
    }
    const navEntries: PaletteEntry[] = (owner === null ? [] : visibleNavItems(role, demoMode, canEditObjects))
      .filter((item) => !needle || normalize(`${item.label} ${item.caption}`).includes(needle))
      .map((item) => ({
        key: `nav:${item.to}`,
        group: 'nav' as const,
        label: item.label,
        caption: item.caption,
        run: () => {
          // MET-01 — a dirty editor's guard must be honored before leaving via the palette,
          // same as an in-app link; cancelling keeps the palette open with its state intact.
          if (!mayLeave()) return;
          setOpen(false);
          router.push(item.to);
        },
      }));

    const actionEntries: PaletteEntry[] = [];
    if (owner !== null && canCreateObjects && (!needle || normalize('créer une fiche nouvelle').includes(needle))) {
      actionEntries.push({
        key: 'action:create',
        group: 'action',
        label: 'Créer une fiche',
        caption: 'Nouvel établissement, itinéraire, événement…',
        run: () => {
          if (!mayLeave()) return;
          setOpen(false);
          setCreateOpen(true);
        },
      });
    }
    if (!needle || normalize('raccourcis clavier aide').includes(needle)) {
      actionEntries.push({
        key: 'action:shortcuts',
        group: 'action',
        label: 'Raccourcis clavier',
        caption: 'Afficher la feuille des raccourcis',
        run: () => {
          setOpen(false);
          setShortcutsOpen(true);
        },
      });
    }

    const objectEntries: PaletteEntry[] = (matchingObjects ?? []).map((card) => ({
      key: `object:${card.id}`,
      group: 'object' as const,
      label: card.name,
      caption: [resolveTypeLabel(card.type), card.location?.city].filter(Boolean).join(' · '),
      run: () => {
        if (inputOwner === null || inputOwner !== searchOwner(useSessionStore.getState())) return;
        setOpen(false);
        openDrawer(card.id);
      },
    }));

    return [...objectEntries, ...navEntries, ...actionEntries];
  }, [open, query, role, demoMode, canEditObjects, canCreateObjects, matchingObjects, inputOwner, owner, router, setOpen, openDrawer]);

  const highlight = chosenKey === undefined ? 0 : entries.findIndex((entry) => entry.key === chosenKey);
  const active = entries[highlight];
  useEffect(() => {
    // Une destination retirée ne doit pas redevenir active si elle réapparaît.
    if (open && typeof chosenKey === 'string' && !active) setChosenKey(null);
  }, [open, chosenKey, active]);

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? Math.min(entries.length - 1, highlight + 1) : Math.max(0, highlight - 1);
      if (entries[next]) setChosenKey(entries[next].key);
    } else if (event.key === 'Enter') {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      event.preventDefault();
      active?.run();
    }
  }

  // Garde l'option en surbrillance visible dans la liste scrollable (absent de jsdom).
  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('[data-highlighted="true"]');
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest' });
    }
  }, [highlight, entries.length]);

  const groupLabels: Record<PaletteEntry['group'], string> = {
    object: 'Fiches',
    nav: 'Aller à',
    action: 'Actions',
  };
  const searching = currentSearch && objectsQuery.isFetching;

  return (
    <>
      <Modal title="Palette de commandes" open={open} onOpenChange={setOpen}>
        <div className="palette">
          <label className="palette__search">
            <Search size={14} aria-hidden />
            <input
              type="search"
              role="combobox"
              aria-expanded="true"
              aria-controls="palette-list"
              aria-activedescendant={active ? `palette-item-${active.key}` : undefined}
              aria-label="Rechercher une fiche, un module ou une action"
              placeholder="Rechercher une fiche, un module, une action…"
              value={query}
              onChange={(event) => {
                setInputOwner(owner);
                setQuery(event.target.value);
                setChosenKey(undefined);
              }}
              onKeyDown={handleInputKeyDown}
            />
            {searching ? <span className="palette__spinner">Recherche…</span> : null}
          </label>
          <ul id="palette-list" role="listbox" aria-label="Résultats de la palette" ref={listRef} className="palette__list">
            {entries.length === 0 ? (
              <li className="palette__empty" role="presentation">
                {owned && query.trim().length >= PALETTE_SEARCH_MIN_CHARS
                  ? 'Aucun résultat — essayez un autre terme.'
                  : 'Tapez pour chercher une fiche, un module ou une action.'}
              </li>
            ) : null}
            {entries.map((entry, index) => {
              const previous = entries[index - 1];
              const showGroup = !previous || previous.group !== entry.group;
              return (
                <li key={entry.key} role="presentation">
                  {showGroup ? (
                    <p className="palette__group" role="presentation">
                      {groupLabels[entry.group]}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    id={`palette-item-${entry.key}`}
                    role="option"
                    aria-selected={index === highlight}
                    data-highlighted={index === highlight || undefined}
                    className={cn('palette__item', index === highlight && 'is-highlighted')}
                    onMouseEnter={() => setChosenKey(entry.key)}
                    onClick={() => entry.run()}
                  >
                    <span className="palette__item-icon" aria-hidden>
                      {entry.group === 'object' ? <MapPin size={13} /> : entry.group === 'action' ? (
                        entry.key === 'action:shortcuts' ? <Keyboard size={13} /> : <Plus size={13} />
                      ) : (
                        <CornerDownLeft size={13} />
                      )}
                    </span>
                    <span className="palette__item-body">
                      <span className="palette__item-label">{entry.label}</span>
                      {entry.caption ? <span className="palette__item-caption">{entry.caption}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </Modal>

      <CreateObjectDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id, outcome) => {
          rememberCreationOutcome(id, outcome);
          setCreateOpen(false);
          router.push(`/objects/${id}/edit`);
        }}
        onOpenExisting={(id) => {
          setCreateOpen(false);
          router.push(`/objects/${id}/edit`);
        }}
      />
      <ShortcutHelpModal open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </>
  );
}
