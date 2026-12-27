import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ObjectEditPage } from './ObjectEditPage';
import { rememberCreationOutcome } from './create/creation-notice';
import { SectionIdentity } from './sections/SectionIdentity';
import type { ObjectEditorState } from './useObjectEditorState';
import { fullModulesFixture, allowAll } from './sections/section-fixture.test-utils';
import { useSessionStore } from '../../store/session-store';
import {
  saveObjectWorkspaceGeneralInfo, saveObjectWorkspaceContacts, saveObjectWorkspaceRooms, saveObjectWorkspaceTaxonomy,
  saveObjectWorkspaceMeetingRooms, saveObjectWorkspacePlaces, type ObjectWorkspaceResource,
} from '../../services/object-workspace';
import { submitPendingChange } from '../../services/moderation';
import { getApiClient } from '../../lib/supabase';
import { galleryBaseline } from '../../services/media-write-contract';
import { downloadTextFile } from './io/object-io-effects';
import { parseImportedObjectJson } from './io/object-io-serialize';
import { loadObjectWorkspace } from '../../hooks/useExplorerQueries';

let mockResource: ObjectWorkspaceResource;
let mockEditor: ObjectEditorState;
let mockShowIdentity = false;
let mockInitialRead: Promise<ObjectWorkspaceResource> | undefined;
const mockPublish = jest.fn();
const mockToast = jest.fn();

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../../lib/supabase', () => ({ getApiClient: jest.fn(() => null), getSupabaseClient: jest.fn(() => null) }));
jest.mock('../../services/object-workspace', () => ({
  ...jest.requireActual('../../services/object-workspace'),
  saveObjectWorkspaceTaxonomy: jest.fn(),
  saveObjectWorkspaceGeneralInfo: jest.fn(), saveObjectWorkspaceContacts: jest.fn(),
  saveObjectWorkspaceRooms: jest.fn(), saveObjectWorkspaceMeetingRooms: jest.fn(), saveObjectWorkspacePlaces: jest.fn(),
}));
jest.mock('../../services/moderation', () => ({ submitPendingChange: jest.fn() }));
jest.mock('../../services/notification-delivery', () => ({ pingNotifyDrain: jest.fn() }));
jest.mock('../../services/write-compatibility', () => ({
  ...jest.requireActual('../../services/write-compatibility'),
  readWriteCompatibility: jest.fn(async () => ({ compatible: true, clientVersion: 2, minimumClientVersion: 2, serverWriteContractVersion: 2 })),
}));
jest.mock('../../hooks/useExplorerQueries', () => {
  const actual = jest.requireActual('../../hooks/useExplorerQueries');
  const { useQuery } = jest.requireActual('@tanstack/react-query');
  return {
    ...actual,
    loadObjectWorkspace: jest.fn(),
    useObjectWorkspaceQuery: (id: string) => useQuery({
      queryKey: ['object-workspace', id], initialData: mockInitialRead ? undefined : mockResource, staleTime: Infinity,
      queryFn: async () => mockInitialRead ?? mockResource,
    }),
    usePublishObjectWorkspaceMutation: () => ({ mutateAsync: mockPublish }),
    useObjectVersionsQuery: () => ({ data: [] }),
  };
});
jest.mock('./io/object-io-effects', () => ({
  ...jest.requireActual('./io/object-io-effects'), downloadTextFile: jest.fn(),
}));
jest.mock('../../hooks/useToast', () => ({ useToast: () => ({ success: mockToast }) }));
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
      {mockShowIdentity && <SectionIdentity editor={editor} permissions={allowAll} archetype="HEB" typeCode="HOT" />}
      <input aria-label="Synthetic name" value={editor.draft.generalInfo.name} onChange={(event) => editor.patchModule('generalInfo', { name: event.target.value })} />
      <select aria-label="Synthetic visibility" value={editor.draft.generalInfo.commercialVisibility} onChange={(event) => editor.patchModule('generalInfo', { commercialVisibility: event.target.value })}>
        <option value="active">Active</option><option value="lapsed">Paused</option><option value="suspended">Hidden</option>
      </select>
      <input aria-label="Synthetic contact" value={editor.draft.contacts.objectItems[0].value} onChange={(event) => editor.replaceModule('contacts', {
        ...editor.draft.contacts, objectItems: [{ ...editor.draft.contacts.objectItems[0], value: event.target.value }],
      })} />
      <output data-testid="baseline-name">{editor.baseline.generalInfo.name}</output>
      <output data-testid="dirty">{String(editor.isDirty)}</output>
    </>;
  },
}] }));
jest.mock('./shell/EditorTopbar', () => ({ EditorTopbar: (props: {
  onSaveDraft: () => void; onPublish: () => void; saving: boolean; savingDraft: boolean; statusMessage: string | null;
  saveFeedback?: string;
}) => <>
  <output data-testid="status-message">{props.statusMessage}</output>
  <output data-testid="save-feedback">{props.saveFeedback}</output>
  <button disabled={props.saving || props.savingDraft} onClick={props.onSaveDraft}>Save</button>
  <button disabled={props.saving || props.savingDraft} onClick={props.onPublish}>Publish</button>
</> }));
jest.mock('./shell/EditorNav', () => ({ EditorNav: () => null }));
jest.mock('./shell/EditorRail', () => ({ EditorRail: () => null }));
jest.mock('../../hooks/useVisitorCompletionModel', () => ({
  useVisitorCompletionModel: () => ({ isV4: false, asOf: undefined }),
}));
jest.mock('./widgets/BlockersModal', () => ({ BlockersModal: (props: { open: boolean; context: string }) => props.open ? <div role="dialog" aria-label={props.context} /> : null }));
jest.mock('./widgets/VersionHistoryModal', () => ({ VersionHistoryModal: () => null }));
jest.mock('./widgets/ImportExportModal', () => ({ ImportExportModal: () => null }));
jest.mock('./widgets/PeerSavedBanner', () => ({ PeerSavedBanner: () => null }));

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return { ...render(<QueryClientProvider client={client}><ObjectEditPage objectId="HOT-ACK" /></QueryClientProvider>), client };
}

