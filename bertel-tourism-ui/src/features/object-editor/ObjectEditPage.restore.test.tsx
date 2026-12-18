import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ObjectEditPage } from './ObjectEditPage';
import type { ObjectEditorState } from './useObjectEditorState';
import { cloneModules } from './editor-state';
import { fullModulesFixture, allowAll } from './sections/section-fixture.test-utils';
import { useSessionStore } from '../../store/session-store';
import { getObjectResource } from '../../services/rpc';
import { fetchThesaurusGeneration } from '../../services/thesaurus-generation';
import { ensureReferenceCatalogs } from '../../hooks/useReferenceCatalogsQuery';
import { getObjectVersions, restoreObjectVersion } from '../../services/object-versions';
import { getObjectWorkspaceResource, publishObjectWorkspace, saveObjectWorkspaceGeneralInfo, type ObjectWorkspaceResource } from '../../services/object-workspace';

let mockEditor: ObjectEditorState;
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../../lib/supabase', () => ({ getApiClient: jest.fn(() => null), getSupabaseClient: jest.fn(() => null) }));
jest.mock('../../services/rpc', () => ({ ...jest.requireActual('../../services/rpc'), getObjectResource: jest.fn() }));
jest.mock('../../services/thesaurus-generation', () => ({
  ...jest.requireActual('../../services/thesaurus-generation'), fetchThesaurusGeneration: jest.fn(),
}));
jest.mock('../../services/object-versions', () => ({
  ...jest.requireActual('../../services/object-versions'), getObjectVersions: jest.fn(), restoreObjectVersion: jest.fn(),
}));
jest.mock('../../services/object-workspace', () => ({
  ...jest.requireActual('../../services/object-workspace'), getObjectWorkspaceResource: jest.fn(), saveObjectWorkspaceGeneralInfo: jest.fn(), publishObjectWorkspace: jest.fn(),
}));
jest.mock('../../hooks/useReferenceCatalogsQuery', () => ({ ensureReferenceCatalogs: jest.fn(async () => ({})) }));
jest.mock('../../services/notification-delivery', () => ({ pingNotifyDrain: jest.fn() }));
jest.mock('../../services/write-compatibility', () => ({
  ...jest.requireActual('../../services/write-compatibility'),
  readWriteCompatibility: jest.fn(async () => ({ compatible: true, clientVersion: 2, minimumClientVersion: 2, serverWriteContractVersion: 2 })),
}));
jest.mock('../../hooks/useToast', () => ({ useToast: () => ({ success: jest.fn() }) }));
jest.mock('./useUnsavedDraftGuard', () => ({ useUnsavedDraftGuard: () => ({ confirmLeave: () => true }) }));
jest.mock('./presence/useEditorPresence', () => ({ useEditorPresence: () => ({
  roster: [], peersBySection: {}, savedNotice: null, broadcastSaved: jest.fn(), dismissSavedNotice: jest.fn(),
}) }));
jest.mock('./editor-completion', () => ({ computeSectionCompletions: () => [], computeOverallCompletion: () => ({ num: 0, den: 0, pct: 0 }) }));
jest.mock('./editor-validation', () => ({ validateForPublication: () => ({ blockers: [], warnings: [] }) }));
jest.mock('./section-config', () => ({ makeSections: () => [] }));
jest.mock('./sections/section-registry', () => ({ MODE_ESSENTIAL: new Set(), getRegisteredSections: () => [{
  num: '01', Component: ({ editor }: { editor: ObjectEditorState }) => {
    mockEditor = editor;
    return <>
      <input aria-label="Synthetic name" value={editor.draft.generalInfo.name} onChange={(event) => editor.patchModule('generalInfo', { name: event.target.value })} />
      <select aria-label="Synthetic visibility" value={editor.draft.generalInfo.commercialVisibility} onChange={(event) => editor.patchModule('generalInfo', { commercialVisibility: event.target.value })}>
        <option value="active">Active</option><option value="lapsed">Paused</option>
      </select>
    </>;
  },
}] }));
jest.mock('./shell/EditorNav', () => ({ EditorNav: ({ onToolSelect }: { onToolSelect: (key: string) => void }) =>
  <button onClick={() => onToolSelect('versions')}>Versions</button> }));
jest.mock('./shell/EditorRail', () => ({ EditorRail: () => null }));
jest.mock('./widgets/BlockersModal', () => ({ BlockersModal: () => null }));
jest.mock('./widgets/ImportExportModal', () => ({ ImportExportModal: () => null }));
jest.mock('./widgets/PeerSavedBanner', () => ({ PeerSavedBanner: () => null }));

