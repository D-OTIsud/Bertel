import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useExplorerStore } from '../store/explorer-store';
import { useSessionStore } from '../store/session-store';
import * as rpc from '../services/rpc';
import * as workspace from '../services/object-workspace';
import { parseObjectWorkspace } from '../services/object-workspace-parser';
import { restoreObjectVersion } from '../services/object-versions';
import { useDashboardQuery } from './useDashboardQuery';
import {
  invalidateObjectWorkspaceCaches, saveWorkspaceModule, useExplorerCardsQuery, useExplorerMarkersQuery,
  useExplorerSelectionCardsQuery, useSetObjectStatusMutation, usePublishObjectWorkspaceMutation,
  useRestoreObjectVersionMutation, useUpsertExternalIdMutation, useDeleteExternalIdMutation,
  useAddObjectPrivateNoteMutation, useUpdateObjectPrivateNoteMutation, useDeleteObjectPrivateNoteMutation,
} from './useExplorerQueries';

jest.mock('../services/rpc', () => ({
  fetchExplorerCardsPage: jest.fn(), explorerCardsHasNextPage: () => false,
  listObjectMarkers: jest.fn(), listExplorerCardsByIds: jest.fn(),
  createObjectPrivateNote: jest.fn(), updateObjectPrivateNote: jest.fn(), deleteObjectPrivateNote: jest.fn(),
}));
jest.mock('../services/object-workspace', () => ({
  setObjectStatus: jest.fn(), publishObjectWorkspace: jest.fn(), saveObjectWorkspaceGeneralInfo: jest.fn(),
  upsertObjectExternalId: jest.fn(), deleteObjectExternalId: jest.fn(),
}));
jest.mock('../services/object-versions', () => ({ restoreObjectVersion: jest.fn() }));
jest.mock('../services/write-compatibility', () => ({
  readWriteCompatibility: jest.fn(async () => ({ compatible: true })), assertWriteCompatible: jest.fn(),
}));

const X = 'HOTTST0000000001';
const Y = 'HOTTST0000000002';
const session = useSessionStore.getState();
const filters = useExplorerStore.getState();
const scores = jest.fn();
const params = { p_types: null, p_status: ['published', 'draft'], p_filters: {},
  p_updated_at_from: null, p_updated_at_to: null };
const widgets = ['scorecards', 'type-breakdown', 'actualisation', 'completeness',
  'city-distribution', 'distinctions', 'team-activity', 'scorecards-v4', 'type-breakdown-v4',
  'actualisation-v4', 'completeness-v4', 'city-distribution-v4', 'distinctions-v4'];
const explorerKeys = ['explorer-cards', 'explorer-markers', 'explorer-selection-cards'];
const inactive = [
  ...widgets.map(widget => ['dashboard', widget, widget === 'team-activity' ? true : { ...params, p_types: ['HOT'] }]),
  ...explorerKeys.map(prefix => [prefix, ['other'], ['en']]),
];
const unrelated = [['dashboard', 'crm-open', false], ['dashboard', 'crm-activity', true],
  ['crm', 'tasks'], ['object-detail-prefetch-generation', X], ['object-workspace-prefetch-generation', X]];

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
let first: { id: string; name: string; status: string; location: { lat: number; lon: number } };
const second = { id: Y, name: 'Y', status: 'draft', location: { lat: -21, lon: 55 } };
type Scope = { common: { statuses: string[] } };
const filtered = (scope: Scope) => [first, second].filter(item => scope.common.statuses.includes(item.status));
const page = (scope: Scope) => ({ cards: filtered(scope), totalCount: filtered(scope).length,
  cursors: {}, labelRankCounts: { labelled: 0, equivalent: 0 } });