beforeEach(() => {
  window.localStorage.clear();
  jest.clearAllMocks();
  jest.mocked(downloadTextFile).mockReset();
  jest.mocked(loadObjectWorkspace).mockReset().mockRejectedValue(new Error('Unexpected server read'));
  mockPublish.mockReset().mockResolvedValue(undefined);
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReset().mockResolvedValue(undefined);
  jest.mocked(saveObjectWorkspaceContacts).mockReset().mockResolvedValue(undefined);
  jest.mocked(saveObjectWorkspaceRooms).mockReset().mockResolvedValue(undefined);
  jest.mocked(saveObjectWorkspaceMeetingRooms).mockReset().mockResolvedValue(undefined);
  jest.mocked(saveObjectWorkspacePlaces).mockReset().mockResolvedValue(undefined);
  jest.mocked(getApiClient).mockReturnValue(null);
  jest.mocked(submitPendingChange).mockReset().mockResolvedValue('synthetic-proposal');
  useSessionStore.setState({ status: 'ready', role: 'tourism_agent', orgId: null, isTestRealm: false,
    demoMode: false, userId: 'save-ack-user', langPrefs: ['fr'] });
  const modules = fullModulesFixture();
  modules.generalInfo.name = 'A';
  modules.generalInfo.status = 'draft';
  modules.contacts.objectItems[0].value = 'contact-a@example.invalid';
  mockResource = { id: 'HOT-ACK', name: 'A', type: 'HOT', detail: {} as ObjectWorkspaceResource['detail'], modules, permissions: allowAll };
});

afterEach(() => { jest.restoreAllMocks(); });

describe('08.1 — avertissement de nature à confirmer', () => {
  const notice = 'Fiche créée. Vérifiez la nature dans Identité.';
  beforeEach(() => {
    mockShowIdentity = true;
    mockResource.modules.taxonomy.domains = [{
      domain: 'taxonomy_hot', label: 'Nature', description: '', objectType: 'HOT', nodes: [],
      assignment: {
        recordId: 'tx1', nodeId: 'n1', code: 'hotel', label: 'Hôtel', description: '', depth: 0,
        path: [{ id: 'n1', code: 'hotel', label: 'Hôtel', description: '', depth: 0 }], updatedAt: '', source: '',
      },
    }];
    rememberCreationOutcome('HOT-ACK', 'nature-unconfirmed');
  });
  afterEach(() => {
    mockShowIdentity = false;
    mockInitialRead = undefined;
    act(() => rememberCreationOutcome('HOT-ACK'));
  });

  it('conserve le message pendant la lecture initiale et sa relance', async () => {
    const first = deferred<ObjectWorkspaceResource>();
    mockInitialRead = first.promise;
    mount();
    expect(screen.getByText(/Chargement de l.éditeur/)).toBeInTheDocument();
    first.reject(new Error('Lecture indisponible'));
    const retry = await screen.findByRole('button', { name: 'Réessayer' });
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    mockInitialRead = undefined;
    fireEvent.click(retry);
    expect(await screen.findByText(notice)).toBeVisible();
    expect(saveObjectWorkspaceTaxonomy).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('retire le message uniquement après confirmation de la correction', async () => {
    const write = deferred<void>();
    jest.mocked(saveObjectWorkspaceTaxonomy).mockReturnValueOnce(write.promise);
    mount();
    const domain = mockEditor.draft.taxonomy.domains[0];
    act(() => mockEditor.replaceModule('taxonomy', {
      ...mockEditor.draft.taxonomy, domains: [{ ...domain, assignment: { ...domain.assignment!, nodeId: 'n2', code: 'hotel_2' } }],
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saveObjectWorkspaceTaxonomy).toHaveBeenCalledTimes(1));
    expect(screen.getByText(notice)).toBeVisible();
    await act(async () => write.resolve());
    await waitFor(() => expect(screen.queryByText(notice)).not.toBeInTheDocument());
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('survit au remontage et à une nature existante, rejoint Identité sans écrire et se masque', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = <StrictMode><QueryClientProvider client={client}><ObjectEditPage objectId="HOT-ACK" /></QueryClientProvider></StrictMode>;
    const first = render(page);
    expect(await screen.findAllByText(notice)).toHaveLength(1);
    expect(screen.getByText(notice)).toHaveAttribute('aria-live', 'polite');
    first.unmount();
    render(page);
    expect(await screen.findByText(notice)).toHaveAttribute('role', 'status');
    expect(screen.getByText(notice)).toHaveAttribute('aria-live', 'off');
    const section = document.getElementById('section-01')!;
    section.scrollIntoView = jest.fn();
    fireEvent.click(screen.getByRole('button', { name: 'Aller à Identité' }));
    expect(section.scrollIntoView).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('button', { name: /Modifier la nature/ })).toHaveFocus());
    fireEvent.click(screen.getByRole('button', { name: 'Masquer cet avertissement' }));
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    expect(mockPublish).not.toHaveBeenCalled();
    expect(submitPendingChange).not.toHaveBeenCalled();
    expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
    expect(mockEditor.isDirty).toBe(false);
  });

  it.each([{ userId: 'other' }, { orgId: 'other' }, { isTestRealm: true }, { status: 'guest' as const }])(
    'ne restitue pas le message après une transition de session %p', (state) => {
      const current = useSessionStore.getState();
      act(() => { useSessionStore.setState(state); useSessionStore.setState(current); });
      mount();
      expect(screen.queryByText(notice)).not.toBeInTheDocument();
    },
  );

  it('ne transmet jamais le message à la fiche suivante', () => {
    mockResource = { ...mockResource, id: 'HOT-NEXT' };
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><ObjectEditPage objectId="HOT-NEXT" /></QueryClientProvider>);
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });
});

function failDraftStorage() {
  return jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('unavailable', 'QuotaExceededError');
  });
}