const ID = 'HOT-RESTORE-PAGE';
const USER = 'restore-page-synthetic-user';
const clients: QueryClient[] = [];

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function mount(vocabularyRelease: string | null = null, name = 'A', visibility = 'active', groupMin = '8') {
  jest.mocked(fetchThesaurusGeneration).mockResolvedValue(vocabularyRelease);
  jest.mocked(ensureReferenceCatalogs).mockResolvedValue({ vocabularyRelease } as never);
  const modules = fullModulesFixture();
  modules.generalInfo.name = name;
  modules.generalInfo.commercialVisibility = visibility;
  modules.capacityPolicies.groupPolicy.minSize = groupMin;
  modules.generalInfo.status = 'draft';
  const server = cloneModules(modules);
  const resource = (id = ID): ObjectWorkspaceResource => ({
    id, name: server.generalInfo.name, type: 'HOT', detail: {} as ObjectWorkspaceResource['detail'],
    modules: cloneModules(server), permissions: allowAll,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  const initial = resource();
  client.setQueryData(['object-detail', ID, ['fr']], initial);
  client.setQueryData(['object-workspace', ID, ['fr']], initial);
  const workspaceKey = vocabularyRelease === null ? ['object-workspace', ID, ['fr']]
    : ['object-workspace', ID, ['fr'], vocabularyRelease];
  if (vocabularyRelease !== null) {
    // Retain inactive legacy data A: it must not acknowledge a pending fresh B.
    client.setQueryData(['object-detail', ID, ['fr'], vocabularyRelease], initial);
    client.setQueryData(workspaceKey, initial);
  }
  jest.mocked(getObjectResource).mockImplementation(async (id) => resource(id) as never);
  jest.mocked(getObjectWorkspaceResource).mockImplementation(async (_id, _langs, _catalogs, detail) => detail as unknown as ObjectWorkspaceResource);
  jest.mocked(getObjectVersions).mockResolvedValue([
    { versionNumber: 3, createdAt: '', createdByName: '', changeType: 'update', changeReason: '', changedFields: [] },
    { versionNumber: 2, createdAt: '', createdByName: '', changeType: 'update', changeReason: '', changedFields: [] },
  ]);
  jest.mocked(restoreObjectVersion).mockImplementation(async () => { server.generalInfo.name = 'B'; });
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockImplementation(async (_id, input) => { server.generalInfo = { ...input }; });
  const page = (id = ID) => <QueryClientProvider client={client}><ObjectEditPage objectId={id} /></QueryClientProvider>;
  return { ...render(page()), client, server, resource, page, workspaceKey };
}

async function startRestore() {
  fireEvent.click(await screen.findByRole('button', { name: 'Versions' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Restaurer la version 2' }));
  await waitFor(() => expect(restoreObjectVersion).toHaveBeenCalledTimes(1));
}

function closeHistory() {
  const history = screen.getByRole('dialog', { name: 'Versions / historique' });
  const footerButton = within(history).getByText('Fermer', { selector: 'button.btn.primary' });
  expect(footerButton).toHaveAccessibleName('Fermer');
  fireEvent.click(footerButton);
  expect(screen.queryByRole('dialog', { name: 'Versions / historique' })).not.toBeInTheDocument();
}
function saveButton() { return screen.getByRole('button', { name: 'Enregistrer' }); }

beforeEach(() => {
  window.localStorage.clear();
  jest.clearAllMocks();
  useSessionStore.setState({ demoMode: false, userId: USER, langPrefs: ['fr'] });
});
afterEach(() => {
  onlineManager.setOnline(true);
  notifyManager.setScheduler((callback) => setTimeout(callback, 0));
  for (const client of clients.splice(0)) client.clear();
});

it.each([null, '3'])('the real page restores B and a visibility save sends B with vocabulary generation %s', async (generation) => {
  const view = mount(generation);
  await startRestore();
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.getByLabelText('Synthetic name')).toHaveValue('B');
  expect(mockEditor.baseline.generalInfo.name).toBe('B');
  fireEvent.change(screen.getByLabelText('Synthetic visibility'), { target: { value: 'lapsed' } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledWith(ID, expect.objectContaining({ name: 'B', commercialVisibility: 'lapsed' }), { commercialVisibility: 'active' }));
  await waitFor(() => expect(mockEditor.isDirty).toBe(false));
  expect(view.server.generalInfo.name).toBe('B');
});

it.each(['Garder mes modifications', 'Utiliser les valeurs du serveur'])('C stays editable during RPC/reread, and %s resolves the retained conflict before an explicit save', async (choice) => {
  const view = mount();
  const rpc = deferred();
  const read = deferred<ObjectWorkspaceResource>();
  jest.mocked(restoreObjectVersion).mockImplementation(async () => { await rpc.promise; view.server.generalInfo.name = 'B'; });
  jest.mocked(getObjectWorkspaceResource).mockReturnValueOnce(read.promise);
  await startRestore();
  expect(screen.getByRole('button', { name: 'Restaurer la version 3' })).toBeDisabled();
  closeHistory();
  expect(saveButton()).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Publier' })).toBeDisabled();
  expect(screen.getByLabelText('Synthetic name')).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  await act(async () => { rpc.resolve(); });
  await waitFor(() => expect(getObjectWorkspaceResource).toHaveBeenCalledTimes(1));
  expect(saveButton()).toBeDisabled();
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
  expect(screen.getByLabelText('Synthetic name')).toHaveValue('C');
  await act(async () => { read.resolve(view.resource()); });
  await screen.findByRole('button', { name: choice });
  expect(mockEditor.baseline.generalInfo.name).toBe('B');
  expect(mockEditor.draft.generalInfo.name).toBe('C');
  expect(mockEditor.recoveryConflicts).toContain('generalInfo.name');
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
  // A reload preserves the mandatory choice and the local C.
  view.unmount();
  render(view.page());
  await screen.findByRole('button', { name: choice });
  expect(mockEditor.recoveryConflicts).toContain('generalInfo.name');
  fireEvent.click(screen.getByRole('button', { name: choice }));
  expect(mockEditor.recoveryConflicts).toEqual([]);
  expect(mockEditor.draft.generalInfo.name).toBe(choice === 'Garder mes modifications' ? 'C' : 'B');
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
  if (choice === 'Garder mes modifications') {
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledWith(ID, expect.objectContaining({ name: 'C' }), { name: 'B' }));
  } else {
    expect(mockEditor.isDirty).toBe(false);
    fireEvent.change(screen.getByLabelText('Synthetic visibility'), { target: { value: 'lapsed' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledWith(ID, expect.objectContaining({ name: 'B', commercialVisibility: 'lapsed' }), { commercialVisibility: 'active' }));
  }
});

it.each([null, '3'])('cache B alone cannot release Save while the page observes A with vocabulary generation %s', async (generation) => {
  const view = mount(generation);
  const rpc = deferred();
  jest.mocked(restoreObjectVersion).mockImplementation(async () => { await rpc.promise; view.server.generalInfo.name = 'B'; });
  await startRestore();
  closeHistory();
  const notifications: Array<() => void> = [];
  notifyManager.setScheduler((callback) => { notifications.push(callback); });
  await act(async () => { rpc.resolve(); });
  await waitFor(() => expect(view.client.getQueryData<ObjectWorkspaceResource>(view.workspaceKey)?.name).toBe('B'));
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
  expect(saveButton()).toBeDisabled();
  await act(async () => { while (notifications.length) notifications.shift()!(); });
  await waitFor(() => expect(mockEditor.baseline.generalInfo.name).toBe('B'));
  expect(mockEditor.isDirty).toBe(false);
});

it('a failed authoritative read keeps restoration pending, and Retry adopts B without resubmitting the restore RPC', async () => {
  const view = mount();
  jest.mocked(getObjectResource).mockRejectedValueOnce(new Error('Synthetic reread unavailable'));
  await startRestore();
  closeHistory();
  await screen.findByText('Synthetic reread unavailable');
  expect(saveButton()).toBeDisabled();
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
  expect(screen.getByLabelText('Synthetic name').closest('[inert]')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(mockEditor.baseline.generalInfo.name).toBe('B'));
  expect(screen.getByLabelText('Synthetic name').closest('[inert]')).toBeNull();
  expect(restoreObjectVersion).toHaveBeenCalledTimes(1);
  expect(view.server.generalInfo.name).toBe('B');
});

it('a rejected restore leaves C dirty and releases the existing actions', async () => {
  mount();
  const rpc = deferred();
  jest.mocked(restoreObjectVersion).mockReturnValueOnce(rpc.promise);
  await startRestore();
  closeHistory();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  await act(async () => { rpc.reject(new Error('Synthetic restore denied')); });
  await waitFor(() => expect(saveButton()).toBeEnabled());
  expect(mockEditor.draft.generalInfo.name).toBe('C');
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
  expect(mockEditor.isDirty).toBe(true);
});

it.each(['account', 'object'])('a restore response from the previous %s cannot adopt or acknowledge the new editor draft', async (transition) => {
  const view = mount();
  const rpc = deferred();
  jest.mocked(restoreObjectVersion).mockImplementation(async () => { await rpc.promise; view.server.generalInfo.name = 'B'; });
  await startRestore();
  closeHistory();
  if (transition === 'account') act(() => useSessionStore.setState({ userId: 'restore-page-other-user' }));
  else {
    const next = view.resource('HOT-RESTORE-OTHER');
    view.client.setQueryData(['object-workspace', next.id, ['fr']], next);
    view.rerender(view.page(next.id));
  }
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'New identity draft' } });
  await act(async () => { rpc.resolve(); });
  await waitFor(() => {
    const previous = view.client.getQueryState<ObjectWorkspaceResource>(['object-workspace', ID, ['fr']]);
    if (transition === 'account') expect(previous?.data?.name).toBe('B');
    else expect(previous?.isInvalidated).toBe(true);
  });
  expect(mockEditor.draft.generalInfo.name).toBe('New identity draft');
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
  expect(mockEditor.recoveryConflicts).toEqual([]);
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
});

async function queueOfflineRestore(view: ReturnType<typeof mount>) {
  fireEvent.click(await screen.findByRole('button', { name: 'Versions' }));
  const restore = await screen.findByRole('button', { name: 'Restaurer la version 2' });
  act(() => onlineManager.setOnline(false));
  fireEvent.click(restore);
  await waitFor(() => expect(view.client.getMutationCache().getAll().some((m) => m.state.isPaused)).toBe(true));
  expect(restoreObjectVersion).not.toHaveBeenCalled();
  closeHistory();
}

it('a paused restore keeps the object/version captured at the gesture when the route changes before dispatch', async () => {
  const view = mount();
  await queueOfflineRestore(view);
  const next = view.resource('HOT-RESTORE-OTHER');
  view.client.setQueryData(['object-workspace', next.id, ['fr']], next);
  view.rerender(view.page(next.id));
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'New object draft' } });
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => expect(restoreObjectVersion).toHaveBeenCalledTimes(1));
  expect(restoreObjectVersion).toHaveBeenCalledWith(ID, 2);
  expect(mockEditor.objectId).toBe(next.id);
  expect(mockEditor.draft.generalInfo.name).toBe('New object draft');
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
});