const readers = [rpc.fetchExplorerCardsPage, rpc.listObjectMarkers, rpc.listExplorerCardsByIds, scores];
const fetchCounts = () => readers.map(reader => (reader as jest.Mock).mock.calls.length);
function observe() {
  return renderHook(() => ({
    cards: useExplorerCardsQuery(), markers: useExplorerMarkersQuery(),
    selected: useExplorerSelectionCardsQuery([X]), stats: useDashboardQuery('scorecards', params, scores),
  }), { wrapper });
}
async function warm(status: 'published' | 'draft') {
  act(() => useExplorerStore.getState().setStatuses([status]));
  const view = observe();
  await waitFor(() => {
    const data = view.result.current;
    expect([data.cards, data.markers, data.selected, data.stats].every(q => q.isSuccess && !q.isFetching)).toBe(true);
  });
  return view;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false }, mutations: { retry: false } } });
  useSessionStore.setState({ canEditObjects: true, demoMode: false, langPrefs: ['fr'] });
  first = { ...second, id: X, name: 'X', status: 'published' };
  (rpc.fetchExplorerCardsPage as jest.Mock).mockImplementation(async (scope: Scope) => page(scope));
  (rpc.listObjectMarkers as jest.Mock).mockImplementation(async (scope: Scope) => filtered(scope));
  (rpc.listExplorerCardsByIds as jest.Mock).mockImplementation(async () => [first]);
  scores.mockImplementation(async () => ({ published: Number(first.status === 'published'), draft: 1 + Number(first.status === 'draft') }));
});
afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
  jest.clearAllMocks();
  client.clear();
  useSessionStore.setState(session, true);
  useExplorerStore.setState(filters, true);
});

function edits() {
  const { result } = renderHook(() => ({
    status: useSetObjectStatusMutation(X), publish: usePublishObjectWorkspaceMutation(X),
    restore: useRestoreObjectVersionMutation(X),
  }), { wrapper });
  return {
    status: () => result.current.status.mutateAsync('draft'),
    unpublish: () => result.current.publish.mutateAsync(false),
    publish: () => result.current.publish.mutateAsync(true),
    restore: () => result.current.restore.mutateAsync(7),
    save: async () => {
      const { generalInfo } = parseObjectWorkspace({ id: X, name: 'X updated', raw: {} }, ['fr']);
      await saveWorkspaceModule(X, { moduleId: 'general-info', value: generalInfo, expected: { name: 'X' } });
      invalidateObjectWorkspaceCaches(client, X);
    },
  };
}

const changes = [
  ['status', workspace.setObjectStatus], ['unpublish', workspace.publishObjectWorkspace],
  ['publish', workspace.publishObjectWorkspace], ['restore', restoreObjectVersion],
  ['save', workspace.saveObjectWorkspaceGeneralInfo],
] as const;
describe.each(changes)('01-D %s', (action, writer) => {
  it('updates active observers and marks other scopes stale only after acknowledgement', async () => {
    if (action === 'publish') first = { ...first, status: 'draft' };
    const destination = action === 'save' || action === 'publish' ? 'published' : 'draft';
    const next = { ...first, status: destination, name: action === 'save' ? 'X updated' : 'X' };
    const run = edits()[action];
    const ack = barrier();
    (writer as jest.Mock).mockImplementationOnce(async () => { await ack.promise; first = next; });
    const draft = await warm('draft');
    draft.unmount();
    const published = await warm('published');
    const draftQueries = client.getQueryCache().getAll().filter(q => !q.isActive());
    expect(draftQueries).toHaveLength(2);
    for (const key of [...inactive, ...unrelated]) client.setQueryData(key, 'fresh');
    const counts = fetchCounts();
    let writing!: Promise<unknown>;
    await act(async () => { writing = run(); });
    expect(writer).toHaveBeenCalledTimes(1);
    expect(fetchCounts()).toEqual(counts);
    expect(draftQueries.every(q => !q.state.isInvalidated)).toBe(true);
    await act(async () => { ack.release(); await writing; });
    if (action === 'restore') expect(writer).toHaveBeenCalledWith(X, 7);
    await waitFor(() => expect(fetchCounts()).toEqual(counts.map(n => n + 1)));
    for (const key of inactive) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of unrelated) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    expect(draftQueries.every(q => q.state.isInvalidated)).toBe(true);
    await waitFor(() => {
      const current = published.result.current;
      const ids = destination === 'draft' ? [] : [X];
      expect(current.cards.data.map(item => item.id)).toEqual(ids);
      expect(current.markers.data?.map(item => item.id)).toEqual(ids);
      expect(current.selected.data).toEqual([next]);
      expect(current.stats.data).toEqual(destination === 'draft' ? { published: 0, draft: 2 } : { published: 1, draft: 1 });
    });
    published.unmount();
    const again = await warm('draft');
    const ids = destination === 'draft' ? [X, Y] : [Y];
    expect(again.result.current.cards.data.map(item => item.id)).toEqual(ids);
    expect(again.result.current.markers.data?.map(item => item.id)).toEqual(ids);
  });

  it('does not refresh or replace fresh data after a rejected write', async () => {
    const view = await warm('published');
    const counts = fetchCounts();
    const run = edits()[action];
    (writer as jest.Mock).mockRejectedValueOnce(new Error('Rejected write'));
    await act(async () => { await expect(run()).rejects.toThrow('Rejected write'); });
    expect(fetchCounts()).toEqual(counts);
    expect(view.result.current.cards.data).toEqual([first]);
    expect(client.getQueryCache().getAll().every(query => !query.state.isInvalidated)).toBe(true);
  });
});