it('exports the latest draft as reimportable JSON without acknowledging it or accessing server/storage', () => {
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  const previousRecovery = window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK');
  const write = failDraftStorage();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  const reads = jest.spyOn(Storage.prototype, 'getItem');
  const removes = jest.spyOn(Storage.prototype, 'removeItem');
  const writesBefore = write.mock.calls.length;
  const baseline = mockEditor.baseline;
  const warning = screen.getByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Exporter le brouillon JSON' }));
  expect(downloadTextFile).toHaveBeenCalledTimes(1);
  const [filename, mime, raw] = jest.mocked(downloadTextFile).mock.calls[0];
  expect(filename).toBe('HOT-ACK-brouillon.json');
  expect(mime).toBe('application/json');
  const envelope = JSON.parse(raw);
  expect(envelope).toMatchObject({ format: 'bertel-object', version: 2, objectId: 'HOT-ACK', type: 'HOT' });
  expect(envelope.modules.generalInfo.name).toBe('C');
  expect(mockEditor.draft.contacts.kindOptions.length).toBeGreaterThan(0);
  expect(envelope.modules.contacts.kindOptions).toEqual([]);
  expect(envelope).not.toHaveProperty('baseline');
  expect(raw).not.toContain('save-ack-user');
  const imported = parseImportedObjectJson(raw);
  expect(imported.ok).toBe(true);
  if (imported.ok) expect(imported.modules.generalInfo?.name).toBe('C');
  expect(reads).not.toHaveBeenCalled();
  expect(removes).not.toHaveBeenCalled();
  expect(write).toHaveBeenCalledTimes(writesBefore);
  expect(loadObjectWorkspace).not.toHaveBeenCalled();
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
  expect(mockEditor.baseline).toBe(baseline);
  expect(mockEditor.isDirty).toBe(true);
  expect(screen.getByRole('alert')).toBe(warning);
  expect(screen.getByLabelText('Synthetic name')).toHaveValue('C');
  reads.mockRestore();
  expect(window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK')).toBe(previousRecovery);
  write.mockRestore();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'D' } });
  expect(screen.queryByText('Brouillon local indisponible')).not.toBeInTheDocument();
});

it('exports retained C while a restored baseline B still requires an explicit conflict choice', () => {
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  failDraftStorage();
  const restored = fullModulesFixture();
  restored.generalInfo.name = 'B';
  act(() => mockEditor.adoptRestoredModules(restored));
  const baseline = mockEditor.baseline;
  const conflicts = [...mockEditor.recoveryConflicts];
  expect(conflicts).toContain('generalInfo.name');
  fireEvent.click(screen.getByRole('button', { name: 'Exporter le brouillon JSON' }));
  expect(JSON.parse(jest.mocked(downloadTextFile).mock.calls[0][2]).modules.generalInfo.name).toBe('C');
  expect(mockEditor.baseline).toBe(baseline);
  expect(mockEditor.baseline.generalInfo.name).toBe('B');
  expect(mockEditor.recoveryConflicts).toEqual(conflicts);
  expect(mockEditor.isDirty).toBe(true);
  expect(screen.getByRole('button', { name: 'Garder mes modifications' })).toBeInTheDocument();
  expect(screen.getByText('Brouillon local indisponible')).toBeInTheDocument();
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
});

