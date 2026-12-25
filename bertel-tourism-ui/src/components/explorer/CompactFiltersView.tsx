'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { List } from 'lucide-react';
import { useExplorerStore } from '../../store/explorer-store';
import { useSessionStore } from '../../store/session-store';
import { deriveExplorerFilterContext } from '../../lib/explorer-filter-context';
import { DEFAULT_EXPLORER_FILTERS } from '../../utils/facets';
import type { ExplorerFilters } from '../../types/domain';
import { buildExplorerActiveChips, type ActiveChip, type ActiveChipGroup } from './explorer-active-chips';
import { removeExplorerChip } from './remove-explorer-chip';
import { cn } from '@/lib/utils';

interface CompactFiltersViewProps {
  children: ReactNode;
  active: boolean;
  /** Total de la requête courante ; null tant qu'il n'est pas connu. */
  count: number | null;
  calculating: boolean;
  error: boolean;
  onShowResults: () => void;
}

const sorted = (values: readonly string[] | undefined) => [...(values ?? [])].sort();

/** Valeurs des pastilles « compteur », dont la clé et le libellé peuvent rester identiques. */
const AGGREGATE_VALUES: Partial<Record<ActiveChipGroup, (f: ExplorerFilters) => unknown>> = {
  zone: (f) => [f.common.polygon, f.common.bbox],
  rankedLabelValues: (f) => sorted(f.common.rankedLabelValueCodes),
  environment: (f) => sorted(f.common.environmentTagsAny),
  amenityFamilies: (f) => sorted(f.common.amenityFamiliesAny),
  accommodationUnitTypes: (f) => sorted(f.common.accommodationUnitTypesAny),
  accommodationPositionings: (f) => sorted(f.common.accommodationPositioningsAny),
  accessAmenities: (f) => sorted(f.common.accessibilityAmenityCodesAny),
  sustCategories: (f) => sorted(f.common.sustainabilityCategoryCodesAny),
  sustActions: (f) => sorted(f.common.sustainabilityActionCodesAny),
  taxonomy: (f) => sorted(f.common.taxonomyAny?.map(({ domain, code }) => `${domain}:${code}`)),
  hotSubtypes: (f) => sorted(f.hot.subtypes),
  visSubtypes: (f) => sorted(f.vis.subtypes),
  srvSubtypes: (f) => sorted(f.srv.subtypes),
  meetingRoom: (f) => Object.entries(f.hot.meetingRoom ?? {}).filter(([, value]) => value != null).sort(),
  resCuisine: (f) => sorted(f.res.cuisineTypesAny),
  itiPractices: (f) => sorted(f.iti.practicesAny),
};

interface CriteriaHistory {
  signatures: ReadonlyMap<string, string>;
  /** Clés de la moins récemment à la plus récemment modifiée. */
  order: readonly string[];
}

const EMPTY_HISTORY: CriteriaHistory = { signatures: new Map(), order: [] };

/** Rend l'historique reçu quand rien n'a changé. */
function advanceHistory(history: CriteriaHistory, criteria: ActiveChip[], filters: ExplorerFilters): CriteriaHistory {
  const signatures = new Map(criteria.map((chip) => [
    chip.key,
    JSON.stringify([chip.label, chip.value, AGGREGATE_VALUES[chip.group]?.(filters)]),
  ]));
  const unchanged = (key: string) => signatures.get(key) === history.signatures.get(key);
  const keys = [...signatures.keys()];
  if (signatures.size === history.signatures.size && keys.every(unchanged)) return history;
  return {
    signatures,
    order: [
      ...history.order.filter((key) => signatures.has(key) && unchanged(key)),
      ...keys.filter((key) => !unchanged(key)),
    ],
  };
}

/**
 * Filtres en disposition compacte : le panneau reste monté (groupes dépliés et
 * position conservés) et le total reste visible en bas de l'écran.
 */
