"use client";

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { parseSearchParams } from '../lib/explorer-search-params';
import { FiltersPanel } from '../components/explorer/FiltersPanel';
import { CompactFiltersView } from '../components/explorer/CompactFiltersView';
import { ResultsList } from '../components/explorer/ResultsList';
import { ResultsTableView } from '../components/explorer/ResultsTableView';
import { ExplorerViewSwitch } from '../components/explorer/ExplorerViewSwitch';
import { SelectGeolocated, SelectionBar } from '../components/explorer/SelectionBar';
import { useExplorerCardsQuery, useExplorerMarkersQuery, useExplorerReferencesQuery } from '../hooks/useExplorerQueries';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useExplorerStore } from '../store/explorer-store';
import { useExplorerViewStore, type ExplorerViewMode } from '../store/explorer-view-store';
import { useUiStore } from '../store/ui-store';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { EmptyState } from '../components/common/EmptyState';
import { ExplorerActiveFilters } from '../components/explorer/ExplorerActiveFilters';
import { buildExplorerErrorBanner } from './explorer-error';
import { cn } from '@/lib/utils';
import { PageSearch } from '../components/common/PageSearch';

const MapPanel = lazy(async () => ({ default: (await import('../components/explorer/MapPanel')).MapPanel }));

// D16 : colonnes de grille par mode (littéraux complets — requis par le JIT Tailwind).
const GRID_BY_MODE: Record<ExplorerViewMode, string> = {
  split: 'grid-cols-[296px_minmax(320px,0.8fr)_minmax(420px,1.4fr)]',
  liste: 'grid-cols-[296px_minmax(0,1fr)]',
  table: 'grid-cols-[296px_minmax(0,1fr)]',
  carte: 'grid-cols-[296px_minmax(0,1fr)]',
};

function MapFallback({ headerActions }: { headerActions?: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-line bg-surface">
      <div className="flex h-14 flex-none items-center justify-between gap-2 border-b border-line bg-surface px-4">
        <span className="font-display text-[13px] font-bold tracking-tight text-ink">Carte</span>
        {headerActions}
      </div>
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-ink-3">Chargement de la carte...</div>
    </div>
  );
}

const COMPACT_EXPLORER_BREAKPOINT = '(max-width: 1180px)';
type ExplorerPanelKey = 'filters' | 'results' | 'map';

const panelLabels: Record<ExplorerPanelKey, string> = {
  filters: 'Filtres',
  results: 'Liste',
  map: 'Carte',
};

// The location changes before Next mirrors it. Revoke stale handlers at popstate,
// including a gesture that spans a Back/Forward pair coalesced by React.
function useSelectionTraversal() {
  const serial = useRef(0);
  const [ready, setReady] = useState<number | null>(0);
  useEffect(() => {
    let pending: string | null = null;
    const settled = () => {
      if (pending === null || pending !== useExplorerStore.getState().common.search) return;
      pending = null;
      setReady(serial.current);
    };
    const traverse = () => {
      const term = parseSearchParams(new URLSearchParams(window.location.search)).common?.search ?? '';
      if (pending === null && term === useExplorerStore.getState().common.search) return;
      pending = term;
      serial.current++;
      setReady(null);
      settled();
    };
    const unsubscribe = useExplorerStore.subscribe(settled);
    window.addEventListener('popstate', traverse);
    return () => {
      window.removeEventListener('popstate', traverse);
      unsubscribe();
    };
  }, []);
  const canSelectNow = useCallback(() => ready === serial.current, [ready]);
  return { ready, canSelectNow };
}