it.each(['other account', 'A→B→A'])('a paused restore never dispatches after %s replaces the gesture identity', async (transition) => {
  const view = mount();
  await queueOfflineRestore(view);
  act(() => {
    useSessionStore.setState({ userId: 'restore-page-other-user' });
    if (transition === 'A→B→A') useSessionStore.setState({ userId: USER });
  });
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => expect(view.client.getMutationCache().getAll()[0].state.status).toBe('error'));
  expect(restoreObjectVersion).not.toHaveBeenCalled();
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
});

it('a paused restore with an unchanged gesture identity resumes and adopts the requested version', async () => {
  const view = mount();
  await queueOfflineRestore(view);
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => expect(mockEditor.baseline.generalInfo.name).toBe('B'));
  expect(restoreObjectVersion).toHaveBeenCalledWith(ID, 2);
  expect(mockEditor.isDirty).toBe(false);
});

it('a paused restore does not dispatch after the editor unmounts under the same session', async () => {
  const view = mount();
  await queueOfflineRestore(view);
  const [restore] = view.client.getMutationCache().getAll();
  const session = useSessionStore.getState();
  view.unmount();
  await act(async () => {
    onlineManager.setOnline(true);
    await view.client.resumePausedMutations();
  });
  expect(useSessionStore.getState()).toBe(session);
  expect(restore.state.status).toBe('error');
  expect(restoreObjectVersion).not.toHaveBeenCalled();
  expect(view.server.generalInfo.name).toBe('A');
});