export function CompactFiltersView({ children, active, count, calculating, error, onShowResults }: CompactFiltersViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const showRef = useRef<HTMLButtonElement>(null);
  const scrollTops = useRef({ root: 0, panel: 0 });
  const selectedBuckets = useExplorerStore((s) => s.selectedBuckets);
  const common = useExplorerStore((s) => s.common);
  const hot = useExplorerStore((s) => s.hot);
  const res = useExplorerStore((s) => s.res);
  const iti = useExplorerStore((s) => s.iti);
  const vis = useExplorerStore((s) => s.vis);
  const srv = useExplorerStore((s) => s.srv);
  const evt = useExplorerStore((s) => s.evt);
  const canEditObjects = useSessionStore((s) => s.canEditObjects);

  const filters = { ...DEFAULT_EXPLORER_FILTERS, selectedBuckets, common, hot, res, iti, vis, srv, evt };
  // La préférence prestataire n'est jamais proposée au retrait.
  const criteria = deriveExplorerFilterContext(filters, { page: 'explorer', canEditObjects }, buildExplorerActiveChips(filters))
    .applied.filter((chip) => chip.group !== 'providerOnly');

  // Ajustement d'état pendant le rendu : sans effet quand les critères sont identiques.
  const [history, setHistory] = useState(() => advanceHistory(EMPTY_HISTORY, criteria, filters));
  const nextHistory = advanceHistory(history, criteria, filters);
  if (nextHistory !== history) setHistory(nextHistory);
  const lastKey = nextHistory.order[nextHistory.order.length - 1];
  const lastCriterion = criteria.find((chip) => chip.key === lastKey);

  // Un panneau masqué perd son défilement dans le navigateur : on le repose au retour.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!active || !root) return;
    const panel = root.querySelector<HTMLElement>('[data-filters-scroll]');
    if (panel) panel.scrollTop = scrollTops.current.panel;
    root.scrollTop = scrollTops.current.root;
  }, [active]);

  const empty = !error && !calculating && count === 0;
  const label = error || count === 0 ? 'Voir la liste'
    : calculating ? 'Voir les fiches'
      : count === null ? 'Voir la liste'
        : `Voir ${count} ${count === 1 ? 'fiche' : 'fiches'}`;
  const status = error ? 'Le nombre de fiches n’a pas pu être calculé.'
    : calculating ? 'Calcul du nombre de fiches…'
      : empty ? 'Aucune fiche ne correspond.' : '';

  return (
    <div
      ref={rootRef}
      hidden={!active}
      // Sur un écran très bas, l'ensemble défile : le formulaire garde une hauteur utile.
      className={cn(active
        ? 'flex h-full min-h-0 min-w-0 flex-col overflow-y-auto overflow-x-hidden [&>.filter-context-panel]:min-h-[12rem] [&>.filter-context-panel]:flex-1'
        : 'hidden')}
      onScrollCapture={(event) => {
        if (!active) return;
        const target = event.target as HTMLElement;
        if (target === rootRef.current) scrollTops.current.root = target.scrollTop;
        else if (target.hasAttribute('data-filters-scroll')) scrollTops.current.panel = target.scrollTop;
      }}
    >
      {children}
      <div className="flex min-w-0 flex-none flex-col gap-2 border-t border-line bg-surface p-3">
        <p role="status" className={status ? 'm-0 text-center text-sm leading-5 text-ink-3' : 'sr-only'}>{status}</p>
        {empty && lastCriterion ? (
          <button
            type="button"
            className="ghost-button min-h-[44px] w-full min-w-0 max-w-full flex-col justify-center !gap-[4px] !px-[6px] !py-[6px] !text-sm !leading-[1.25]"
            aria-label={`Retirer le dernier critère : ${lastCriterion.label}`}
            title={lastCriterion.label}
            onClick={() => {
              removeExplorerChip(useExplorerStore, lastCriterion);
              // Ce bouton peut disparaître : le focus reste sur l'action permanente.
              showRef.current?.focus({ preventScroll: true });
            }}
          >
            <span className="max-w-full text-center">Retirer le dernier critère</span>
            <span className="block w-full min-w-0 truncate text-center">{lastCriterion.label}</span>
          </button>
        ) : null}
        <button
          ref={showRef}
          type="button"
          className="primary-button flex min-h-[44px] w-full items-center justify-center gap-2"
          onClick={onShowResults}
        >
          <List className="h-4 w-4 flex-none" aria-hidden="true" />
          {label}
        </button>
      </div>
    </div>
  );
}
