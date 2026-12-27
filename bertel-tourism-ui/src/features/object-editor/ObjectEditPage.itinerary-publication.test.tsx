import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ObjectEditPage } from './ObjectEditPage';
import { cloneModules } from './editor-state';
import { stripCatalogOptions } from './io/object-io-serialize';
import { allowAll, fullModulesFixture } from './sections/section-fixture.test-utils';
import type { ObjectWorkspaceResource, WorkspaceModuleId } from '../../services/object-workspace';
import type { ObjectEditorState } from './useObjectEditorState';

const mockPublish = jest.fn();
const mockSetStatus = jest.fn();
const mockSaveModule = jest.fn();
const mockToastSuccess = jest.fn();
const mockInvalidate = jest.fn();
let mockResource: ObjectWorkspaceResource;
let mockStoreUserId = 'publication-iti';

// Keep the real editor state, local draft recovery, validation and save planner.
// Only the network and surrounding presentation are replaced.
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../../hooks/useExplorerQueries', () => ({
  useObjectWorkspaceQuery: () => ({ data: mockResource, isError: false }),
  usePublishObjectWorkspaceMutation: () => ({ mutateAsync: mockPublish }),
  useSetObjectStatusMutation: () => ({ mutateAsync: mockSetStatus, isPending: false }),
  useObjectVersionsQuery: () => ({ data: [] }),
  useRestoreObjectVersionMutation: () => ({}),
  saveWorkspaceModule: (...args: unknown[]) => mockSaveModule(...args),
  invalidateObjectWorkspaceCaches: (...args: unknown[]) => mockInvalidate(...args),
}));
jest.mock('../../services/write-compatibility', () => ({
  readWriteCompatibility: () => Promise.resolve({ compatible: true }),
}));
jest.mock('../../services/moderation', () => ({ submitPendingChange: jest.fn() }));
jest.mock('../../services/notification-delivery', () => ({ pingNotifyDrain: jest.fn() }));
jest.mock('../../store/ui-store', () => ({ useUiStore: () => jest.fn() }));
jest.mock('../../store/session-store', () => ({
  useSessionStore: Object.assign(
    (selector: (state: unknown) => unknown) => selector({ userId: 'publication-iti', langPrefs: ['fr'] }),
    { getState: () => ({ demoMode: false, userId: mockStoreUserId }), subscribe: () => () => {} },
  ),
}));
jest.mock('../../hooks/useToast', () => ({ useToast: () => ({ success: mockToastSuccess }) }));
jest.mock('./useUnsavedDraftGuard', () => ({ useUnsavedDraftGuard: () => ({ confirmLeave: () => true }) }));
jest.mock('./presence/useEditorPresence', () => ({
  useEditorPresence: () => ({ roster: [], peersBySection: {}, broadcastSaved: jest.fn() }),
}));
jest.mock('./sections/section-registry', () => ({
  MODE_ESSENTIAL: new Set(['06']),
  getRegisteredSections: () => [{ num: '06', Component: ({ editor }: { editor: ObjectEditorState }) => <>
    <output data-testid="server-status">{editor.serverStatus}</output>
    <output data-testid="stage-description">{editor.draft.itinerary.stages[0].description}</output>
    <output data-testid="object-status">{editor.draft.generalInfo.status}</output>
  </> }],
}));
jest.mock('./shell/EditorTopbar', () => ({
  EditorTopbar: ({ onPublish, onUnpublish, statusMessage }: { onPublish: () => void; onUnpublish?: () => void; statusMessage?: string | null }) => <>
    {statusMessage && <p>{statusMessage}</p>}
    <button onClick={onPublish}>Publier</button>
    {onUnpublish && <button onClick={onUnpublish}>Dépublier…</button>}
  </>,
}));
jest.mock('./shell/EditorNav', () => ({ EditorNav: () => null }));
jest.mock('./shell/EditorRail', () => ({ EditorRail: () => null }));
jest.mock('./widgets/VersionHistoryModal', () => ({ VersionHistoryModal: () => null }));
jest.mock('./widgets/ImportExportModal', () => ({ ImportExportModal: () => null }));
jest.mock('./widgets/PeerSavedBanner', () => ({ PeerSavedBanner: () => null }));

const nonApplicableModules: WorkspaceModuleId[] = ['rooms', 'meeting-rooms', 'menus', 'activity', 'event'];

