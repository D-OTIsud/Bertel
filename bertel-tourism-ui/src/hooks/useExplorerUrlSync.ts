'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { buildSearchParams, parseSearchParams } from '@/lib/explorer-search-params';
import { DRAWER_URL_PARAM } from '@/hooks/useExplorerContextSync';
import { useExplorerStore } from '@/store/explorer-store';
import { DEFAULT_EXPLORER_FILTERS } from '@/utils/facets';

/** Sérialisation de l'état par défaut — NON vide (les sous-types HOT par défaut y
 *  figurent). C'est la référence « rien de choisi » à laquelle comparer le store
 *  avant de restaurer une recherche (cf. garde du passage URL->Store ci-dessous). */
const DEFAULT_FILTER_PARAMS = buildSearchParams(DEFAULT_EXPLORER_FILTERS).toString();

/** Vue « filtres seulement » de l'URL : les clés de contexte (D25 `fiche`) sont
 *  hors du périmètre de cette synchro — sans ce strip, ouvrir/fermer le drawer
 *  re-déclencherait replaceFiltersFromUrl (qui remet à zéro polygon/bbox). */
function filtersView(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(DRAWER_URL_PARAM);
  return params.toString();
}

function replaceFilterUrl(serializedFilters: string) {
  const params = new URLSearchParams(serializedFilters);
  const fiche = new URLSearchParams(window.location.search).get(DRAWER_URL_PARAM);
  if (fiche) params.set(DRAWER_URL_PARAM, fiche);
  const query = params.toString();
  // Écrit immédiatement et laisse Next synchroniser useSearchParams, sans
  // navigation asynchrone qui pourrait restaurer une fiche déjà fermée.
  window.history.replaceState(null, '', query ? `/explorer?${query}` : '/explorer');
}