it('keeps the current-draft export reachable after a background workspace read fails, with editing still blocked', async () => {
  const view = mount();
  failDraftStorage();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C — retained during read failure' } });
  const baseline = mockEditor.baseline;
  await act(async () => {
    view.client.getQueryCache().find({ queryKey: ['object-workspace', 'HOT-ACK'], exact: true })!.setState({
      status: 'error', error: new Error('Synthetic workspace verification failure'), fetchStatus: 'idle',
    });
  });
  await screen.findByText('Synthetic workspace verification failure');
  const button = screen.getByRole('button', { name: 'Exporter le brouillon JSON' });
  expect(button.closest('[inert]')).toBeNull();
  expect(screen.getByLabelText('Synthetic name').closest('[inert]')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Save' }).closest('[inert]')).not.toBeNull();
  fireEvent.click(button);
  expect(JSON.parse(jest.mocked(downloadTextFile).mock.calls[0][2]).modules.generalInfo.name).toBe('C — retained during read failure');
  expect(mockEditor.baseline).toBe(baseline);
  expect(mockEditor.isDirty).toBe(true);
  expect(screen.getByText('Brouillon local indisponible')).toBeInTheDocument();
  expect(loadObjectWorkspace).not.toHaveBeenCalled();
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
});

it.each([null, 'another-account'])('does not export an old account when the session changes during the click to %s', (userId) => {
  mount();
  failDraftStorage();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'Private C' } });
  const button = screen.getByRole('button', { name: 'Exporter le brouillon JSON' });
  const changeAccount = () => { useSessionStore.setState({ userId }); };
  document.addEventListener('click', changeAccount, { capture: true, once: true });
  fireEvent.click(button);
  document.removeEventListener('click', changeAccount, true);
  expect(downloadTextFile).not.toHaveBeenCalled();
  expect(loadObjectWorkspace).not.toHaveBeenCalled();
});

it.each([{ orgId: 'another-org' }, { isTestRealm: true }, { role: null }, { status: 'guest' as const }])(
  'does not export the previous context when its observable session scope changes during the click: %j', (patch) => {
    mount();
    failDraftStorage();
    fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'Private C' } });
    const button = screen.getByRole('button', { name: 'Exporter le brouillon JSON' });
    const changeScope = () => { useSessionStore.setState(patch); };
    document.addEventListener('click', changeScope, { capture: true, once: true });
    fireEvent.click(button);
    document.removeEventListener('click', changeScope, true);
    expect(downloadTextFile).not.toHaveBeenCalled();
  },
);

it('does not export mismatched resource data under the displayed object filename', () => {
  mockResource = { ...mockResource, id: 'OTHER-OBJECT' };
  mount();
  failDraftStorage();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  const button = screen.getByRole('button', { name: 'Exporter le brouillon JSON' });
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(downloadTextFile).not.toHaveBeenCalled();
});

it('keeps the warning and edits after a failed download and can retry with the newest text', () => {
  mount();
  failDraftStorage();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  jest.mocked(downloadTextFile).mockImplementationOnce(() => { throw new Error('Synthetic download failure'); });
  fireEvent.click(screen.getByRole('button', { name: 'Exporter le brouillon JSON' }));
  expect(screen.getByText('Brouillon local indisponible')).toBeInTheDocument();
  expect(mockEditor.isDirty).toBe(true);
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'D' } });
  fireEvent.click(screen.getByRole('button', { name: 'Exporter le brouillon JSON' }));
  expect(downloadTextFile).toHaveBeenCalledTimes(2);
  expect(JSON.parse(jest.mocked(downloadTextFile).mock.calls[1][2]).modules.generalInfo.name).toBe('D');
  expect(screen.getByText('Brouillon local indisponible')).toBeInTheDocument();
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
});

