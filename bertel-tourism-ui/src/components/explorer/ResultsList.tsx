import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useUiStore } from '../../store/ui-store';
import { useExplorerStore } from '../../store/explorer-store';
import { usePrefetchObjectDetail, useExplorerSelectionCardsQuery } from '../../hooks/useExplorerQueries';
import { useTypeFacts } from '../../hooks/useTypeFacts';
import { useResultMapPreview } from '../../hooks/useResultMapPreview';
import type { ObjectCard } from '../../types/domain';
import { flyStarToSelection } from '../../utils/fly-to-selection';
import { buildResultSections, buildGradeSections } from '../../utils/explorer-result-sections';
import { EmptyState } from '../common/EmptyState';
import { useExplorerEmptyState } from './explorer-empty-state';
import { ResultCardView, ResultColumnsHeader } from './ResultCardView';
import { resolveSelectionHydrationIds } from './selection-hydration';
import { cn } from '@/lib/utils';

interface ResultsListProps {
  cards: ObjectCard[];
  loading: boolean;
  isRefreshing?: boolean;
  headerActions?: ReactNode;
  selectionAction?: ReactNode;
  selectionBar?: ReactNode;
  /**
   * Bandeau rendu SOUS l'en-tête, au-dessus de la liste (spec 2026-08-26 : les
   * concordances directes). C'est un slot et non une insertion dans ExplorerPage
   * parce que la colonne de résultats est une CELLULE DE GRILLE : un frère y
   * ajouterait une cellule et casserait la mise en page.
   */
  variant?: 'panel' | 'column';
  /** Lazy pagination (§125): load the next server page when the user nears the bottom. */
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  labelRankCounts?: { labelled: number; equivalent: number };
  /**
   * Vrai total du corpus (COUNT serveur, avant pagination) affiché comme « N fiches ». Découplé
   * de `cards` (chargées paresseusement au scroll) : le header doit annoncer le total réel, pas
   * le nombre de lignes chargées. Absent (undefined) ⇒ repli sur le nombre de cartes chargées.
   */
  totalCount?: number;
  /**
   * §174 — quand un scheme de classement gradué est actif (≥2 valeurs résolues côté
   * ExplorerPage), les sections deviennent des niveaux de classement (buildGradeSections)
   * au lieu des sections §173 labellisés/équivalents. Mutuellement exclusif avec le
   * regroupement §173 : quand présent, il remplace entièrement `labelRankCounts`.
   */
  gradeSection?: { schemeCode: string; values: { code: string; name: string }[] } | null;
}

