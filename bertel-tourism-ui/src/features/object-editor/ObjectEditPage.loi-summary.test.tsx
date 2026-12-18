import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ObjectEditPage } from './ObjectEditPage';
import { useSessionStore } from '../../store/session-store';
import { getApiClient, getSupabaseClient } from '../../lib/supabase';
import { saveObjectWorkspaceMeetingRooms } from '../../services/object-workspace';
import { submitPendingChange } from '../../services/moderation';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../../lib/supabase', () => ({ getApiClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('../../services/object-workspace', () => ({
  ...jest.requireActual('../../services/object-workspace'), saveObjectWorkspaceMeetingRooms: jest.fn(),
}));
jest.mock('../../services/moderation', () => ({ submitPendingChange: jest.fn() }));
jest.mock('../../services/notification-delivery', () => ({ pingNotifyDrain: jest.fn() }));
jest.mock('./presence/useEditorPresence', () => ({ useEditorPresence: () => ({
  roster: [], peersBySection: {}, savedNotice: null, broadcastSaved: jest.fn(), dismissSavedNotice: jest.fn(),
}) }));
jest.mock('../../hooks/useVisitorCompletionModel', () => ({ useVisitorCompletionModel: () => ({ isV4: false }) }));
jest.mock('./sections/section-registry', () => ({
  MODE_ESSENTIAL: new Set(['06']),
  getRegisteredSections: () => jest.requireActual('./sections/section-registry').getRegisteredSections('VIS')
    .filter((item: { num: string }) => item.num === '06'),
}));
jest.mock('./shell/EditorTopbar', () => ({ EditorTopbar: () => null }));
jest.mock('./shell/EditorNav', () => ({ EditorNav: () => null }));
jest.mock('./shell/EditorRail', () => ({ EditorRail: () => null }));
jest.mock('./widgets/VersionHistoryModal', () => ({ VersionHistoryModal: () => null }));
jest.mock('./widgets/ImportExportModal', () => ({ ImportExportModal: () => null }));
jest.mock('./widgets/PeerSavedBanner', () => ({ PeerSavedBanner: () => null }));

const catalogKey = ['reference-catalogs', 2, '101'];
const key = ['object-workspace', 'test', ['fr'], '101'];
const facet = { facet_table: 'object_meeting_room', object_type: 'LOI' };
const rows = [{ id: 'a', name: 'Salle A', cap_theatre: 40, area_m2: 50 }, { id: 'b', name: 'Salle B', cap_theatre: 20 }];
const probes = { owner: false, publish: false, private_notes: false, crm: false, legal: false, org_admin: false, platform_superuser: false };

async function mount(mode = 'reader') {
  useSessionStore.setState({
    role: 'tourism_agent', status: 'ready', langPrefs: ['fr'], userId: 'reader', demoMode: false,
    authAuthority: { userId: 'reader', hydrated: true, epoch: 1 },
  });
  const calls: string[] = [];
  const source = { denied: mode === 'denied', rooms: mode === 'empty' ? [] : rows };
  const from = (table: string) => {
    calls.push(table);
    const chain = {
      select: () => chain, eq: () => chain, in: () => chain, order: () => chain, is: () => chain,
      limit: () => chain, maybeSingle: () => chain, or: () => chain, not: () => chain, neq: () => chain,
      then(resolve: (result: unknown) => void) {
        const denied = (table === 'object_meeting_room' && source.denied)
          || (table === 'meeting_room_equipment' && mode === 'links denied');
        resolve(denied ? { data: null, error: { message: 'denied' } }
          : { data: table === 'object_meeting_room' ? source.rooms : [], error: null });
      },
    };
    return chain;
  };
  const rpc = async (name: string) => {
    calls.push(name);
    if (name === 'thesaurus_generation') return { data: '101', error: null };
    if (name === 'get_object_workspace_permissions') return {
      data: { ...probes, canonical: mode === 'writer', enrichment: mode !== 'writer' }, error: null,
    };
    return { data: [], error: null };
  };
  const backend = { from, schema: () => ({ rpc, from }) };
  jest.mocked(getApiClient).mockReturnValue(backend as never);
  jest.mocked(getSupabaseClient).mockReturnValue(backend as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['thesaurus-generation'], '101');
  client.setQueryData(catalogKey, {
    vocabularyRelease: 101, refCodeByDomain: {},
    tables: { ref_facet_applicability: mode === 'missing' ? [] : mode === 'duplicate' ? [facet, facet] : [facet] },
    failedTables: mode === 'failed' ? ['ref_facet_applicability'] : [],
  });
  client.setQueryData(['object-detail', 'test', ['fr'], '101'], {
    id: 'test', name: 'Test', type: mode === 'other' ? 'PNA' : 'LOI', raw: { meeting_rooms: source.rooms },
  });
  render(<QueryClientProvider client={client}><ObjectEditPage objectId="test" /></QueryClientProvider>);
  await screen.findByText('Visite & médiation');
  expect(client.getQueryState(key)?.status).toBe('success');
  expect(calls.filter(t => t === 'object_meeting_room')).toHaveLength(1);
  return { client, source, calls };
}

afterEach(() => {
  expect(saveObjectWorkspaceMeetingRooms).not.toHaveBeenCalled();
  expect(submitPendingChange).not.toHaveBeenCalled();
});

function absent() {
  expect(screen.queryByText('Salle A')).toBeNull();
  expect(screen.queryByText('Salle B')).toBeNull();
  expect(screen.queryByText('Salles séminaire & événementiel')).toBeNull();
}

test.each(['reader', 'writer'])('LOI lecture seule avec profil %s', async mode => {
  const { calls } = await mount(mode);
  expect(screen.getByText('Salle A')).toBeVisible();
  expect(screen.getByText('Salle B')).toBeVisible();
  expect(screen.getByText('50 m²')).toBeVisible();
  expect(document.querySelector('.loi-meeting-summary :is(input, button, select)')).toBeNull();
  expect(calls.filter(t => t === 'meeting_room_equipment')).toHaveLength(1);
});

test.each(['denied', 'links denied', 'empty', 'missing', 'duplicate', 'failed', 'other'])('aucun résumé si %s', async mode => {
  await mount(mode);
  absent();
});

test.each(['actor', 'catalog', 'manual', 'eviction', 'invalidate', 'denied', 'replaced'])('retire les salles si %s', async mode => {
  const { client, source } = await mount();
  expect(screen.getByText('Salle A')).toBeVisible();
  await act(async () => {
    if (mode === 'actor') useSessionStore.setState({ authAuthority: { userId: 'reader', hydrated: true, epoch: 2 } });
    else if (mode === 'catalog') client.setQueryData(catalogKey, client.getQueryData(catalogKey));
    else if (mode === 'eviction') client.clear();
    else if (mode === 'manual') client.setQueryData(key, client.getQueryData(key));
    else if (mode === 'invalidate') await client.invalidateQueries({ queryKey: key, refetchType: 'none' });
    else {
      source.denied = mode === 'denied';
      if (mode === 'replaced') source.rooms = rows.map(room => ({ ...room, name: 'Salle C', cap_theatre: 99 }));
      await client.refetchQueries({ queryKey: key });
    }
  });
  await waitFor(absent);
  expect(screen.queryByText('Salle C')).toBeNull();
});
