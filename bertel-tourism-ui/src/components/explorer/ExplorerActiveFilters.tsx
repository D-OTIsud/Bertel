'use client';

import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type { ExplorerFilters } from '../../types/domain';
import { DEFAULT_EXPLORER_FILTERS, EXPLORER_STATUS_OPTIONS } from '../../utils/facets';
import { useExplorerStore } from '../../store/explorer-store';
import { removeExplorerChip } from './remove-explorer-chip';
import { useSessionStore } from '../../store/session-store';
import { canCreateLists } from '../../store/session-selectors';
import { buildSearchParams } from '../../lib/explorer-search-params';
import { deriveExplorerFilterContext } from '../../lib/explorer-filter-context';
import type { DashboardPeriod } from '../../lib/dashboard-stats-params';
import { buildDynamicListFilters, createDynamicList, listsQueryKeys } from '../../services/lists';
import { buildExplorerActiveChips } from './explorer-active-chips';
import { cn } from '@/lib/utils';
import { queryClient } from '@/app/query-client';
import { ExplorerBridgeButton } from '../dashboard/ExplorerBridgeButton';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { ExplorerFilterPopover } from './ExplorerFilterPopover';
import './explorer-active-filters.css';
import { strictErrorMessage } from '../../lib/strict-error-message';

/**
 * Barre de filtres actifs de l'Explorateur (impl. 3.2) : une pastille retirable
 * par condition active (terme de recherche compris) + « Réinitialiser ». Dérivée
 * du store ; chaque pastille ne retire que SON filtre via le setter approprié.
 */
interface ExplorerActiveFiltersProps {
  /** Hook de store à piloter — défaut = singleton Explorer (Explorer & tests inchangés). */
  useStore?: typeof useExplorerStore;
  /**
   * Dashboard uniquement : garde la barre montée même sans puce active, pour que
   * le pont vers l'Explorateur reste toujours atteignable (arbitrage PO 2026-08-30).
   * L'Explorateur, lui, continue de masquer la barre vide.
   */
  showExplorerBridge?: boolean;
  contextPage?: 'explorer' | 'dashboard';
  period?: DashboardPeriod;
  onClearPeriod?: () => void;
  onReset?: () => void;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  /** Explorateur compact : pastilles tronquées dans une zone de hauteur plafonnée. */
  compact?: boolean;
  dashboardDisclosure?: {
    expanded: boolean;
    panelId: string;
    toggle: () => void;
    buttonRef: RefObject<HTMLButtonElement | null>;
  };
}