it.each(['QuotaExceededError', 'SecurityError'])('keeps the durable local-draft warning, typing and real Save available after %s', async (errorName) => {
  const pending = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(pending.promise);
  mount();
  expect(screen.queryByText('Brouillon local indisponible')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  const previousRecovery = window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK');
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('unavailable', errorName); });
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  const warning = screen.getByRole('alert');
  expect(warning).toHaveTextContent('Brouillon local indisponible — Vos modifications restent dans cet onglet. Enregistrez ou exportez-les avant de fermer.');
  expect(screen.getByLabelText('Synthetic name')).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  expect(mockEditor.isDirty).toBe(true);
  expect(window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK')).toBe(previousRecovery);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledWith('HOT-ACK', expect.objectContaining({ name: 'C' }), { name: expect.any(String) }));
  expect(screen.getByRole('alert')).toBe(warning);
  expect(screen.getByLabelText('Synthetic name')).toHaveValue('C');
  await act(async () => { pending.resolve(); });
  await waitFor(() => expect(screen.queryByText('Brouillon local indisponible')).not.toBeInTheDocument());
  expect(mockEditor.isDirty).toBe(false);
  expect(screen.getByLabelText('Synthetic name')).toHaveValue('C');
  expect(window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK')).toBeNull();
});

it('the real page saves B while C stays editable, dirty and recoverable, then the next save sends C', async () => {
  const first = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(first.promise);
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  expect(jest.mocked(saveObjectWorkspaceGeneralInfo).mock.calls[0][1].name).toBe('B');
  expect(screen.getByLabelText('Synthetic name')).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  await act(async () => { first.resolve(); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(mockEditor.baseline.generalInfo.name).toBe('B');
  expect(mockEditor.draft.generalInfo.name).toBe('C');
  expect(mockEditor.isDirty).toBe(true);
  const stored = JSON.parse(window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK')!);
  expect(stored.baseline.generalInfo.name).toBe('B');
  expect(stored.draft.generalInfo.name).toBe('C');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(mockEditor.isDirty).toBe(false));
  expect(jest.mocked(saveObjectWorkspaceGeneralInfo).mock.calls[1][1].name).toBe('C');
  expect(window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK')).toBeNull();
});

it('partial success acknowledges only the successful sent module, preserving both later edits and failed sections', async () => {
  const first = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(first.promise);
  jest.mocked(saveObjectWorkspaceContacts).mockRejectedValueOnce(new Error('Synthetic contact failure'));
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.change(screen.getByLabelText('Synthetic contact'), { target: { value: 'contact-b@example.invalid' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveObjectWorkspaceContacts).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  fireEvent.change(screen.getByLabelText('Synthetic contact'), { target: { value: 'contact-c@example.invalid' } });
  await act(async () => { first.resolve(); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(mockEditor.baseline.generalInfo.name).toBe('B');
  expect(mockEditor.baseline.contacts.objectItems[0].value).toBe('contact-a@example.invalid');
  expect(mockEditor.draft.contacts.objectItems[0].value).toBe('contact-c@example.invalid');
  expect(mockEditor.dirtySections).toMatchObject({ 'general-info': true, contacts: true });
});

it('a settled contributor proposal acknowledges its submitted B while later C remains a new proposal draft', async () => {
  const first = deferred<string>();
  jest.mocked(submitPendingChange).mockReturnValueOnce(first.promise);
  mockResource.permissions = { generalInfo: { canDirectWrite: false }, publication: { canDirectWrite: false } } as never;
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(submitPendingChange).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  await act(async () => { first.resolve('synthetic-first'); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(jest.mocked(submitPendingChange).mock.calls[0][0].payload).toMatchObject({ name: 'B' });
  expect(mockEditor.baseline.generalInfo.name).toBe('B');
  expect(mockEditor.draft.generalInfo.name).toBe('C');
  expect(mockEditor.isDirty).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(submitPendingChange).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(mockEditor.isDirty).toBe(false));
  expect(jest.mocked(submitPendingChange).mock.calls[1][0].metadata).toMatchObject({ before: expect.stringContaining('"name":"B"'), after: expect.stringContaining('"name":"C"') });
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
});

it('the real proposal RPC receives visibility B; its success neither acknowledges later C nor a failed identity proposal', async () => {
  const first = deferred<string>();
  const rpc = jest.fn(() => first.promise.then((data) => ({ data, error: null })));
  jest.mocked(getApiClient).mockReturnValue({ schema: () => ({ rpc }) } as never);
  const realSubmit = jest.requireActual('../../services/moderation').submitPendingChange as typeof submitPendingChange;
  jest.mocked(submitPendingChange).mockImplementation((input) => input.metadata?.section === 'publication'
    ? realSubmit(input) : Promise.reject(new Error('Synthetic identity failure')));
  mockResource.permissions = { generalInfo: { canDirectWrite: false }, publication: { canDirectWrite: false } } as never;
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.change(screen.getByLabelText('Synthetic visibility'), { target: { value: 'lapsed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  expect(rpc).toHaveBeenCalledWith('submit_pending_change', expect.objectContaining({
    p_payload: { commercialVisibility: 'lapsed' },
    p_metadata: expect.objectContaining({ section: 'publication', rpc: null, manual_apply: true,
      before: '{"commercialVisibility":"active"}', after: '{"commercialVisibility":"lapsed"}' }),
  }));
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  fireEvent.change(screen.getByLabelText('Synthetic visibility'), { target: { value: 'suspended' } });
  await act(async () => { first.resolve('synthetic-proposal'); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(mockEditor.baseline.generalInfo).toMatchObject({ name: 'A', commercialVisibility: 'lapsed' });
  expect(mockEditor.draft.generalInfo).toMatchObject({ name: 'C', commercialVisibility: 'suspended' });
  expect(mockEditor.dirtySections).toMatchObject({ 'general-info': true, publication: true });
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
});

it('compte les 1,2 s de « Enregistré » à partir de l’image qui l’affiche', async () => {
  jest.useFakeTimers();
  try {
    const frames: FrameRequestCallback[] = [];
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame));
    mount();
    fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByTestId('save-feedback')).toHaveTextContent('success'));
    // Tant que l'écran n'a rien affiché (rendu lent de l'éditeur), le délai ne court pas.
    act(() => { jest.advanceTimersByTime(5000); });
    expect(screen.getByTestId('save-feedback')).toHaveTextContent('success');
    act(() => { frames.splice(0).forEach((frame) => frame(performance.now())); });
    act(() => { jest.advanceTimersByTime(1199); });
    expect(screen.getByTestId('save-feedback')).toHaveTextContent('success');
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.getByTestId('save-feedback')).toHaveTextContent('idle');
  } finally {
    jest.useRealTimers();
  }
});

it('a failed save leaves its baseline and recoverable draft intact', async () => {
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockRejectedValueOnce(new Error('Synthetic save failure'));
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(mockEditor.baseline.generalInfo.name).toBe('A');
  expect(mockEditor.draft.generalInfo.name).toBe('B');
  expect(mockEditor.isDirty).toBe(true);
  expect(window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK')).not.toBeNull();
});

it.each([
  ['rooms', saveObjectWorkspaceRooms, 'knownRoomIds'],
  ['meetingRooms', saveObjectWorkspaceMeetingRooms, 'knownRoomIds'],
  ['places', saveObjectWorkspacePlaces, 'knownPlaceIds'],
] as const)('the page preserves an in-flight deletion and addition in %s without inventing persisted children', async (key, service, knownKey) => {
  const template = mockResource.modules[key].items[0];
  mockResource.modules = { ...mockResource.modules, [key]: { ...mockResource.modules[key], items: [], [knownKey]: [] } };
  const first = deferred();
  jest.mocked(service).mockReturnValueOnce(first.promise);
  const idB = '00000000-0000-4000-a000-00000000b001';
  const idC = '00000000-0000-4000-a000-00000000c001';
  const row = (id: string) => ({ ...template, uid: id, recordId: key === 'meetingRooms' ? null : id, isNew: true, name: id, label: id });
  mount();
  act(() => mockEditor.replaceModule(key, { ...mockEditor.draft[key], items: [row(idB)] } as never));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(service).toHaveBeenCalledTimes(1));
  act(() => mockEditor.replaceModule(key, { ...mockEditor.draft[key], items: [row(idC)] } as never));
  await act(async () => { first.resolve(); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(mockEditor.baseline[key].items).toHaveLength(1);
  expect(mockEditor.baseline[key].items[0]).toMatchObject({ recordId: idB });
  expect(mockEditor.draft[key].items).toHaveLength(1);
  expect(mockEditor.draft[key].items[0]).toMatchObject({ isNew: true, name: idC });
  expect(mockEditor.draft[key]).toHaveProperty(knownKey, [idB]);
  expect(mockEditor.isDirty).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(service).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(mockEditor.isDirty).toBe(false));
  const secondInput = jest.mocked(service).mock.calls[1][1];
  expect(secondInput).toHaveProperty(knownKey, [idB]);
  expect(secondInput.items).toHaveLength(1);
  expect(secondInput.items[0]).toMatchObject({ name: idC });
});

it('a lost gallery response retains the exact request and created UUID for the page retry', async () => {
  const media = mockResource.modules.media;
  const template = media.objectItems[0];
  const typeId = '00000000-0000-4000-a000-00000000a001';
  const empty = { ...media, objectItems: [], placeItems: [], typeOptions: [{ id: typeId, code: 'photo', label: 'Photo' }] };
  mockResource.modules.media = { ...empty, galleryWriteBaseline: galleryBaseline(empty, []) };
  const requests: Array<{ request_id: string; rows: Array<{ id: string; changes: Record<string, unknown> }> }> = [];
  const rpc = jest.fn(async (name: string, args: { p_payload: typeof requests[number] }) => {
    expect(name).toBe('save_object_gallery');
    requests.push(JSON.parse(JSON.stringify(args.p_payload)));
    if (requests.length === 1) throw Object.assign(new Error('Synthetic lost response'), { code: 'FETCH_ERROR' });
    const row = args.p_payload.rows[0];
    return { data: { success: true, snapshot: [{ ...row.changes, id: row.id, object_id: 'HOT-ACK', place_id: null, updated_at: '2099-01-01T00:00:00Z', extra: {} }] }, error: null };
  });
  jest.mocked(getApiClient).mockReturnValue({ schema: () => ({ rpc }) } as never);
  mount();
  act(() => mockEditor.replaceModule('media', {
    ...mockEditor.draft.media,
    objectItems: [{ ...template, id: 'temporary-photo', scope: 'object', placeId: null, typeId, typeCode: 'photo', title: 'Synthetic photo', isMain: true, isPublished: true }],
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(mockEditor.isDirty).toBe(true);
  expect(mockEditor.draft.media.galleryWriteBaseline?.createdIds['temporary-photo']).toBe(requests[0].rows[0].id);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(mockEditor.isDirty).toBe(false));
  expect(requests[1]).toEqual(requests[0]);
  expect(mockEditor.draft.media.objectItems[0].id).toBe(requests[0].rows[0].id);
  expect(window.localStorage.getItem('workspace-gallery-request:save-ack-user:HOT-ACK')).toBeNull();
});

it.each(['same module', 'another module'])('publication stops before dispatch when C is typed during saving B (%s)', async (edit) => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  expect(jest.mocked(saveObjectWorkspaceGeneralInfo).mock.calls[0][1].name).toBe('B');
  if (edit === 'same module') fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  else fireEvent.change(screen.getByLabelText('Synthetic contact'), { target: { value: 'contact-c@example.invalid' } });
  await act(async () => { saving.resolve(); });
  await waitFor(() => expect(mockEditor.baseline.generalInfo.name).toBe('B'));
  expect(mockPublish).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: 'publish-deferred' })).toBeInTheDocument();
  expect(mockEditor.isDirty).toBe(true);
  expect(mockEditor.draft.generalInfo.status).toBe('draft');
  expect(mockToast).not.toHaveBeenCalled();
  const stored = JSON.parse(window.localStorage.getItem('object-editor-draft:save-ack-user:HOT-ACK')!);
  expect(stored.baseline.generalInfo.name).toBe('B');
  if (edit === 'same module') expect(stored.draft.generalInfo.name).toBe('C');
  else expect(stored.draft.contacts.objectItems[0].value).toBe('contact-c@example.invalid');
});

it('publication sends after saving B when no later content edit was made', async () => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  await act(async () => { saving.resolve(); });
  await waitFor(() => expect(mockPublish).toHaveBeenCalledWith(true));
  expect(mockEditor.baseline.generalInfo.name).toBe('B');
  expect(mockEditor.draft.generalInfo.status).toBe('published');
  expect(mockEditor.isDirty).toBe(false);
  expect(screen.queryByRole('dialog', { name: 'publish-deferred' })).not.toBeInTheDocument();
});

it('a refreshed gallery CAS baseline and description-language navigation do not postpone publication', async () => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  act(() => {
    mockEditor.mergeSavedModule('media', (media) => ({ ...media, galleryWriteBaseline: galleryBaseline(media, []) }));
    mockEditor.patchModule('descriptions', { activeLanguage: 'en' });
  });
  await act(async () => { saving.resolve(); });
  await waitFor(() => expect(mockPublish).toHaveBeenCalledWith(true));
  expect(mockEditor.draft.descriptions.activeLanguage).toBe('en');
  expect(screen.queryByRole('dialog', { name: 'publish-deferred' })).not.toBeInTheDocument();
});

it('C typed after publication was dispatched stays dirty without claiming that the sent B was cancelled', async () => {
  const publishing = deferred();
  mockPublish.mockReturnValueOnce(publishing.promise);
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(mockPublish).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'C' } });
  await act(async () => { publishing.resolve(); });
  await waitFor(() => expect(mockEditor.draft.generalInfo.status).toBe('published'));
  expect(mockEditor.baseline.generalInfo.name).toBe('B');
  expect(mockEditor.draft.generalInfo.name).toBe('C');
  expect(mockEditor.isDirty).toBe(true);
  expect(screen.queryByRole('dialog', { name: 'publish-deferred' })).not.toBeInTheDocument();
});