it('a pre-edit initial read cannot replace the post-edit result, even if the transport ignores cancellation', async () => {
  const hold = barrier();
  (rpc.fetchExplorerCardsPage as jest.Mock).mockImplementationOnce(async (scope: Scope) => {
    const stale = page(scope);
    await hold.promise;
    return stale;
  });
  useExplorerStore.getState().setStatuses(['published']);
  const view = observe();
  expect(rpc.fetchExplorerCardsPage).toHaveBeenCalledTimes(1);
  first = { ...first, status: 'draft' };
  act(() => invalidateObjectWorkspaceCaches(client, X));
  await act(async () => { hold.release(); await hold.promise; });
  await waitFor(() => expect(view.result.current.cards.isSuccess).toBe(true));
  expect(rpc.fetchExplorerCardsPage).toHaveBeenCalledTimes(2);
  expect(view.result.current.cards.data).toEqual([]);
});

it('keeps an unobserved, in-flight scorecard stale after the old transport completes', async () => {
  const queryKey = ['dashboard', 'scorecards-v4', params];
  const hold = barrier();
  client.setQueryData(queryKey, 'last known');
  const started = jest.fn(async () => { await hold.promise; return 'stale response'; });
  const pending = client.fetchQuery({ queryKey, queryFn: started, staleTime: 0 }).catch(() => undefined);
  expect(started).toHaveBeenCalledTimes(1);
  expect(client.getQueryState(queryKey)?.fetchStatus).toBe('fetching');
  invalidateObjectWorkspaceCaches(client, X);
  hold.release();
  await pending;
  expect(client.getQueryData(queryKey)).toBe('last known');
  expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
  expect(started).toHaveBeenCalledTimes(1);
});

it('a stalled then failed discovery read neither delays nor repeats a confirmed publication', async () => {
  const view = await warm('published');
  const run = edits().unpublish;
  const hold = barrier();
  (rpc.listObjectMarkers as jest.Mock).mockImplementationOnce(async () => {
    await hold.promise;
    throw new Error('Rejected marker refresh');
  });
  await act(async () => { await run(); });
  await waitFor(() => expect(view.result.current.markers.isFetching).toBe(true));
  await act(async () => { hold.release(); await hold.promise; });
  await waitFor(() => expect(view.result.current.markers.isError).toBe(true));
  expect(jest.mocked(workspace.publishObjectWorkspace).mock.calls).toEqual([[X, false]]);
});