export function useExplorerUrlSync() {
  const searchParams = useSearchParams();
  const searchParamsString = searchParams?.toString() ?? '';
  const replaceFiltersFromUrl = useExplorerStore((state) => state.replaceFiltersFromUrl);
  const lastUrlRef = useRef<string | null>(null);
  const pendingRestorationRef = useRef(false);
  const returnedBeforeRender = useRef(false);

  // 1. URL -> Store : On lit l'URL au chargement ou lors d'un "Précédent / Suivant"
  useEffect(() => {
    const filterParams = filtersView(searchParamsString);
    // After a coalesced round trip, a late render can still describe the page
    // we just left. Do not let it replace a newer search or reset map bounds.
    if (returnedBeforeRender.current && filterParams !== filtersView(window.location.search)) return;
    returnedBeforeRender.current = false;
    // useSearchParams peut encore refléter l'ancienne URL pendant la
    // restauration. Ne pas réappliquer cet état intermédiaire au store.
    if (pendingRestorationRef.current && !filterParams) return;
    pendingRestorationRef.current = false;
    if (lastUrlRef.current === filterParams) return;

    // Retour sur l'Explorer par la navigation (lien `/explorer` NU) alors que la
    // recherche de l'utilisateur est toujours dans le store : le store est un
    // singleton de module, il survit à la navigation client (aller éditer une
    // fiche, passer par le Dashboard…) — seule l'URL est repartie de zéro. Sans
    // cette garde, le premier passage URL->Store écrasait les filtres avec un
    // état vide. On ré-écrit donc l'URL DEPUIS le store (URL et store restent la
    // même vérité : rechargement / partage du lien continuent de fonctionner).
    // `lastUrlRef.current === null` == premier passage de CE montage : une remise
    // à zéro explicite (resetAll) ou un Back vers une URL nue passent après, et
    // réinitialisent normalement.
    if (lastUrlRef.current === null && !filterParams) {
      const restored = buildSearchParams(useExplorerStore.getState()).toString();
      if (restored && restored !== DEFAULT_FILTER_PARAMS) {
        lastUrlRef.current = restored;
        pendingRestorationRef.current = true;
        replaceFilterUrl(restored);
        return;
      }
    }

    const parsed = parseSearchParams(new URLSearchParams(filterParams));
    lastUrlRef.current = filterParams;
    replaceFiltersFromUrl(parsed);
  }, [searchParamsString, replaceFiltersFromUrl]);

  // 2. Store -> URL : On s'abonne au store Zustand DIRECTEMENT (évite les boucles React)
  // Debounce 300ms pour regrouper les frappes du champ recherche.
  useEffect(() => {
    const pathname = window.location.pathname;
    let debounceTimer: ReturnType<typeof setTimeout>;

    // Match the filter keys consumed by parseSearchParams (including legacy
    // names). Sort by key only. Keep duplicate order and explicit defaults.
    const filterKeys = new Set([
      'accessibilityAmenities', 'accessibilityTypes', 'accommodationPositionings', 'accommodationUnitTypes',
      'amenityFamilies', 'buckets', 'cities', 'city',
      'environment', 'evtFrom', 'evtTo', 'hotCapacity',
      'hotClassifications', 'hotSubtypes', 'hotTaxonomy', 'includeEquivalentPredecessors',
      'itiDifficultyMax', 'itiDifficultyMin', 'itiDistanceMaxKm', 'itiDistanceMinKm',
      'itiDurationMaxH', 'itiDurationMinH', 'itiIsLoop', 'itiPractices',
      'lieuDit', 'manque', 'openAt', 'openNow',
      'pets', 'pmr', 'providerOnly', 'rankedLabel',
      'rankedLabelExact', 'rankedLabelValues', 'remplissage', 'remplissageMode',
      'resCapacity', 'resCuisines', 'search', 'srvSubtypes',
      'status', 'sustainabilityActions', 'sustainabilityCategories', 'sustainable',
      'taxonomy', 'visSubtypes',
    ]);
    const filterIdentity = (search: string) => {
      const current = new URLSearchParams(search);
      const recognized = new URLSearchParams();
      current.forEach((value, key) => {
        if (filterKeys.has(key)) recognized.append(key, value);
      });
      recognized.sort();
      return recognized.toString();
    };
    const isCurrent = (applied: string) =>
      window.location.pathname === pathname &&
      filterIdentity(window.location.search) === filterIdentity(applied);

    // Invalidate a pending callback even on a quick Back then Forward.
    // A hover alone must not re-arm an interrupted edit before Next catches up.
    let interruptedOrigin: string | null = null;
    let restoringSearch = false;
    const onTraversal = () => {
      const applied = lastUrlRef.current;
      if (applied === null) return;
      if (!isCurrent(applied)) {
        clearTimeout(debounceTimer);
        interruptedOrigin = window.location.pathname === pathname ? applied : null;
        return;
      }
      // Next can coalesce Back and Forward into the same searchParams value.
      // Restore only the term. A complete filter reset would also clear map bounds.
      if (interruptedOrigin !== applied) return;
      returnedBeforeRender.current = true;
      const store = useExplorerStore.getState();
      const entry = parseSearchParams(new URLSearchParams(window.location.search));
      const search = entry.common?.search ?? DEFAULT_EXPLORER_FILTERS.common.search;
      if (store.common.search === search) return;
      restoringSearch = true;
      try {
        store.setSearch(search);
      } finally {
        restoringSearch = false;
      }
    };
    window.addEventListener('popstate', onTraversal);

    const unsubscribe = useExplorerStore.subscribe((state, previous) => {
      clearTimeout(debounceTimer);
      if (restoringSearch) return;
      const str = buildSearchParams(state).toString();
      const applied = lastUrlRef.current ?? '';
      if (!isCurrent(applied)) return;
      if (interruptedOrigin === applied && str === buildSearchParams(previous).toString()) return;
      interruptedOrigin = null;
      if (applied === str) return;

      debounceTimer = setTimeout(() => {
        if (lastUrlRef.current !== applied || !isCurrent(applied)) return;
        lastUrlRef.current = str;
        replaceFilterUrl(str);
      }, 300);
    });

    return () => {
      unsubscribe();
      window.removeEventListener('popstate', onTraversal);
      clearTimeout(debounceTimer);
    };
  }, []);
}