it.each([
  ['rooms', saveObjectWorkspaceRooms, 'knownRoomIds'],
  ['meetingRooms', saveObjectWorkspaceMeetingRooms, 'knownRoomIds'],
  ['places', saveObjectWorkspacePlaces, 'knownPlaceIds'],
] as const)('canonical acknowledgement of new %s children does not postpone publication', async (key, service, knownKey) => {
  const template = mockResource.modules[key].items[0];
  mockResource.modules = { ...mockResource.modules, [key]: { ...mockResource.modules[key], items: [], [knownKey]: [] } };
  const saving = deferred();
  jest.mocked(service).mockReturnValueOnce(saving.promise);
  const id = '00000000-0000-4000-a000-00000000b001';
  mount();
  act(() => mockEditor.replaceModule(key, { ...mockEditor.draft[key], items: [{
    ...template, uid: id, recordId: key === 'meetingRooms' ? null : id, isNew: true, name: 'Sent child', label: 'Sent child',
  }] } as never));
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(service).toHaveBeenCalledTimes(1));
  await act(async () => { saving.resolve(); });
  await waitFor(() => expect(mockPublish).toHaveBeenCalledWith(true));
  expect(mockEditor.baseline[key].items[0]).toMatchObject({ recordId: id, isNew: false });
  expect(mockEditor.isDirty).toBe(false);
  expect(screen.queryByRole('dialog', { name: 'publish-deferred' })).not.toBeInTheDocument();
});

