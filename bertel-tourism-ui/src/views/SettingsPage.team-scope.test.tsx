import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSessionStore } from '@/store/session-store';
import { listOrgMembers, setBusinessRole } from '@/services/rbac';
import SettingsPage from './SettingsPage';

jest.mock('@/services/orgs', () => {
  const directory = async () => [{ id: 'A', name: 'Alpha' }, { id: 'B', name: 'Beta' }];
  return { listOrgs: directory, listTeamOrgs: directory };
});
jest.mock('@/services/rbac', () => ({
  listOrgMembers: jest.fn(), listRolePermissions: async () => ({}), listBusinessRoles: async () => [],
  listAdminRoles: async () => [], listPermissionCatalog: async () => [], setBusinessRole: jest.fn(),
}));
jest.mock('./RefCatalogAdmin', () => ({ RefCatalogAdmin: () => null }));
jest.mock('./ThesaurusAdmin', () => ({ ThesaurusAdmin: ({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) =>
  <input aria-label="Brouillon" onChange={() => onDirtyChange(true)} /> }));
jest.mock('@/features/settings/MfaSettings', () => ({ MfaSettings: () => null }));
jest.mock('@/features/settings/ProfileEditModal', () => ({ ProfileEditModal: () => null }));

function mount(section: string) {
  jest.clearAllMocks();
  useSessionStore.setState({ role: 'super_admin', status: 'ready', userId: 'admin', orgId: 'A', adminRank: null,
    authAuthority: { userId: 'admin', epoch: 1, hydrated: true } });
  window.history.replaceState(null, '', '/settings?section=' + section + '&org=B');
  render(<QueryClientProvider client={new QueryClient()}><SettingsPage /></QueryClientProvider>);
}

test.each(['team', 'referentiels'])('B bookmark via settings from %s loses access during load', async section => {
  let resolve!: (value: never[]) => void;
  const promise = new Promise<never[]>(done => { resolve = done; });
  jest.mocked(listOrgMembers).mockReturnValue(promise);
  mount(section);
  if (section !== 'team') fireEvent.click(screen.getByRole('button', { name: /Équipe/ }));
  await act(async () => {});
  expect(jest.mocked(listOrgMembers).mock.calls).toEqual([['B']]);
  act(() => useSessionStore.setState({ role: 'tourism_agent', adminRank: null }));
  await act(async () => resolve([]));
  expect(screen.queryByText('Inviter')).toBeNull();
  expect(screen.queryByRole('button', { name: /Équipe/ })).toBeNull();
  expect(listOrgMembers).toHaveBeenCalledTimes(1);
  expect(setBusinessRole).not.toHaveBeenCalled();
});

test('cancel keeps the editor draft, confirm opens only B', async () => {
  jest.mocked(listOrgMembers).mockResolvedValue([]);
  mount('referentiels');
  fireEvent.click(screen.getByText('Thésaurus'));
  fireEvent.change(screen.getByLabelText('Brouillon'), { target: { value: 'Test' } });
  const team = screen.getByRole('button', { name: /Équipe/ });
  fireEvent.click(team);
  fireEvent.click(screen.getByText('Annuler'));
  expect(screen.getByLabelText('Brouillon')).toHaveValue('Test');
  expect(listOrgMembers).not.toHaveBeenCalled();
  fireEvent.click(team);
  fireEvent.click(screen.getByText('Quitter sans enregistrer'));
  await act(async () => {});
  expect(jest.mocked(listOrgMembers).mock.calls).toEqual([['B']]);
  expect(setBusinessRole).not.toHaveBeenCalled();
});