it.each(['RPC', 'reread'])('an account A→B→A transition without an intermediate render invalidates an old restore during %s', async (phase) => {
  const view = mount();
  const rpc = deferred();
  const read = deferred<ObjectWorkspaceResource>();
  jest.mocked(restoreObjectVersion).mockImplementation(async () => {
    if (phase === 'RPC') await rpc.promise;
    view.server.generalInfo.name = 'B';
  });
  if (phase === 'reread') jest.mocked(getObjectWorkspaceResource).mockReturnValueOnce(read.promise);
  await startRestore();
  closeHistory();
  if (phase === 'reread') await waitFor(() => expect(getObjectWorkspaceResource).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  act(() => {
    useSessionStore.setState({ userId: 'restore-page-other-user' });
    useSessionStore.setState({ userId: USER });
  });
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
  await act(async () => {
    if (phase === 'RPC') rpc.resolve();
    else read.resolve(view.resource());
  });
  await waitFor(() => expect(view.client.getQueryData<ObjectWorkspaceResource>(['object-workspace', ID, ['fr']])?.name).toBe('B'));
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
  expect(mockEditor.draft.generalInfo.name).toBe('C');
  expect(mockEditor.recoveryConflicts).toEqual([]);
  expect(saveButton()).toBeEnabled();
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
});

const takeServer = 'Utiliser les valeurs du serveur';
const conflictCases = [
  { field: 'name', name: 'B', visibility: 'active', dirty: 'publication' },
  { field: 'commercialVisibility', name: 'A', visibility: 'lapsed', dirty: 'general-info' },
];
const recoveryCases = conflictCases.flatMap((row) =>
  ['restore', 'startup'].flatMap((source) =>
    [takeServer, 'Garder mes modifications'].map((choice) => ({ ...row, source, choice }))));

it.each(recoveryCases)('resolves $field only through $source and $choice across reloads', async ({
  field, name, visibility, dirty, source, choice,
}) => {
  const view = mount();
  const read = deferred<ObjectWorkspaceResource>();
  if (source === 'restore') {
    jest.mocked(getObjectWorkspaceResource).mockReturnValueOnce(read.promise);
    await startRestore();
    closeHistory();
    await waitFor(() => expect(getObjectWorkspaceResource).toHaveBeenCalledTimes(1));
  } else {
    await screen.findByLabelText('Synthetic name');
  }
  act(() => mockEditor.patchModule('generalInfo', { name: 'C', commercialVisibility: 'private' }));
  const path = 'generalInfo.' + field;
  if (source === 'restore') {
    Object.assign(view.server.generalInfo, { name, commercialVisibility: visibility });
    await act(async () => { read.resolve(view.resource()); });
    await screen.findByRole('button', { name: choice });
    expect(mockEditor.recoveryConflicts).toEqual([path]);
  }
  view.unmount();
  const recovered = mount(null, name, visibility);
  const decision = await screen.findByRole('button', { name: choice });
  expect(mockEditor.recoveryConflicts).toEqual([path]);
  fireEvent.click(decision);
  const expected = {
    name: choice === takeServer && field === 'name' ? name : 'C',
    commercialVisibility: choice === takeServer && field === 'commercialVisibility' ? visibility : 'private',
  };
  function verify() {
    expect(mockEditor.recoveryConflicts).toEqual([]);
    expect(mockEditor.baseline.generalInfo).toMatchObject({ name, commercialVisibility: visibility });
    expect(mockEditor.draft.generalInfo).toMatchObject(expected);
    const pending = Object.entries(mockEditor.dirtySections).filter(([, changed]) => changed).map(([key]) => key);
    expect(pending.sort()).toEqual(choice === takeServer ? [dirty] : ['general-info', 'publication']);
    expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
    expect(publishObjectWorkspace).not.toHaveBeenCalled();
  }
  verify();
  recovered.unmount();
  mount(null, name, visibility);
  await screen.findByLabelText('Synthetic name');
  await waitFor(verify);
  if (choice === takeServer) {
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockEditor.isDirty).toBe(false));
    expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledWith(ID, expect.objectContaining(expected), field === 'name' ? { commercialVisibility: 'active' } : { name: 'A' });
    expect(publishObjectWorkspace).not.toHaveBeenCalled();
  }
});