it('a save settled after the editor unmounts cannot dispatch publication', async () => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  const view = mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  view.unmount();
  await act(async () => { saving.resolve(); });
  expect(mockPublish).not.toHaveBeenCalled();
  expect(mockToast).not.toHaveBeenCalled();
});

it('a save settled after another object mounts cannot publish the old object', async () => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  const view = mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  mockResource = { ...mockResource, id: 'OTHER-ACK', modules: fullModulesFixture() };
  view.rerender(<QueryClientProvider client={view.client}><ObjectEditPage objectId="OTHER-ACK" /></QueryClientProvider>);
  await waitFor(() => expect(mockEditor.objectId).toBe('OTHER-ACK'));
  await act(async () => { saving.resolve(); });
  expect(mockPublish).not.toHaveBeenCalled();
  expect(mockToast).not.toHaveBeenCalled();
  expect(mockEditor.objectId).toBe('OTHER-ACK');
  expect(screen.queryByRole('dialog', { name: 'publish-deferred' })).not.toBeInTheDocument();
});

it('a save settled after an account change neither publishes nor reports an edit to the new account', async () => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  act(() => useSessionStore.setState({ userId: 'other-save-ack-user' }));
  await waitFor(() => expect(mockEditor.draft.generalInfo.name).toBe('A'));
  await act(async () => { saving.resolve(); });
  expect(mockPublish).not.toHaveBeenCalled();
  expect(mockToast).not.toHaveBeenCalled();
  expect(mockEditor.draft.generalInfo.status).toBe('draft');
  expect(screen.queryByRole('dialog', { name: 'publish-deferred' })).not.toBeInTheDocument();
});