function toResultCardDomId(cardId: string): string {
  return `result-card-${String(cardId).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/** D25 : offset de scroll conservé par onglet (sessionStorage) — « ne plus perdre sa place ». */
const SCROLL_STORAGE_KEY = 'bertel-explorer-scroll';

function ResultsListSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-3" aria-hidden="true">
      {Array.from({ length: 5 }).map((_, index) => (
        <div
          key={`results-skeleton-${index}`}
          className="grid shrink-0 grid-cols-[56px_minmax(0,1fr)_44px] gap-2 rounded-shellMd border border-line bg-surface p-2"
        >
          <div className="h-14 w-14 rounded-[10px] bg-surface2 drawer-skeleton" />
          <div className="flex min-w-0 flex-col gap-2 py-0.5">
            <div className="h-4 w-[70%] rounded bg-surface2 drawer-skeleton" />
            <div className="h-3 w-[55%] rounded bg-surface2 drawer-skeleton" />
            <div className="mt-auto flex gap-1">
              <div className="h-5 w-20 rounded-[5px] bg-surface2 drawer-skeleton" />
              <div className="h-5 w-14 rounded-[5px] bg-surface2 drawer-skeleton" />
            </div>
          </div>
          <div className="grid h-11 place-items-center">
            <div className="h-[18px] w-[18px] rounded bg-surface2 drawer-skeleton" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ResultsList({
  cards,
  loading,
  isRefreshing = false,
  headerActions,
  selectionAction,
  selectionBar,
  variant = 'column',
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  labelRankCounts,
  totalCount,
  gradeSection,
}: ResultsListProps) {
  const [hasMounted, setHasMounted] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const selectedObjectIds = useExplorerStore((state) => state.selectedObjectIds);
  const firstCheckRef = useRef<HTMLInputElement | null>(null);
  // La première sélection fait apparaître la barre. Si elle empiète sur la case
  // cochée, défiler juste assez pour la garder visible, sans déplacer la page.
  useLayoutEffect(() => {
    const box = firstCheckRef.current;
    firstCheckRef.current = null;
    const list = scrollRef.current;
    if (!box || !list?.contains(box)) return;
    const overlap = box.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
    if (overlap > 0) list.scrollTop += Math.ceil(overlap) + 8;
  }, [selectedObjectIds]);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const openDrawer = useUiStore((state) => state.openDrawer);
  const toggleTag = useExplorerStore((state) => state.toggleTag);
  const toggleSelectedObject = useExplorerStore((state) => state.toggleSelectedObject);
  const selectedCardId = useExplorerStore((state) => state.selectedCardId);
  // Corpus filtré courant (les marqueurs, posés par ExplorerPage) : borne ce qu'on
  // s'autorise à réclamer, cf. selection-hydration.ts.
  const visibleObjectIds = useExplorerStore((state) => state.visibleObjectIds);
  const hoveredCardId = useExplorerStore((state) => state.hoveredCardId);
  const setHoveredCard = useExplorerStore((state) => state.setHoveredCard);
  const resetAllFilters = useExplorerStore((state) => state.resetAll);
  // §201 — une nature d'hébergement neuve est visible SANS porteur : dire
  // « Aucun résultat » ferait croire à une panne.
  const emptyState = useExplorerEmptyState();
  const visibleCards = hasMounted ? cards : [];
  const showLoading = loading || !hasMounted;
  // « N fiches » = total réel du corpus quand il est connu (page 0), sinon le nombre de cartes
  // chargées. `?? ` (et non `||`) pour qu'un corpus légitimement vide affiche « 0 fiches ».
  const resultCount = totalCount ?? visibleCards.length;

  // §labelsect Task 10 : sections « labellisés / actions compatibles » quand le filtre
  // label rank est actif ET les deux groupes sont non-vides (cf. buildResultSections).
  // Une section forte et un float de sélection sont contradictoires — le float est
  // suspendu tant que la vue est groupée (voir orderedCards ci-dessous, non consommé ici).
  // §174 — quand un scheme classé est actif (gradeSection, résolu par ExplorerPage),
  // les sections deviennent des niveaux de classement à la place des sections §173 ;
  // les deux modes sont mutuellement exclusifs (jamais combinés).
  const sections = useMemo(
    () =>
      gradeSection
        ? buildGradeSections(visibleCards, gradeSection.schemeCode, gradeSection.values)
        : buildResultSections(visibleCards, labelRankCounts),
    [gradeSection, visibleCards, labelRankCounts],
  );

  // §125 bis — la carte n'est PAS paginée : une sélection faite dessus (lasso, « tout
  // sélectionner », clic sur un marqueur) désigne régulièrement des fiches absentes de
  // la fenêtre chargée. Le flottement seul ne pouvait pas les remonter — il ne réordonne
  // que ce qui est déjà là — et elles n'arrivaient qu'au prix d'un scroll jusqu'au bout.
  // On les réclame. Suspendu quand la vue est groupée, comme le flottement lui-même.
  const hydrationIds = useMemo(
    () =>
      resolveSelectionHydrationIds({
        selectedObjectIds,
        selectedCardId,
        loadedCardIds: visibleCards.map((card) => card.id),
        corpusObjectIds: visibleObjectIds,
        enabled: !sections.grouped,
      }),
    [selectedCardId, selectedObjectIds, sections.grouped, visibleCards, visibleObjectIds],
  );
  const hydratedSelectionCards = useExplorerSelectionCardsQuery(hydrationIds).data;

  // Une fiche cochée GARDE SA PLACE (revue 2026-12-24) : la faire remonter déplaçait la
  // liste sous le pointeur, et un second clic au même endroit cochait la mauvaise fiche.
  // Seules les fiches sélectionnées depuis la carte et absentes des pages chargées
  // (§125 bis) sont rendues en tête : elles n'ont pas de place d'origine. Elles suivent
  // l'ordre de la sélection, précédées de la fiche cliquée sur un marqueur.
  const orderedCards = useMemo(() => {
    if (selectedObjectIds.length === 0 && !selectedCardId) {
      return visibleCards;
    }
    // `keepPreviousData` peut encore servir la réponse de la réclamation PRÉCÉDENTE le
    // temps d'un aller-retour (changement de filtre, ajout à la sélection). On n'accepte
    // donc que les fiches effectivement demandées CETTE fois : sinon une fiche sortie du
    // corpus filtré clignoterait en tête avant d'être écartée.
    const wanted = new Set(hydrationIds);
    const loadedIds = new Set(visibleCards.map((card) => card.id));
    const offPage = new Map<string, ObjectCard>();
    for (const card of hydratedSelectionCards) {
      if (wanted.has(card.id) && !loadedIds.has(card.id)) offPage.set(card.id, card);
    }
    if (offPage.size === 0) {
      return visibleCards;
    }

    const floatIds = selectedCardId ? [selectedCardId, ...selectedObjectIds] : selectedObjectIds;
    const floated: ObjectCard[] = [];
    const floatedIds = new Set<string>();
    for (const id of floatIds) {
      const card = offPage.get(id);
      if (!card || floatedIds.has(id)) {
        continue;
      }
      floatedIds.add(id);
      floated.push(card);
    }
    return [...floated, ...visibleCards];
  }, [hydrationIds, hydratedSelectionCards, selectedCardId, selectedObjectIds, visibleCards]);

  // §174 — état de repli des sections, local à la vue (pas store/URL) : purement une
  // préférence d'affichage temporaire. Les sections §173 partagent le même rendu
  // d'en-tête et deviennent donc repliables elles aussi (cohérent, pas de régression).
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const toggleCollapsed = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });

  useEffect(() => {
    setHasMounted(true);
  }, []);

  // Le défilement vers la fiche cliquée sur la carte doit attendre qu'elle soit RENDUE :
  // quand elle vient d'être réclamée (§125 bis), l'élément n'existe pas encore au premier
  // passage — d'où la dépendance à `orderedCards`. Le ref retient la dernière fiche
  // atteinte pour ne pas reprendre la main sur le scroll à chaque re-rendu.
  const scrolledToCardRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedCardId) {
      scrolledToCardRef.current = null;
      return;
    }
    if (scrolledToCardRef.current === selectedCardId) return;
    const el = document.getElementById(toResultCardDomId(selectedCardId));
    if (!el) return;
    scrolledToCardRef.current = selectedCardId;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [orderedCards, selectedCardId]);

  // D25 — restauration du scroll : une seule fois, quand la liste a du contenu
  // (revenir de l'éditeur ou d'un autre module ne perd plus la position).
  const scrollRestoredRef = useRef(false);
  useEffect(() => {
    if (scrollRestoredRef.current || showLoading || visibleCards.length === 0) return;
    scrollRestoredRef.current = true;
    const saved = Number(sessionStorage.getItem(SCROLL_STORAGE_KEY) ?? '');
    if (Number.isFinite(saved) && saved > 0 && scrollRef.current) {
      scrollRef.current.scrollTop = saved;
    }
  }, [showLoading, visibleCards.length]);

  // D25 — sauvegarde au fil du scroll (throttle par frame, listener passif).
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return undefined;
    let ticking = false;
    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        sessionStorage.setItem(SCROLL_STORAGE_KEY, String(node.scrollTop));
        ticking = false;
      });
    };
    node.addEventListener('scroll', handleScroll, { passive: true });
    return () => node.removeEventListener('scroll', handleScroll);
  }, []);

  // §125 — infinite scroll: fetch the next server page when the bottom sentinel nears the
  // viewport (rootMargin prefetches before the user hits the end). Re-armed whenever the
  // page state changes so a freshly-loaded page that leaves the sentinel in view keeps loading.
  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || !hasMore || !onLoadMore) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && hasMore && !isLoadingMore) {
          onLoadMore();
        }
      },
      { root, rootMargin: '400px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, onLoadMore, cards.length]);

  const prefetchObjectDetail = usePrefetchObjectDetail();
  const facts = useTypeFacts(orderedCards);
  const mapPreview = useResultMapPreview(scrollRef, orderedCards);
  // Annulation du delai d'intention en cours. Un seul suffit : le pointeur n'est
  // que sur une carte a la fois, et `onHoverChange(false)` part avant le
  // `onHoverChange(true)` de la carte suivante.
  const cancelPrefetchRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelPrefetchRef.current?.(), []);

  const renderCard = (card: ObjectCard, eagerImage: boolean) => {
    const isSelected = selectedObjectIds.includes(card.id) || selectedCardId === card.id;
    const inSelection = selectedObjectIds.includes(card.id);
    return (
      <ResultCardView
        key={card.id}
        card={card}
        domId={toResultCardDomId(card.id)}
        imageLoading={eagerImage ? 'eager' : 'lazy'}
        fact={facts[card.id]}
        isSelected={isSelected}
        isHovered={hoveredCardId === card.id}
        inSelection={inSelection}
        onOpen={() => {
          mapPreview.showSelectionPreview(card);
          openDrawer(card.id);
        }}
        onHoverChange={(hovered) => {
          if (hovered || useExplorerStore.getState().hoveredCardId === card.id) {
            setHoveredCard(hovered ? card.id : null);
          }
          mapPreview.onHoverChange(card, hovered);
          cancelPrefetchRef.current?.();
          cancelPrefetchRef.current = hovered ? prefetchObjectDetail(card.id) : null;
        }}
        onFocusChange={(focused) => mapPreview.onFocusChange(card, focused)}
        onToggleTag={toggleTag}
        onToggleSelect={(event) => {
          if (event.currentTarget.checked) {
            if (selectionBar && selectedObjectIds.length === 0) firstCheckRef.current = event.currentTarget;
            flyStarToSelection(event.currentTarget);
            mapPreview.showSelectionPreview(card);
          }
          toggleSelectedObject(card.id);
        }}
      />
    );
  };

  if (variant === 'panel') {
    return (
      <section className="results-panel">
        <div className="panel-heading">
          <div className="results-panel__title-row">
            <h2 className="eyebrow m-0">Résultats</h2>
            <span className="results-count">{resultCount} {resultCount > 1 ? 'fiches' : 'fiche'}</span>
            {isRefreshing ? <span className="results-refreshing">Mise à jour…</span> : null}
          </div>
          {headerActions ? <div className="results-panel__meta">{headerActions}</div> : null}
        </div>
        {showLoading ? <ResultsListSkeleton /> : null}
        <p className="p-4 text-sm text-ink-3">Vue liste classique non utilisee.</p>
      </section>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-col border-r border-line bg-surface">
      <div className="flex min-h-14 flex-none items-center justify-between gap-2 border-b border-line bg-surface px-4 py-1.5">
        {/* La commande « Sélectionner les N fiches localisées » passe à la ligne dans la
            colonne étroite du mode partagé plutôt que de tronquer le titre ou le total. */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-display text-[13px] font-bold tracking-tight text-ink">
          <h2 className="m-0 truncate">Résultats</h2>
          <span className="truncate font-sans text-xs font-medium text-ink-3">{resultCount} {resultCount > 1 ? 'fiches' : 'fiche'}</span>
          {selectionAction}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {headerActions}
        </div>
      </div>

      {showLoading ? <ResultsListSkeleton /> : null}

      {!showLoading && !isRefreshing && visibleCards.length === 0 ? (
        /* D29 : l'EmptyState « filtered » existant (icône + CTA) remplace le bloc nu —
           « Effacer les filtres » remet l'Explorer à zéro en un clic. */
        <div className="p-3">
          <EmptyState
            mode="filtered"
            title={emptyState.title}
            description={emptyState.description}
            action={{ label: 'Effacer les filtres', onClick: () => resetAllFilters() }}
          />
        </div>
      ) : null}

      <div ref={scrollRef} onMouseMove={mapPreview.trackPointer} onMouseLeave={mapPreview.leaveList} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        {!showLoading && visibleCards.length > 0 ? <ResultColumnsHeader sticky={!sections.grouped} /> : null}
        {sections.grouped
          ? sections.groups.map((grp, groupIndex) => (
              <div key={grp.group} className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => toggleCollapsed(grp.group)}
                  aria-expanded={!collapsed.has(grp.group)}
                  className="sticky top-0 z-[1] -mx-3 flex items-center justify-between gap-2 border-b border-line bg-surface2/95 px-3 py-1.5 backdrop-blur"
                >
                  <span className="flex items-center gap-1.5">
                    <ChevronDown className={cn('h-4 w-4 transition', collapsed.has(grp.group) && '-rotate-90')} />
                    <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-ink-3">{grp.label}</span>
                  </span>
                  <span className="rounded-[6px] bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-4">{grp.count}</span>
                </button>
                {!collapsed.has(grp.group) && grp.cards.map((card, index) => renderCard(card, groupIndex === 0 && index < 4))}
              </div>
            ))
          : orderedCards.map((card, index) => renderCard(card, index < 4))}
        {hasMore ? (
          <div ref={sentinelRef} className="flex h-10 flex-none items-center justify-center" aria-hidden="true">
            {isLoadingMore ? <span className="text-xs text-ink-3">Chargement…</span> : null}
          </div>
        ) : null}
        {/* D8 : la sentinelle IntersectionObserver est souris/molette-only — repli clavier
            (et lecteur d'écran) : un bouton sr-only qui devient visible au focus. */}
        {hasMore && !isLoadingMore && onLoadMore ? (
          <button
            type="button"
            className="ghost-button sr-only text-xs focus:not-sr-only focus:static"
            onClick={() => onLoadMore()}
          >
            Charger plus de résultats
          </button>
        ) : null}
      </div>
      {selectionBar}
    </div>
  );
}
