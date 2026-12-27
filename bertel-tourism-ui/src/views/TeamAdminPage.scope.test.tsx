import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { toast } from 'sonner';
import { getApiClient, getSupabaseClient } from '@/lib/supabase';
import { useSessionStore } from '@/store/session-store';
import TeamAdminPage from './TeamAdminPage';

jest.mock('@/lib/supabase', () => ({ getApiClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn(), dismiss: jest.fn() } }));
jest.mock('@/services/team-profile', () => ({ getMemberProfile: () => new Promise(() => {}) }));

function pendingResult() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const orgs = [{ id: 'A', name: 'Alpha' }, { id: 'B', name: 'Beta' }];
const roster = (org: string) => [{
  membership_id: 'M' + org, user_id: 'shared', display_name: 'Agent ' + org,
  business_role_code: 'editor', is_active: true, permission_codes: [],
}];
const grants = (org: string) => org === 'A' ? [] : [{ role_code: 'viewer', permission_code: 'publish_object' }];
const read = jest.fn();
const matrix = jest.fn();
const directory = jest.fn();
const write = jest.fn();
const change = (value: string) => fireEvent.change(document.querySelector('#team-org')!, { target: { value } });
const choose = (org: string) => fireEvent.change(screen.getByLabelText('Rôle métier de Agent ' + org), { target: { value: 'viewer' } });
const flush = () => act(async () => {});
/** « Modifier » sur la ligne, puis une action de la fenêtre qu'il ouvre. */
const rowAction = (member: string, action: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Modifier ${member}` }));
  fireEvent.click(within(screen.getByRole('dialog', { name: member })).getByRole('button', { name: action }));
};
const session = { user: { id: 'admin' }, access_token: 'synthetic' };
const getSession = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  useSessionStore.setState({
    role: 'owner', userId: 'admin', orgId: 'A', status: 'ready', adminRank: null, demoMode: false,
    authAuthority: { userId: 'admin', epoch: 1, hydrated: true },
  });
  window.history.replaceState(null, '', '/settings?section=team');
  directory.mockReset().mockResolvedValue(orgs);
  read.mockReset().mockImplementation(roster);
  matrix.mockReset().mockImplementation(grants);
  write.mockReset().mockResolvedValue(null);
  getSession.mockReset().mockResolvedValue({ data: { session } });
  const rpc = async (name: string, args: { p_org_object_id: string }) => {
    if (name === 'rpc_list_orgs') return { data: await directory() };
    if (name === 'rpc_list_org_members') return { data: await read(args.p_org_object_id) };
    if (name === 'rpc_list_role_permissions') return { data: await matrix(args.p_org_object_id) };
    return { data: await write(name, args) };
  };
  const roles = [{ code: 'editor', name: 'Éditeur' }, { code: 'viewer', name: 'Lecteur' }];
  const from = (table: string) => {
    const data = table === 'ref_org_business_role' ? roles : table === 'ref_permission'
      ? [{ code: 'publish_object', category: 'test', name: 'Publier' }] : [];
    const result = { select: () => result, eq: () => result, order: async () => ({ data }) };
    return result;
  };
  jest.mocked(getApiClient).mockReturnValue({ schema: () => ({ rpc }) } as never);
  jest.mocked(getSupabaseClient).mockReturnValue({ from, auth: { getSession } } as never);
});

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test.each([[], [{ id: 'A' }, { id: 'A' }], [{ id: ['A'] }]].map(rows => [rows]))(
  'unconfirmed directory %j never falls back to session', async rows => {
    directory.mockResolvedValue(rows);
    render(<TeamAdminPage />);
    await flush();
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Organisation non confirmée');
    expect(write).not.toHaveBeenCalled();
  },
);

test.each(['&org=', '&org=A&org=B', '&org=C'])('ambiguous bookmark %s never redirects', async query => {
  window.history.replaceState(null, '', '/settings?section=team' + query);
  render(<TeamAdminPage />);
  await flush();
  expect(read).not.toHaveBeenCalled();
});

test.each(['missing', 'changed', 'pending'])('unconfirmed session %s cannot use the prior rank', async kind => {
  const subject = { epoch: 2, userId: kind === 'changed' ? 'other' : 'admin', hydrated: kind !== 'pending' };
  useSessionStore.setState({ authAuthority: kind === 'missing' ? null : subject });
  render(<TeamAdminPage />);
  await flush();
  expect(directory).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

test('failed B hides A and its confirmation, then retry addresses MB exactly once', async () => {
  render(<TeamAdminPage />);
  await flush();
  rowAction('Agent A', 'Désactiver');
  expect(screen.getByRole('dialog', { name: 'Désactiver ce membre ?' })).toBeInTheDocument();
  read.mockRejectedValueOnce(new Error('Indisponible'));
  change('B');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Agent A')).toBeNull();
  await flush();
  expect(screen.queryByText('Inviter')).toBeNull();
  fireEvent.click(screen.getByText('Réessayer'));
  expect(document.querySelector('#team-org')).toHaveFocus();
  await flush();
  choose('B');
  await flush();
  expect(write.mock.calls).toEqual([['rpc_set_business_role', { p_membership_id: 'MB', p_role_code: 'viewer' }]]);
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('1 droit appliqué'));
  expect(matrix.mock.calls).toEqual([['A'], ['B'], ['B'], ['B']]);
});

test('returning to A rejects stale A success and stale B failure', async () => {
  const a = pendingResult(), b = pendingResult();
  read.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
  render(<TeamAdminPage />);
  await flush();
  change('B');
  change('A');
  await flush();
  await act(async () => { b.reject(new Error('obsolete')); a.resolve(roster('old')); });
  expect(screen.getByText('Agent A')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each(['resolve', 'reject'])('late A mutation %s cannot affect B', async outcome => {
  const pending = pendingResult();
  write.mockReturnValueOnce(pending.promise);
  render(<TeamAdminPage />);
  await flush();
  choose('A');
  change('B');
  await act(async () => { outcome === 'resolve' ? pending.resolve(null) : pending.reject(new Error('old')); });
  expect(read.mock.calls).toEqual([['A'], ['B']]);
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});

test('a same-team retry invalidates a pending mutation and reuses no old grants', async () => {
  const pending = pendingResult();
  write.mockReturnValueOnce(pending.promise);
  matrix.mockRejectedValueOnce(new Error('Indisponible'));
  render(<TeamAdminPage />);
  await flush();
  const role = { name: 'Rôle métier de Agent A' };
  expect(screen.getByRole('combobox', role)).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Modifier Agent A' }));
  const editor = screen.getByRole('dialog', { name: 'Agent A' });
  expect(within(editor).queryByRole('button', { name: 'Droits' })).not.toBeInTheDocument();
  fireEvent.click(within(editor).getByRole('button', { name: 'Désactiver' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Désactiver ce membre ?' })).getByRole('button', { name: 'Désactiver' }));
  fireEvent.click(screen.getByText('Réessayer'));
  await act(async () => { pending.resolve(null); });
  // La fenêtre « Modifier » garde son propre sélecteur pendant sa fermeture.
  expect(await screen.findByRole('combobox', role)).toBeEnabled();
  expect(matrix.mock.calls).toEqual([['A'], ['A']]);
  expect(toast.success).not.toHaveBeenCalled();
  choose('A');
  await flush();
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('lecture seule'));
});

test.each(['team', 'session', 'token', 'valid'])('deletion validates the actor after session read (%s)', async kind => {
  const pending = pendingResult();
  getSession.mockReturnValueOnce(pending.promise);
  const post = globalThis.fetch = jest.fn().mockResolvedValue({ ok: true } as Response);
  render(<TeamAdminPage />);
  await flush();
  rowAction('Agent A', 'Supprimer');
  fireEvent.click(screen.getByText('Supprimer définitivement'));
  expect(getSession).toHaveBeenCalledTimes(1);
  if (kind === 'team') { change('B'); change('A'); }
  if (kind === 'session') act(() => {
    useSessionStore.setState({ role: null });
    useSessionStore.setState({ role: 'owner' });
  });
  const user = kind === 'token' ? { id: 'other' } : session.user;
  await act(async () => pending.resolve({ data: { session: { ...session, user } } }));
  expect(post).toHaveBeenCalledTimes(kind === 'valid' ? 1 : 0);
  if (kind === 'valid') expect(post).toHaveBeenCalledWith('/api/admin/delete-user',
    expect.objectContaining({ body: JSON.stringify({ userId: 'shared' }) }));
});

test('invitation result remains available after refreshing the same team', async () => {
  const post = globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true, json: async () => ({ userId: 'new', membershipId: 'new-A' }),
  } as Response);
  render(<TeamAdminPage />);
  await flush();
  fireEvent.click(screen.getByText('Inviter'));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'test@example.invalid' } });
  fireEvent.click(dialog.getByText('Inviter'));
  await flush();
  expect(post).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Invitation envoyée')).toBeInTheDocument();
  change('B');
  expect(screen.queryByRole('dialog')).toBeNull();
  await flush();
});

test.each([
  ['Modifier', null, 'Agent A'],
  ['le profil', 'Nom et adresse', 'Profil de Agent A'],
  ['les droits', 'Droits', 'Agent A'],
  ['la matrice des rôles', 'matrix', 'Permissions par rôle'],
])('org change closes %s', async (_what, action, title) => {
  render(<TeamAdminPage />);
  await flush();
  if (action === 'matrix') fireEvent.click(screen.getByRole('button', { name: 'Permissions par rôle' }));
  else if (action) rowAction('Agent A', action);
  else fireEvent.click(screen.getByRole('button', { name: 'Modifier Agent A' }));
  expect(screen.getByRole('dialog', { name: new RegExp(title) })).toBeInTheDocument();
  change('B');
  expect(screen.queryByRole('dialog')).toBeNull();
  await flush();
  expect(screen.getByText('Agent B')).toBeInTheDocument();
  expect(write).not.toHaveBeenCalled();
});

test('late discovery for a previous session never opens a team', async () => {
  const pending = pendingResult();
  directory.mockReturnValueOnce(pending.promise);
  render(<TeamAdminPage />);
  act(() => useSessionStore.getState().observeAuthUser('other'));
  await act(async () => pending.resolve(orgs));
  expect(read).not.toHaveBeenCalled();
  expect(matrix).not.toHaveBeenCalled();
});

test('an unconfirmed membership cannot expose an actionable row', async () => {
  read.mockResolvedValue([{ ...roster('A')[0], membership_id: null }]);
  render(<TeamAdminPage />);
  await flush();
  expect(screen.queryByText('Agent A')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('Liste de membres invalide');
  expect(write).not.toHaveBeenCalled();
});