it('account A to B to A invalidates the old save but permits a fresh publish attempt', async () => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  act(() => {
    useSessionStore.setState({ userId: 'other-save-ack-user' });
    useSessionStore.setState({ userId: 'save-ack-user' });
  });
  await act(async () => { saving.resolve(); });
  expect(mockPublish).not.toHaveBeenCalled();
  expect(mockToast).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(mockPublish).toHaveBeenCalledWith(true));
});

it.each(['account', 'object'])('a stale preliminary save failure does not expose its status message after an %s change', async (change) => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  const view = mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  if (change === 'account') {
    act(() => useSessionStore.setState({ userId: 'other-save-ack-user' }));
    await waitFor(() => expect(mockEditor.draft.generalInfo.name).toBe('A'));
  } else {
    mockResource = { ...mockResource, id: 'OTHER-ACK', modules: fullModulesFixture() };
    view.rerender(<QueryClientProvider client={view.client}><ObjectEditPage objectId="OTHER-ACK" /></QueryClientProvider>);
    await waitFor(() => expect(mockEditor.objectId).toBe('OTHER-ACK'));
  }
  await act(async () => { saving.reject(new Error('Synthetic expired preliminary save failure')); });
  expect(screen.getByTestId('status-message')).toBeEmptyDOMElement();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(mockPublish).not.toHaveBeenCalled();
  expect(mockToast).not.toHaveBeenCalled();
});

it('a preliminary save failure in the current scope still reports its error and prevents publication', async () => {
  const saving = deferred();
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockReturnValueOnce(saving.promise);
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  await act(async () => { saving.reject(new Error('Synthetic current preliminary save failure')); });
  expect(screen.getByTestId('status-message')).toHaveTextContent('Synthetic current preliminary save failure');
  expect(screen.getByRole('dialog', { name: 'save' })).toBeInTheDocument();
  expect(mockPublish).not.toHaveBeenCalled();
  expect(mockEditor.draft.generalInfo.name).toBe('B');
  expect(mockEditor.isDirty).toBe(true);
});

it('keeps denied visibility pending when an authorized name succeeds', async () => {
  mockResource.permissions = {
    generalInfo: { canDirectWrite: true }, publication: { canDirectWrite: false, canPrepareProposal: false },
  } as never;
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.change(screen.getByLabelText('Synthetic visibility'), { target: { value: 'lapsed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockEditor.baseline.generalInfo.name).toBe('B'));
  expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1);
  expect(jest.mocked(saveObjectWorkspaceGeneralInfo).mock.calls[0][2]).toEqual({ name: 'A' });
  expect(mockEditor.baseline.generalInfo.commercialVisibility).toBe('active');
  expect(mockEditor.dirtySections).toMatchObject({ 'general-info': false, publication: true });
});

it('shares one writer for both authorized settings and keeps both pending on failure', async () => {
  jest.mocked(saveObjectWorkspaceGeneralInfo).mockRejectedValueOnce(new Error('No matching row'));
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.change(screen.getByLabelText('Synthetic visibility'), { target: { value: 'suspended' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveObjectWorkspaceGeneralInfo).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(jest.mocked(saveObjectWorkspaceGeneralInfo).mock.calls[0][2]).toEqual({ name: 'A', commercialVisibility: 'active' });
  expect(mockEditor.baseline.generalInfo).toMatchObject({ name: 'A', commercialVisibility: 'active' });
  expect(mockEditor.dirtySections).toMatchObject({ 'general-info': true, publication: true });
});

it('a submitted name does not acknowledge the failed visibility proposal', async () => {
  mockResource.permissions = { generalInfo: { canDirectWrite: false }, publication: { canDirectWrite: false } } as never;
  jest.mocked(submitPendingChange).mockImplementation((input) => input.metadata?.section === 'publication'
    ? Promise.reject(new Error('Synthetic visibility failure')) : Promise.resolve('submitted'));
  mount();
  fireEvent.change(screen.getByLabelText('Synthetic name'), { target: { value: 'B' } });
  fireEvent.change(screen.getByLabelText('Synthetic visibility'), { target: { value: 'lapsed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockEditor.baseline.generalInfo.name).toBe('B'));
  expect(submitPendingChange).toHaveBeenCalledTimes(2);
  expect(saveObjectWorkspaceGeneralInfo).not.toHaveBeenCalled();
  expect(mockEditor.baseline.generalInfo.commercialVisibility).toBe('active');
  expect(mockEditor.dirtySections).toMatchObject({ 'general-info': false, publication: true });
});