it('keeps independent visibility when another module also needs its ordinary server reset', async () => {
  const first = mount();
  await screen.findByLabelText('Synthetic name');
  act(() => {
    mockEditor.patchModule('generalInfo', { name: 'C', commercialVisibility: 'private' });
    mockEditor.patchModule('capacityPolicies', {
      groupPolicy: { ...mockEditor.draft.capacityPolicies.groupPolicy, minSize: '9' },
    });
    mockEditor.patchModule('visitorInformation', { visitNoOffer: true });
  });
  first.unmount();
  mount(null, 'B', 'active', '10');
  const decision = await screen.findByRole('button', { name: takeServer });
  expect(mockEditor.recoveryConflicts.sort()).toEqual(['capacityPolicies.groupPolicy.minSize', 'generalInfo.name']);
  fireEvent.click(decision);
  expect(mockEditor.recoveryConflicts).toEqual([]);
  expect(mockEditor.draft.generalInfo).toMatchObject({ name: 'B', commercialVisibility: 'private' });
  expect(mockEditor.draft.capacityPolicies).toEqual(mockEditor.baseline.capacityPolicies);
  expect(mockEditor.draft.visitorInformation.visitNoOffer).toBe(true);
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
  expect(publishObjectWorkspace).not.toHaveBeenCalled();
});