export function ExplorerActiveFilters({
  useStore = useExplorerStore,
  showExplorerBridge = false,
  contextPage = showExplorerBridge ? 'dashboard' : 'explorer',
  period,
  onClearPeriod,
  onReset,
  returnFocusRef,
  compact = false,
  dashboardDisclosure,
}: ExplorerActiveFiltersProps = {}) {
  const common = useStore((s) => s.common);
  const selectedBuckets = useStore((s) => s.selectedBuckets);
  // D23 : les facettes par bucket alimentent désormais aussi la barre de chips.
  const hot = useStore((s) => s.hot);
  const res = useStore((s) => s.res);
  const iti = useStore((s) => s.iti);
  // Sans ces deux-là, `filters` retombait sur les défauts et les sous-types VIS/SRV
  // rétrécis restaient invisibles dans la barre.
  const vis = useStore((s) => s.vis);
  const srv = useStore((s) => s.srv);
  const evt = useStore((s) => s.evt);
  const resetAll = useStore((s) => s.resetAll);
  const router = useRouter();
  const [savingDynamic, setSavingDynamic] = useState(false);
  const orgId = useSessionStore((s) => s.orgId);
  const userId = useSessionStore((s) => s.userId);
  // Listes 2026-09-07 règle 1 — ouvert à tout membre connecté d'une organisation ; sans
  // organisation active, l'action est indisponible plutôt que d'échouer après coup.
  const canCreateDynamicList = useSessionStore(canCreateLists);
  const canEditObjects = useSessionStore((s) => s.canEditObjects);
  const scopeId = useId();
  const compactActions = useMediaQuery('(max-width: 767px)');
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());
  const stripRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | null>(null);

  const filters: ExplorerFilters = { ...DEFAULT_EXPLORER_FILTERS, common, selectedBuckets, hot, res, iti, vis, srv, evt };
  const chips = buildExplorerActiveChips(filters);
  const context = deriveExplorerFilterContext(filters, { page: contextPage, canEditObjects }, chips);
  const periodActive = Boolean(period?.updatedAtFrom || period?.updatedAtTo);
  const displayedChips = [...context.applied, ...context.memorized];
  useLayoutEffect(() => {
    if (pendingFocus.current == null) return;
    const next = displayedChips[Math.min(pendingFocus.current, displayedChips.length - 1)];
    pendingFocus.current = null;
    (next ? chipRefs.current.get(next.key) : returnFocusRef?.current ?? stripRef.current)?.focus();
  });

  if (chips.length === 0 && !periodActive && !showExplorerBridge) {
    return null;
  }

  // Le même instantané fournit le payload supporté et l'URL de contexte.
  const saveDynamic = async () => {
    if (savingDynamic || !canCreateDynamicList) return;
    const snapshot = useStore.getState() as unknown as ExplorerFilters;
    const effective = deriveExplorerFilterContext(snapshot, { page: contextPage, canEditObjects }, buildExplorerActiveChips(snapshot)).transferableFilters;
    const payload = buildDynamicListFilters(effective);
    if (payload.buckets.length === 0) return;
    setSavingDynamic(true);
    try {
      const url = `/explorer?${buildSearchParams(effective).toString()}`;
      const name = 'Liste dynamique · critères supportés';
      const id = await createDynamicList(name, payload, url);
      void queryClient.invalidateQueries({ queryKey: listsQueryKeys.myLists(orgId, userId) });
      router.push(`/listes/${id}`);
    } catch (e) {
      toast.error(strictErrorMessage(e, 'Création de la liste dynamique impossible.'));
    } finally {
      setSavingDynamic(false);
    }
  };

  const renderChip = (chip: (typeof displayedChips)[number]) => {
    const partialNote = chip.application === 'partial'
      ? `partiellement appliqué · valeurs : ${chip.appliedValues.length} appliquée${chip.appliedValues.length > 1 ? 's' : ''}, ${chip.memorizedValues.length} mémorisée${chip.memorizedValues.length > 1 ? 's' : ''}`
      : '';
    const scopeNote = chip.application === 'memorized'
      ? ' — valeur mémorisée, non appliquée à cette vue'
      : partialNote ? ` — ${partialNote}` : '';
    return (
      <button
        key={chip.key}
        ref={(node) => {
          if (node) chipRefs.current.set(chip.key, node);
          else chipRefs.current.delete(chip.key);
        }}
        type="button"
        className={cn('active-filter-chip', 'motion-pop',
          chip.application === 'memorized' && 'active-filter-chip--memorized',
          chip.application === 'partial' && 'active-filter-chip--partial',
          compact && '!h-auto !min-h-[44px] min-w-0 !max-w-full')}
        onClick={() => {
          pendingFocus.current = displayedChips.findIndex((entry) => entry.key === chip.key);
          removeExplorerChip(useStore, chip);
        }}
        title={compact ? [`${chip.label}${scopeNote}`, chip.reason].filter(Boolean).join(' — ') : chip.reason}
        aria-label={`Retirer le filtre : ${chip.label}${scopeNote}${chip.removalScope === 'group' ? ' — retire tout le groupe' : ''}`}
      >
        {compact ? <>
          <span className="min-w-0 truncate">{chip.label}{partialNote ? ` · ${partialNote}` : ''}</span>
          {' '}<span className="flex-none" aria-hidden="true">✕</span>
        </> : <>{chip.label}{partialNote ? ` · ${partialNote}` : ''} ✕</>}
      </button>
    );
  };

  const dynamicScope = 'Liste dynamique : elle se met à jour toute seule avec ces critères. La période et le statut de publication n’y sont pas repris.';
  const bridgeScope = 'Vers Explorer : critères appliqués supportés et statut effectif ; période et valeurs mémorisées non transmises.';
  const hasDynamicAction = chips.length > 0 && canCreateDynamicList;
  // Sur Explorer, le seul « Tout effacer » est dans l'en-tête des filtres (audit 3.2).
  const hasResetAction = contextPage === 'dashboard' && (chips.length > 0 || periodActive);
  const hasActions = hasDynamicAction || hasResetAction || showExplorerBridge;
  const actionScope = <>
    {hasDynamicAction && <p>{dynamicScope}</p>}
    {showExplorerBridge && <p>{bridgeScope}</p>}
  </>;
  const scopeInfo = (hasDynamicAction || showExplorerBridge) && (
    <ExplorerFilterPopover label="Informations sur les actions des critères">
      {actionScope}
    </ExplorerFilterPopover>
  );
  const actionButtons = (
    <>
      {hasDynamicAction && (
        <button
          type="button"
          className="ghost-button active-filter-strip__reset"
          disabled={savingDynamic}
          title="Créer une liste qui se met à jour toute seule avec ces critères"
          aria-describedby={scopeId}
          onClick={() => void saveDynamic()}
        >
          {savingDynamic ? 'Création…' : '★ Liste dynamique'}
        </button>
      )}
      {!compactActions && scopeInfo}
      {hasResetAction && (
        <button type="button" className="ghost-button active-filter-strip__reset" onClick={() => { pendingFocus.current = 0; (onReset ?? resetAll)(); }}>
          Réinitialiser
        </button>
      )}
      {showExplorerBridge && <ExplorerBridgeButton />}
      {compactActions && (hasDynamicAction || showExplorerBridge) && (
        <div className="explorer-filter-popover__scope">{actionScope}</div>
      )}
    </>
  );

  const count = context.applied.length + Number(periodActive);
  const statuses = context.effectiveStatuses.map((code) => EXPLORER_STATUS_OPTIONS.find((option) => option.code === code)?.label ?? code).join(', ');
  const defaultScope = contextPage === 'dashboard' && count === 0;
  const disclosure = dashboardDisclosure && (
    <div className="dashboard-scope">
      <div>
        <strong>{defaultScope ? 'Périmètre par défaut' : 'Périmètre filtré'}</strong>
        {statuses}
      </div>
      <button type="button" ref={dashboardDisclosure.buttonRef}
        aria-expanded={dashboardDisclosure.expanded} aria-controls={dashboardDisclosure.panelId}
        onClick={dashboardDisclosure.toggle}>
        {dashboardDisclosure.expanded ? 'Masquer' : 'Filtres'}{count > 0 && ` (${count})`}
      </button>
    </div>
  );
  if (dashboardDisclosure && !dashboardDisclosure.expanded) return disclosure;
  const strip = (
    <div ref={stripRef} tabIndex={-1} className={cn('active-filter-strip explorer-active-filters', compact && '!h-auto flex-none !flex-wrap')} role="region" aria-label="Filtres actifs">
      <div className={cn('explorer-active-filters__scroll', compact && 'max-h-[26dvh] min-h-0 min-w-0 !flex-col !items-stretch !overflow-x-auto !overflow-y-auto !basis-[min(10rem,100%)]')} role="group" aria-label="Résumé des critères" tabIndex={0}>
        <div className={cn('explorer-active-filters__applied', compact && 'w-full shrink-0 !flex-wrap')}>
          {!defaultScope && <span className="explorer-active-filters__label">
            Critères<span className="sr-only"> appliqués</span> · {count}
          </span>}
          {context.applied.map(renderChip)}
          {contextPage === 'dashboard' && !context.applied.some((chip) => chip.group === 'status') && (
            <span className="active-filter-strip__empty">
              {defaultScope ? 'Périmètre par défaut' : 'Statut appliqué'} : {statuses}
            </span>
          )}
          {periodActive && <button type="button" className="active-filter-chip" onClick={() => { pendingFocus.current = 0; onClearPeriod?.(); }} aria-label="Retirer le filtre : Fiches mises à jour">
            Fiches mises à jour · {period?.updatedAtFrom ?? 'début'} → {period?.updatedAtTo ?? 'aujourd’hui'} ✕
          </button>}
        </div>
        {context.memorized.length > 0 && <div className={cn('explorer-active-filters__memorized', compact && 'w-full shrink-0 !flex-wrap !border-l-0 !pl-0')}>
          <span className="explorer-active-filters__label" title="Valeurs mémorisées — non appliquées à cette vue">Mémorisés · {context.memorized.length}</span>
          {context.memorized.map(renderChip)}
        </div>}
      </div>
      {hasDynamicAction && <span id={scopeId} className="sr-only">{dynamicScope}</span>}
      {hasActions && <div className={cn('explorer-active-filters__actions', compact && 'ml-auto')}>
        {compactActions
          ? <ExplorerFilterPopover label="Actions sur les critères" actions>{actionButtons}</ExplorerFilterPopover>
          : actionButtons}
      </div>}
    </div>
  );
  return <>{disclosure}{strip}</>;
}
