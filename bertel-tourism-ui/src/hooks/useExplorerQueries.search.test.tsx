/**
 * Garde d'incident (2026-08-07) — la frappe dans la recherche de l'Exploreur ne doit PAS
 * atteindre le serveur lettre par lettre.
 *
 * Ce qui s'est passé : `common.search` fait partie de la queryKey de `explorer-cards` ET de
 * `explorer-markers`, et chacune de ces requêtes émet UNE RPC PAR BUCKET (7 buckets quand
 * aucun n'est sélectionné). Sans temporisation, taper « initiation » lançait ~140 requêtes
 * en deux secondes, aucune annulée. Les préfixes intermédiaires (« in », « ini », « init »…)
 * ne trouvent rien en plein texte et arment donc le repli flou (§197/§199), le chemin cher.
 * L'instance a été affamée en CPU ~40 s et TOUTES les RPC — y compris `get_object_resource`,
 * sans rapport avec la recherche — sont tombées en `statement timeout` (8 s), soit 500 côté
 * PostgREST.
 *
 * La garde est NON VACANTE : retirer `useDebouncedValue` de `useExplorerQueryFilters` fait
 * tomber le premier test, retirer le passage du `signal` fait tomber le second.
 */
import { renderHook, act, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useExplorerCardsQuery, useExplorerMarkersQuery } from './useExplorerQueries';
import { useExplorerStore } from '../store/explorer-store';
import { useSessionStore } from '../store/session-store';
import type { ObjectCard } from '../types/domain';
import * as rpc from '../services/rpc';

jest.mock('../services/rpc', () => ({
  ...jest.requireActual('../services/rpc'),
  fetchExplorerCardsPage: jest.fn(),
  listObjectMarkers: jest.fn(),
}));

const fetchExplorerCardsPage = rpc.fetchExplorerCardsPage as jest.MockedFunction<
  typeof rpc.fetchExplorerCardsPage
>;
const listObjectMarkers = rpc.listObjectMarkers as jest.MockedFunction<typeof rpc.listObjectMarkers>;
const initialExplorer = useExplorerStore.getState();
const { role, canEditObjects } = useSessionStore.getState();

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

/** Frappe « initiation » caractère par caractère, comme un utilisateur réel. */
function typeSearch(term: string) {
  for (let i = 1; i <= term.length; i += 1) {
    act(() => {
      useExplorerStore.getState().setSearch(term.slice(0, i));
    });
  }
}

function cards(...ids: string[]): ObjectCard[] {
  return ids.map(id => ({ id, name: id, type: 'HOT' }));
}

function page(...ids: string[]): rpc.ExplorerCardsPage {
  return { cards: cards(...ids), cursors: {}, labelRankCounts: { labelled: 0, equivalent: 0 }, totalCount: ids.length };
}

function deferNextSearch() {
  let resolveCards!: (page: rpc.ExplorerCardsPage) => void;
  let resolveMarkers!: (markers: ObjectCard[]) => void;
  fetchExplorerCardsPage.mockImplementationOnce(() => new Promise(resolve => { resolveCards = resolve; }));
  listObjectMarkers.mockImplementationOnce(() => new Promise(resolve => { resolveMarkers = resolve; }));
  return {
    cards: (...ids: string[]) => act(() => resolveCards(page(...ids))),
    markers: (...ids: string[]) => act(() => resolveMarkers(cards(...ids))),
  };
}

async function openSearchA() {
  act(() => {
    useExplorerStore.getState().setSearch('A');
    useSessionStore.setState({ role: 'super_admin', canEditObjects: true });
  });
  fetchExplorerCardsPage.mockResolvedValueOnce(page('a1', 'a2'));
  listObjectMarkers.mockResolvedValueOnce(cards('a1', 'a2'));
  const { result } = renderHook(() => ({ cards: useExplorerCardsQuery(), markers: useExplorerMarkersQuery() }),
    { wrapper: makeWrapper() });
  await waitFor(() => {
    expect(result.current.cards.readyScope).toBeTruthy();
    expect(result.current.markers.readyScope).toBe(result.current.cards.readyScope);
  });
  expect(result.current.cards.data.map(card => card.id)).toEqual(['a1', 'a2']);
  expect(result.current.markers.data?.map(card => card.id)).toEqual(['a1', 'a2']);
  return result;
}