beforeEach(() => {
  window.localStorage.clear();
  jest.clearAllMocks();
  mockStoreUserId = 'publication-iti';
  mockPublish.mockResolvedValue(undefined);
  mockSaveModule.mockResolvedValue(undefined);
  const modules = fullModulesFixture();
  modules.generalInfo.status = 'draft';
  modules.publication.status = 'draft';
  for (const key of ['rooms', 'meetingRooms', 'menus', 'activity', 'event'] as const) {
    modules[key].unavailableReason = 'Module non applicable au type ITI (référentiel ref_facet_applicability).';
  }
  mockResource = {
    id: 'ITI1', name: 'Sentier test', type: 'ITI', detail: {} as ObjectWorkspaceResource['detail'],
    modules, permissions: allowAll, nonApplicableModules,
  };
});

function recoverAndRender() {
  const draft = cloneModules(mockResource.modules);
  draft.itinerary.stages[0].description = 'Étape retrouvée dans le brouillon';
  // An old hidden edit is preserved locally, but must not be written onto an ITI.
  draft.rooms.items[0].quantity = '99';
  window.localStorage.setItem('object-editor-draft:publication-iti:ITI1', JSON.stringify({
    schemaVersion: 1, objectId: 'ITI1', baseline: stripCatalogOptions(mockResource.modules), draft: stripCatalogOptions(draft),
  }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const tree = () => <QueryClientProvider client={queryClient}><ObjectEditPage objectId="ITI1" /></QueryClientProvider>;
  const view = render(tree());
  return () => view.rerender(tree());
}

/** Ouvre « Dépublier » sur la fiche témoin publiée, motif saisi, sans confirmer. */
async function openUnpublish() {
  mockSetStatus.mockResolvedValue(undefined);
  mockResource.modules.generalInfo.status = 'published';
  mockResource.modules.publication.status = 'published';
  const rerender = recoverAndRender();
  fireEvent.click(await screen.findByRole('button', { name: 'Dépublier…' }));
  fireEvent.change(screen.getByRole('textbox', { name: /Motif de la dépublication/ }), { target: { value: 'Fermeture annuelle' } });
  return rerender;
}

function expectNoRequest() {
  expect(screen.queryByRole('dialog', { name: 'Dépublier la fiche ?' })).not.toBeInTheDocument();
  expect(mockSetStatus).not.toHaveBeenCalled();
  expect(screen.getByTestId('stage-description')).toHaveTextContent('Étape retrouvée dans le brouillon');
}

it('publishes a recovered itinerary after saving only its real edits, preserving hidden draft data', async () => {
  recoverAndRender();
  await waitFor(() => expect(screen.getByTestId('stage-description')).toHaveTextContent('Étape retrouvée dans le brouillon'));
  fireEvent.click(screen.getByRole('button', { name: 'Publier' }));
  await waitFor(() => expect(mockPublish).toHaveBeenCalledWith(true));
  expect(mockSaveModule).toHaveBeenCalledTimes(1);
  expect(mockSaveModule.mock.calls[0][1]).toMatchObject({ moduleId: 'itinerary', value: { stages: [expect.objectContaining({ description: 'Étape retrouvée dans le brouillon' })] } });
  expect(mockSaveModule.mock.invocationCallOrder[0]).toBeLessThan(mockPublish.mock.invocationCallOrder[0]);
  await waitFor(() => expect(screen.getByTestId('object-status')).toHaveTextContent('published'));
  expect(mockToastSuccess).toHaveBeenCalledWith('Fiche enregistrée et publiée');
  expect(screen.queryByText('Enregistrement incomplet')).not.toBeInTheDocument();
  const stored = JSON.parse(window.localStorage.getItem('object-editor-draft:publication-iti:ITI1')!);
  expect(stored.draft.rooms.items[0].quantity).toBe('99');
});

it('still blocks publication when the applicable itinerary could not be loaded completely', async () => {
  mockResource.modules.itinerary.unavailableReason = 'Les traductions des étapes ne sont pas complètement chargées.';
  recoverAndRender();
  fireEvent.click(screen.getByRole('button', { name: 'Publier' }));
  expect(await screen.findByText(/Les traductions des étapes ne sont pas complètement chargées\./)).toBeInTheDocument();
  expect(mockSaveModule).not.toHaveBeenCalled();
  expect(mockPublish).not.toHaveBeenCalled();
  expect(screen.getByTestId('stage-description')).toHaveTextContent('Étape retrouvée dans le brouillon');
});

it('keeps the recovered itinerary draft when its actual save fails and does not publish', async () => {
  mockSaveModule.mockRejectedValue(new Error('Sauvegarde du parcours impossible.'));
  recoverAndRender();
  fireEvent.click(screen.getByRole('button', { name: 'Publier' }));
  expect(await screen.findByText('Sauvegarde du parcours impossible.')).toBeInTheDocument();
  expect(mockPublish).not.toHaveBeenCalled();
  expect(screen.getByTestId('stage-description')).toHaveTextContent('Étape retrouvée dans le brouillon');
  expect(screen.getByTestId('object-status')).not.toHaveTextContent('published');
});

it('dépublie depuis la barre, après motif, sans enregistrer le brouillon', async () => {
  mockSetStatus.mockResolvedValue(undefined);
  mockResource.modules.generalInfo.status = 'published';
  mockResource.modules.publication.status = 'published';
  recoverAndRender();
  fireEvent.click(await screen.findByRole('button', { name: 'Dépublier…' }));
  expect(screen.getByRole('dialog', { name: 'Dépublier la fiche ?' })).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: /Motif de la dépublication/ }), { target: { value: 'Fermeture annuelle' } });
  fireEvent.click(screen.getByRole('button', { name: 'Dépublier' }));
  await waitFor(() => expect(mockSetStatus).toHaveBeenCalledWith({ status: 'hidden', reason: 'Fermeture annuelle' }));
  await waitFor(() => expect(screen.getByTestId('object-status')).toHaveTextContent('hidden'));
  expect(mockSaveModule).not.toHaveBeenCalled();
});