export default function ExplorerPage() {
  const isCompactExplorer = useMediaQuery(COMPACT_EXPLORER_BREAKPOINT);
  const filtersTabRef = useRef<HTMLButtonElement>(null);
  const mapTabRef = useRef<HTMLButtonElement>(null);
  const compactReturnFocusRef = useRef<(() => boolean) | null>(null);
  const resetButtonRef = useRef<HTMLButtonElement>(null);
  const [activeMobilePanel, setActiveMobilePanel] = useState<ExplorerPanelKey>('results');
  const resultsTabRef = useRef<HTMLButtonElement>(null);
  // Une fois ouverts, les filtres compacts restent montés pour garder leur position.
  const [filtersVisited, setFiltersVisited] = useState(false);
  // D16 : mode de vue (Liste / Table / Carte / Split) — préférence persistée.
  // Le mobile garde ses onglets (la table est un outil desktop, repli D17 <960px).
  const viewMode = useExplorerViewStore((state) => state.viewMode);
  const setViewMode = useExplorerViewStore((state) => state.setViewMode);
  const cardsQuery = useExplorerCardsQuery();
  const markersQuery = useExplorerMarkersQuery();
  const referencesQuery = useExplorerReferencesQuery();
  // Hydration guard : `explorer-references` est persistée (meta.persist, Providers.tsx) et le
  // repli démo la résout quasi immédiatement — le premier rendu client peut donc déjà porter
  // des données que le serveur (jamais côté références) n'a pas rendues, ce qui fait diverger
  // FiltersPanel (groupe « Labels et classements » vs « Tags » seul) entre SSR et hydratation.
  // Même convention que TopBar.tsx (isMounted) : on ne relâche les vraies références qu'après
  // le montage, jamais pendant le rendu qui doit correspondre au HTML serveur.
  const [referencesHydrated, setReferencesHydrated] = useState(false);
  useEffect(() => {
    setReferencesHydrated(true);
  }, []);
  const filtersReferences = referencesHydrated ? referencesQuery.data : undefined;

  const cards = cardsQuery.data ?? [];
  // §125 — the map is fed by its own lightweight markers query (the full matching
  // geolocated set), decoupled from the lazily-paginated card list.
  const markers = useMemo(() => markersQuery.data ?? [], [markersQuery.data]);
  const { ready, canSelectNow } = useSelectionTraversal();
  const selectionScope = ready !== null && cardsQuery.readyScope && cardsQuery.readyScope === markersQuery.readyScope
    ? `${ready}:${cardsQuery.readyScope}` : null;
  const selectionError = cardsQuery.isError || markersQuery.isError;
  const markerIds = useMemo(() => selectionScope ? markers.map(({ id }) => id) : undefined, [markers, selectionScope]);
  const selection = {
    markerIds,
    selectionError,
    canSelectNow: () => canSelectNow() && cardsQuery.cardsStillCurrent() && markersQuery.markersStillCurrent(),
  };
  const isInitialLoading = (cardsQuery.isLoading || referencesQuery.isLoading) && cards.length === 0;
  const isRefreshing = cardsQuery.isRefreshing;
  const labelRankCounts = cardsQuery.labelRankCounts;
  // Vrai total du corpus (COUNT serveur, avant pagination) — l'en-tête « N fiches » l'affiche à
  // la place du nombre de cartes chargées, pour rester cohérent avec la carte (§125).
  const totalCount = cardsQuery.totalCount;

  // §174 — quand un scheme de classement gradué est actif, résoudre ses valeurs contre les
  // références chargées ; « gradué » = au moins 2 valeurs (sinon un seul niveau ne vaut pas
  // un regroupement — cf. buildGradeSections, flat en dessous de ce seuil côté vue liste).
  const rankedLabelSchemeCode = useExplorerStore((state) => state.common.rankedLabelSchemeCode);
  const gradeSection = useMemo(() => {
    if (!rankedLabelSchemeCode) return null;
    const values = referencesQuery.data?.rankedLabelSchemeValues?.[rankedLabelSchemeCode] ?? [];
    return values.length >= 2 ? { schemeCode: rankedLabelSchemeCode, values } : null;
  }, [rankedLabelSchemeCode, referencesQuery.data]);

  const setVisibleObjectIds = useExplorerStore((state) => state.setVisibleObjectIds);
  const selectedCardId = useExplorerStore((state) => state.selectedCardId);
  const selectCard = useExplorerStore((state) => state.selectCard);
  const clearSelectedCard = useExplorerStore((state) => state.clearSelectedCard);
  const openDrawer = useUiStore((state) => state.openDrawer);

  // A card selected from the map may not be in the lazily-loaded list yet — fall back to markers.
  const selectedCard = selectedCardId
    ? cards.find((card) => card.id === selectedCardId) ?? markers.find((m) => m.id === selectedCardId) ?? null
    : null;
  const mobileSheetOpen = isCompactExplorer && Boolean(selectedCard);

  const selectCompactMarker = useCallback((cardId: string, restoreMarkerFocus: () => boolean) => {
    compactReturnFocusRef.current = () => {
      if (restoreMarkerFocus()) return true;
      const mapTab = mapTabRef.current;
      if (!mapTab?.isConnected) return false;
      mapTab.focus({ preventScroll: true });
      return document.activeElement === mapTab;
    };
    selectCard(cardId);
  }, [selectCard]);

  // "Visible" = the full matching geolocated set (markers, the map's set), so selection
  // tools ("select all", lasso) cover everything shown — not just the loaded list pages.
  useEffect(() => {
    setVisibleObjectIds(markers.map((m) => m.id));
  }, [markers, setVisibleObjectIds]);

  // D25 — la sélection SURVIT à la navigation (aller dans l'éditeur puis revenir
  // ne vide plus le panier) : l'ancien clear-au-démontage est retiré. « Vider »
  // de la SelectionBar reste le moyen explicite de la remettre à zéro.

  // Audit S10 : une requête en échec ne remplace PLUS tout l'Explorateur. On
  // affiche un bandeau inline et on conserve la dernière donnée valide (les cards
  // viennent d'un cache local, cf. useExplorerCardsQuery) ; « Réessayer » ne
  // relance que la requête fautive.
  const errorBanner = buildExplorerErrorBanner(cardsQuery.isError || markersQuery.isError, referencesQuery.isError);
  const retryFailedQueries = () => {
    if (cardsQuery.isError) void cardsQuery.refetch();
    if (markersQuery.isError) void markersQuery.refetch();
    if (referencesQuery.isError) void referencesQuery.refetch();
  };

  // Total de la requête courante seulement : jamais un ancien total, ni la page, ni la carte.
  // La zone dessinée est affinée localement : exact seulement quand tout est chargé.
  const countIsCurrent = ready !== null && Boolean(cardsQuery.readyScope);
  const resultsCount = !countIsCurrent ? null
    : !cardsQuery.hasLocalPolygon ? totalCount
      : cardsQuery.hasNextPage ? null : cards.length;
  const showCompactResults = () => {
    setActiveMobilePanel('results');
    // Le workspace compact peut avoir défilé : laisser le navigateur montrer l'onglet.
    resultsTabRef.current?.focus();
  };

  const renderMobilePanel = (panel: ExplorerPanelKey) => {
    if (panel === 'filters') return null;
    if (panel === 'results') {
      return (
        <ResultsList
          cards={cards}
          loading={isInitialLoading}
          isRefreshing={isRefreshing}
          variant="column"
          hasMore={cardsQuery.hasNextPage}
          isLoadingMore={cardsQuery.isFetchingNextPage}
          onLoadMore={() => void cardsQuery.fetchNextPage()}
          labelRankCounts={labelRankCounts}
          totalCount={totalCount}
          gradeSection={gradeSection}
          selectionAction={<SelectGeolocated {...selection} inHeader />}
          selectionBar={<SelectionBar docked />}
        />
      );
    }
    return (
      <Suspense fallback={<MapFallback />}>
        <MapPanel objects={markers} selectionScope={selectionScope} {...selection} variant="column" onCompactMarkerSelect={selectCompactMarker} headerActions={<SelectGeolocated {...selection} inHeader />} />
      </Suspense>
    );
  };

  return (
    <section className={cn('explorer-workspace flex h-full min-h-0 w-full min-w-0 flex-col', isCompactExplorer && 'overflow-y-auto')}>
      {errorBanner ? (
        <div className="flex-none px-4 pt-3">
          <EmptyState
            mode="error"
            title={errorBanner.title}
            description={errorBanner.description}
            action={{ label: 'Réessayer', onClick: retryFailedQueries }}
          />
        </div>
      ) : null}
      {/* 3.1-b : le filtre de la page vit dans la page, la barre du haut cherche des fiches. */}
      <div className={isCompactExplorer ? 'flex flex-none pb-2' : 'flex flex-none px-3 pt-2'}>
        <PageSearch isCrm={false} />
      </div>
      <ExplorerActiveFilters compact={isCompactExplorer} returnFocusRef={isCompactExplorer ? filtersTabRef : resetButtonRef} />
      <Sheet
        open={mobileSheetOpen}
        onOpenChange={(open) => {
          if (!open) clearSelectedCard();
        }}
      >
        <SheetContent
          side="bottom"
          showClose={true}
          aria-describedby={undefined}
          className="border-0 bg-transparent p-0 shadow-none"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const restoreFocus = compactReturnFocusRef.current;
            compactReturnFocusRef.current = null;
            restoreFocus?.();
          }}
        >
          {selectedCard ? (
            <div className="panel-card panel-card--nested" style={{ padding: '0.9rem 1rem' }}>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                {selectedCard.image ? (
                  <img
                    src={selectedCard.image}
                    alt={selectedCard.name}
                    style={{
                      width: 64,
                      height: 80,
                      borderRadius: 16,
                      objectFit: 'cover',
                      flex: 'none',
                    }}
                  />
                ) : null}
                <div style={{ display: 'grid', gap: '0.35rem' }}>
                  <div className="eyebrow">Fiche</div>
                  <SheetTitle className="font-bold tracking-normal" style={{ fontSize: 18, lineHeight: 1.2 }}>
                    {selectedCard.name}
                  </SheetTitle>
                  <button
                    type="button"
                    className="primary-button min-h-[44px]"
                    onClick={() => {
                      // The drawer inherits the pin; the closing preview must not take focus back.
                      const restoreFocus = compactReturnFocusRef.current;
                      compactReturnFocusRef.current = null;
                      clearSelectedCard();
                      openDrawer(selectedCard.id, restoreFocus ?? undefined);
                    }}
                  >
                    Ouvrir la fiche
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
      {isCompactExplorer ? (
        <section className="explorer-layout explorer-layout--mobile grid !min-h-[16rem] w-full min-w-0 gap-3">
          <nav className="explorer-mobile-tabs !flex min-w-0 flex-wrap !gap-[4px]" aria-label="Panneaux mobile explorateur">
            {(['filters', 'results', 'map'] as ExplorerPanelKey[]).map((panel) => (
              <button
                key={panel}
                ref={panel === 'filters' ? filtersTabRef : panel === 'map' ? mapTabRef : resultsTabRef}
                type="button"
                className={cn('chip explorer-mobile-tab min-h-[44px] flex-[1_0_auto] whitespace-nowrap !px-[4px]',activeMobilePanel === panel && 'chip--active')}
                aria-pressed={activeMobilePanel === panel}
                onClick={() => {
                  if (panel === 'filters') setFiltersVisited(true);
                  setActiveMobilePanel(panel);
                }}
              >
                {panelLabels[panel]}
              </button>
            ))}
          </nav>
          <div className="explorer-layout__mobile-panel min-h-0 flex-1 overflow-hidden">
            {filtersVisited || activeMobilePanel === 'filters' ? (
              <CompactFiltersView
                active={activeMobilePanel === 'filters'}
                count={resultsCount}
                calculating={!countIsCurrent && !cardsQuery.isError}
                error={cardsQuery.isError}
                onShowResults={showCompactResults}
              >
                <FiltersPanel references={filtersReferences} completionV4={cardsQuery.completionV4} compact />
              </CompactFiltersView>
            ) : null}
            {renderMobilePanel(activeMobilePanel)}
          </div>
        </section>
      ) : (
        /* Le switch de vue vit dans le header h-14 du panneau visible (liste, table
           ou carte) au lieu d'une barre dédiée — une ligne verticale de gagnée. */
        <div
          className={cn(
            'relative grid min-h-0 min-w-0 flex-1 gap-0 overflow-hidden',
            GRID_BY_MODE[viewMode],
          )}
        >
          <FiltersPanel references={filtersReferences} completionV4={cardsQuery.completionV4} resetButtonRef={resetButtonRef} />
          {viewMode === 'split' || viewMode === 'liste' ? (
            <ResultsList
              cards={cards}
              loading={isInitialLoading}
              isRefreshing={isRefreshing}
              variant="column"
              hasMore={cardsQuery.hasNextPage}
              isLoadingMore={cardsQuery.isFetchingNextPage}
              onLoadMore={() => void cardsQuery.fetchNextPage()}
              labelRankCounts={labelRankCounts}
              totalCount={totalCount}
              gradeSection={gradeSection}
              headerActions={<ExplorerViewSwitch />}
              // Liste ET partagé : la barre est ancrée sous les résultats, près de la case
              // cochée, et aucun aperçu de lieu sur la carte ne peut la recouvrir.
              selectionAction={<SelectGeolocated {...selection} inHeader />}
              selectionBar={<SelectionBar docked />}
            />
          ) : null}
          {viewMode === 'table' ? (
            <ResultsTableView
              cards={cards}
              cardsReady={cardsQuery.csvReady === true}
              canExportNow={cardsQuery.canExportNow}
              cardsError={cardsQuery.isError}
              hasLocalPolygon={cardsQuery.hasLocalPolygon}
              loading={isInitialLoading}
              isRefreshing={isRefreshing}
              hasMore={cardsQuery.hasNextPage}
              isLoadingMore={cardsQuery.isFetchingNextPage}
              onLoadMore={() => void cardsQuery.fetchNextPage()}
              labelRankCounts={labelRankCounts}
              totalCount={totalCount}
              gradeSection={gradeSection}
              headerActions={<><SelectGeolocated {...selection} inHeader /><ExplorerViewSwitch /></>}
            />
          ) : null}
          {viewMode === 'split' || viewMode === 'carte' ? (
            <Suspense fallback={<MapFallback headerActions={viewMode === 'carte' ? <ExplorerViewSwitch /> : undefined} />}>
              <MapPanel
                objects={markers}
                selectionScope={selectionScope}
                {...selection}
                variant="column"
                showSelectionBar={viewMode === 'carte'}
                onCollapse={viewMode === 'split' ? () => setViewMode('liste') : undefined}
                headerActions={viewMode === 'carte' ? <><SelectGeolocated {...selection} inHeader /><ExplorerViewSwitch /></> : undefined}
              />
            </Suspense>
          ) : null}
          {/* Carte seule : barre dans MapPanel. Liste et partagé : barre ancrée dans ResultsList. */}
          {viewMode === 'table' ? <SelectionBar /> : null}
        </div>
      )}
    </section>
  );
}

export { ExplorerPage };