describe('recherche Exploreur — temporisation et annulation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    act(() => {
      useExplorerStore.getState().setSearch('');
    });
    fetchExplorerCardsPage.mockResolvedValue({
      cards: [],
      cursors: {},
      labelRankCounts: { labelled: 0, equivalent: 0 },
      totalCount: 0,
    });
    listObjectMarkers.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    useExplorerStore.setState(initialExplorer);
    useSessionStore.setState({ role, canEditObjects });
    jest.useRealTimers();
  });

  it('attend les fiches B quand les marqueurs B arrivent avant elles', async () => {
    const result = await openSearchA();
    const initial = result.current.cards.readyScope;
    const b = deferNextSearch();
    typeSearch('B');
    act(() => jest.advanceTimersByTime(249));
    expect(fetchExplorerCardsPage).toHaveBeenCalledTimes(1);
    expect(listObjectMarkers).toHaveBeenCalledTimes(1);
    expect(result.current.cards.readyScope).toBeNull();
    expect(result.current.markers.readyScope).toBeNull();
    act(() => jest.advanceTimersByTime(1));
    expect(fetchExplorerCardsPage).toHaveBeenCalledTimes(2);
    expect(listObjectMarkers).toHaveBeenCalledTimes(2);
    b.markers('b1', 'b2');
    await waitFor(() => expect(result.current.markers.readyScope).toBeTruthy());
    expect(result.current.markers.readyScope).not.toBe(initial);
    expect(result.current.markers.data?.map(card => card.id)).toEqual(['b1', 'b2']);
    expect(result.current.cards.isPlaceholderData).toBe(true);
    expect(result.current.cards.data.map(card => card.id)).toEqual(['a1', 'a2']);
    expect(result.current.cards.readyScope).toBeNull();
    b.cards('b1', 'b2', 'b3');
    await waitFor(() => expect(result.current.cards.readyScope).toBe(result.current.markers.readyScope));
    expect(result.current.cards.data.map(card => card.id)).toEqual(['b1', 'b2', 'b3']);
    expect(result.current.markers.data?.map(card => card.id)).toEqual(['b1', 'b2']);
  });

  it('annule B au passage à C et ignore les deux réponses tardives de B', async () => {
    const result = await openSearchA();
    const initial = result.current.cards.readyScope;
    const b = deferNextSearch();
    typeSearch('B');
    act(() => jest.advanceTimersByTime(250));
    const oldCards = fetchExplorerCardsPage.mock.calls[1][3];
    const oldMarkers = listObjectMarkers.mock.calls[1][1];
    expect(oldCards?.aborted).toBe(false);
    expect(oldMarkers?.aborted).toBe(false);
    const c = deferNextSearch();
    typeSearch('C');
    act(() => jest.advanceTimersByTime(250));
    expect(oldCards?.aborted).toBe(true);
    expect(oldMarkers?.aborted).toBe(true);
    expect(fetchExplorerCardsPage.mock.calls.map(([filters]) => filters.common.search)).toEqual(['A', 'B', 'C']);
    expect(listObjectMarkers.mock.calls.map(([filters]) => filters.common.search)).toEqual(['A', 'B', 'C']);
    c.cards('c1', 'c2', 'c3');
    await waitFor(() => expect(result.current.cards.readyScope).toBeTruthy());
    const current = result.current.cards.readyScope;
    expect(current).not.toBe(initial);
    b.markers('b1', 'b2');
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(result.current.markers.readyScope).toBeNull();
    expect(result.current.markers.data?.map(card => card.id)).toEqual(['a1', 'a2']);
    c.markers('c1', 'c2');
    await waitFor(() => expect(result.current.markers.readyScope).toBe(current));
    b.cards('b1', 'b2', 'b3');
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(result.current.cards.readyScope).toBe(current);
    expect(result.current.markers.readyScope).toBe(current);
    expect(result.current.cards.data.map(card => card.id)).toEqual(['c1', 'c2', 'c3']);
    expect(result.current.markers.data?.map(card => card.id)).toEqual(['c1', 'c2']);
  });

  it.each(['statut', 'rôle'])('bloque immédiatement les résultats antérieurs au changement de %s', async change => {
    const result = await openSearchA();
    const initial = result.current.cards.readyScope;
    const next = deferNextSearch();
    act(() => {
      if (change === 'statut') useExplorerStore.getState().setStatuses(['hidden']);
      else useSessionStore.setState({ role: 'tourism_agent', canEditObjects: false });
    });
    // Aucun délai de saisie pour les autres critères.
    const statuses = change === 'statut' ? ['hidden'] : ['published'];
    expect(fetchExplorerCardsPage).toHaveBeenCalledTimes(2);
    expect(listObjectMarkers).toHaveBeenCalledTimes(2);
    for (const filters of [fetchExplorerCardsPage.mock.calls[1][0], listObjectMarkers.mock.calls[1][0]]) {
      expect(filters.common.search).toBe('A');
      expect(filters.common.statuses).toEqual(statuses);
    }
    expect(result.current.cards.readyScope).toBeNull();
    expect(result.current.markers.readyScope).toBeNull();
    next.cards('new1', 'new2');
    await waitFor(() => expect(result.current.cards.readyScope).toBeTruthy());
    expect(result.current.cards.readyScope).not.toBe(initial);
    expect(result.current.cards.data.map(card => card.id)).toEqual(['new1', 'new2']);
    expect(result.current.markers.readyScope).toBeNull();
    expect(result.current.markers.data?.map(card => card.id)).toEqual(['a1', 'a2']);
    next.markers('new1');
    await waitFor(() => expect(result.current.markers.readyScope).toBe(result.current.cards.readyScope));
    expect(result.current.markers.data?.map(card => card.id)).toEqual(['new1']);
  });

  it('refuse la sélection pendant la frappe et jusqu’au retour des marqueurs courants', async () => {
    const { result } = renderHook(() => ({ cards: useExplorerCardsQuery(), markers: useExplorerMarkersQuery() }),
      { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current.markers.isSuccess).toBe(true));
    const initial = result.current.markers.readyScope;
    expect(initial).toBeTruthy();
    expect(result.current.cards.readyScope).toBe(initial);
    let finish!: (value: []) => void;
    listObjectMarkers.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    typeSearch('cilaos');
    act(() => jest.advanceTimersByTime(249));
    expect(result.current.cards.readyScope).toBeNull();
    expect(result.current.markers.readyScope).toBeNull();
    act(() => jest.advanceTimersByTime(1));
    await waitFor(() => expect(result.current.cards.readyScope).toBeTruthy());
    expect(result.current.markers.readyScope).toBeNull();
    expect(result.current.markers.isPlaceholderData).toBe(true);
    act(() => finish([]));
    await waitFor(() => expect(result.current.markers.readyScope).toBe(result.current.cards.readyScope));
    expect(result.current.markers.readyScope).not.toBe(initial);
  });

  it('n interroge le serveur qu une fois pour dix frappes, avec le terme final', async () => {
    const wrapper = makeWrapper();
    renderHook(() => ({ cards: useExplorerCardsQuery(), markers: useExplorerMarkersQuery() }), {
      wrapper,
    });

    // Le montage paie une requête par hook (recherche vide) : c'est la ligne de base.
    const baselineCards = fetchExplorerCardsPage.mock.calls.length;
    const baselineMarkers = listObjectMarkers.mock.calls.length;

    typeSearch('initiation');

    // Avant la pause, la frappe ne doit avoir déclenché AUCUNE requête supplémentaire.
    expect(fetchExplorerCardsPage.mock.calls.length).toBe(baselineCards);
    expect(listObjectMarkers.mock.calls.length).toBe(baselineMarkers);

    act(() => {
      jest.advanceTimersByTime(400);
    });

    await waitFor(() => {
      expect(listObjectMarkers.mock.calls.length).toBe(baselineMarkers + 1);
    });
    expect(fetchExplorerCardsPage.mock.calls.length).toBe(baselineCards + 1);

    // …et c'est bien le terme COMPLET qui part, pas un préfixe.
    const lastMarkerFilters = listObjectMarkers.mock.calls.at(-1)?.[0];
    expect(lastMarkerFilters?.common.search).toBe('initiation');
  });

  it('transmet un AbortSignal aux deux requêtes, pour que la requête dépassée s arrête', async () => {
    const wrapper = makeWrapper();
    renderHook(() => ({ cards: useExplorerCardsQuery(), markers: useExplorerMarkersQuery() }), {
      wrapper,
    });

    await waitFor(() => {
      expect(listObjectMarkers).toHaveBeenCalled();
    });

    expect(listObjectMarkers.mock.calls.at(-1)?.[1]).toBeInstanceOf(AbortSignal);
    expect(fetchExplorerCardsPage.mock.calls.at(-1)?.[3]).toBeInstanceOf(AbortSignal);
  });
});