it('referme la confirmation quand le droit de publication est retiré', async () => {
  const rerender = await openUnpublish();
  // allowAll est un Proxy : le recopier le viderait.
  const permissions = new Proxy(allowAll, { get: (target, key) => key === 'publication'
    ? { ...allowAll.publication, canDirectWrite: false } : Reflect.get(target, key) });
  mockResource = { ...mockResource, permissions };
  rerender();
  expectNoRequest();
});

it('referme la confirmation quand la fiche n’est plus publiée', async () => {
  const rerender = await openUnpublish();
  const { generalInfo, publication } = mockResource.modules;
  mockResource = { ...mockResource, modules: { ...mockResource.modules,
    generalInfo: { ...generalInfo, status: 'archived' }, publication: { ...publication, status: 'archived' } } };
  rerender();
  expectNoRequest();
});

/** Une autre session archive la fiche : la lecture serveur revient avec ce statut, le brouillon reste. */
function archiveElsewhere(rerender: () => void) {
  const { generalInfo, publication } = mockResource.modules;
  mockResource = { ...mockResource, modules: { ...mockResource.modules,
    generalInfo: { ...generalInfo, status: 'archived' }, publication: { ...publication, status: 'archived' } } };
  rerender();
}

it('ne publie plus une fiche archivée ailleurs et garde le brouillon', async () => {
  const rerender = recoverAndRender();
  await waitFor(() => expect(screen.getByTestId('stage-description')).toHaveTextContent('Étape retrouvée dans le brouillon'));
  archiveElsewhere(rerender);
  expect(screen.getByTestId('server-status')).toHaveTextContent('archived');
  expect(screen.getByTestId('object-status')).toHaveTextContent('draft');
  fireEvent.click(screen.getByRole('button', { name: 'Publier' }));
  expect(await screen.findByText(/statut de la fiche a changé ailleurs/i)).toBeInTheDocument();
  expect(mockSaveModule).not.toHaveBeenCalled();
  expect(mockPublish).not.toHaveBeenCalled();
  expect(screen.getByTestId('stage-description')).toHaveTextContent('Étape retrouvée dans le brouillon');
});

it('ne propose plus de dépublier une fiche archivée ailleurs', async () => {
  const rerender = await openUnpublish();
  archiveElsewhere(rerender);
  expectNoRequest();
  expect(screen.queryByRole('button', { name: 'Dépublier…' })).not.toBeInTheDocument();
});

it('revérifie au clic avant d’envoyer quoi que ce soit', async () => {
  await openUnpublish();
  mockStoreUserId = 'autre-compte';
  fireEvent.click(screen.getByRole('button', { name: 'Dépublier' }));
  expectNoRequest();
});