function privateEdits() {
  const { result } = renderHook(() => ({
    upsertId: useUpsertExternalIdMutation(X), deleteId: useDeleteExternalIdMutation(X),
    addNote: useAddObjectPrivateNoteMutation(X), updateNote: useUpdateObjectPrivateNoteMutation(X),
    deleteNote: useDeleteObjectPrivateNoteMutation(X),
  }), { wrapper });
  const note = { body: 'Synthetic note', category: 'general' as const, isPinned: false };
  return {
    upsertId: () => result.current.upsertId.mutateAsync({ sourceSystem: 'test', externalId: 'ref', lastSyncedAt: null }),
    deleteId: () => result.current.deleteId.mutateAsync('id'),
    addNote: () => result.current.addNote.mutateAsync(note),
    updateNote: () => result.current.updateNote.mutateAsync({ ...note, noteId: 'note', isArchived: false }),
    deleteNote: () => result.current.deleteNote.mutateAsync('note'),
  };
}
const pairs = [
  ['upsertId', workspace.upsertObjectExternalId], ['deleteId', workspace.deleteObjectExternalId],
  ['addNote', rpc.createObjectPrivateNote], ['updateNote', rpc.updateObjectPrivateNote],
  ['deleteNote', rpc.deleteObjectPrivateNote],
] as const;
describe.each(pairs)('CM-11 %s', (action, writer) => {
  it.each([0, 1])('starts both exact invalidations, waits when index %i settles first', async firstIndex => {
    const waits = [barrier(), barrier()];
    const invalidate = jest.spyOn(client, 'invalidateQueries')
      .mockImplementationOnce(() => waits[0].promise).mockImplementationOnce(() => waits[1].promise);
    const run = privateEdits()[action];
    let done = false;
    await act(async () => {
      const writing = run().then(() => { done = true; });
      await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
      const order = ['object-workspace', 'object-detail'];
      if (action.endsWith('Note')) order.reverse();
      expect(invalidate.mock.calls).toEqual(order.map(name => [{ queryKey: [name, X] }]));
      expect(writer).toHaveBeenCalledTimes(1);
      waits[firstIndex].release();
      await waits[firstIndex].promise;
      expect(done).toBe(false);
      waits[1 - firstIndex].release();
      await writing;
      expect(done).toBe(true);
    });
  });

  it('does not invalidate on failure', async () => {
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    (writer as jest.Mock).mockRejectedValueOnce(new Error('Rejected write'));
    const run = privateEdits()[action];
    await act(async () => { await expect(run()).rejects.toThrow('Rejected write'); });
    expect(invalidate).not.toHaveBeenCalled();
  });
});

it('restore keeps workspace behind the parallel versions, detail and lifecycle refresh', async () => {
  const barriers = new Map(['object-versions', 'object-detail', 'object-lifecycle-details', 'object-workspace']
    .map(name => [name, barrier()]));
  const started: string[] = [];
  jest.spyOn(client, 'invalidateQueries').mockImplementation(filters => {
    const key = String(filters?.queryKey?.[0]);
    const wait = barriers.get(key);
    if (!wait) return Promise.resolve();
    expect(filters?.queryKey).toEqual([key, X]);
    started.push(key);
    return wait.promise;
  });
  const run = edits().restore;
  await act(async () => {
    const writing = run();
    await waitFor(() => expect(started).toEqual(['object-versions', 'object-detail', 'object-lifecycle-details']));
    barriers.get('object-versions')!.release();
    barriers.get('object-lifecycle-details')!.release();
    await Promise.resolve();
    expect(started).not.toContain('object-workspace');
    barriers.get('object-detail')!.release();
    await waitFor(() => expect(started[3]).toBe('object-workspace'));
    barriers.get('object-workspace')!.release();
    await writing;
  });
});
