import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';
import * as rbac from '@/services/rbac';
import * as orgs from '@/services/orgs';
import { useSessionStore } from '@/store/session-store';
import TeamAdminPage from './TeamAdminPage';

jest.mock('@/services/rbac');
jest.mock('@/services/orgs');
jest.mock('sonner', () => ({ toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn(), dismiss: jest.fn() } }));
let mockPhone = false;
jest.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => mockPhone }));

const hiddenCodes = ['edit_hours', 'edit_pricing', 'edit_gallery', 'attach_documents'];
const member: rbac.OrgMember = {
  membershipId: 'membership-1', userId: 'other', email: null, displayName: 'Membre test',
  isActive: true, businessRoleCode: 'editor', adminRoleCode: null, permissionCodes: [],
  lastSeenAt: null, rolePermissionCodes: [], isPlatformSuperuser: false,
};
const teamLead = { code: 'team_lead', name: 'Responsable', rank: 10, position: null };

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function asSuperAdmin() {
  useSessionStore.setState({ role: 'super_admin' });
  jest.mocked(orgs.listTeamOrgs).mockResolvedValue(['ORG-TEST', 'ORG-OTHER'].map((id) => ({
    id, name: id, status: 'published', regionCode: null, accessScope: null, memberCount: 1, createdAt: null,
  })));
}

/** « Modifier » sur téléphone : les deux rôles changent d'un coup, puis se confirment. */
async function confirmBothRolesOnPhone() {
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier Membre test' }));
  const editor = await screen.findByRole('dialog', { name: 'Membre test' });
  await within(editor).findByRole('option', { name: 'Responsable' });
  fireEvent.change(within(editor).getByRole('combobox', { name: 'Rôle métier' }), { target: { value: 'viewer' } });
  fireEvent.change(within(editor).getByRole('combobox', { name: 'Rôle admin' }), { target: { value: 'team_lead' } });
  fireEvent.click(within(editor).getByRole('button', { name: 'Enregistrer' }));
  const confirm = await screen.findByRole('dialog', { name: 'Changer les rôles ?' });
  await act(async () => { fireEvent.click(within(confirm).getByRole('button', { name: 'Changer les rôles' })); });
}

/** Invented roster the role writes really change, as the server would. */
function fakeRoster(start: rbac.OrgMember, ...others: rbac.OrgMember[]) {
  const roster = { member: start };
  jest.mocked(rbac.listOrgMembers).mockImplementation(async () => [roster.member, ...others]);
  jest.mocked(rbac.setBusinessRole).mockImplementation(async (_id, code) => {
    roster.member = { ...roster.member, businessRoleCode: code };
  });
  return roster;
}

/** The « Annuler » action carried by the last undoable message. */
function undoAction() {
  const call = [...jest.mocked(toast.success).mock.calls].reverse()
    .find(([, options]) => (options as { action?: unknown } | undefined)?.action);
  return (call![1] as unknown as { action: { onClick: (event?: { preventDefault: () => void }) => void } }).action.onClick;
}

async function chooseBusinessRole(value: string) {
  const role = await screen.findByRole('combobox', { name: 'Rôle métier de Membre test' });
  await screen.findAllByRole('option', { name: 'Lecteur' });
  fireEvent.change(role, { target: { value } });
}

beforeEach(() => {
  // Remise à zéro complète : une réponse « une fois » non consommée ne passe pas au test suivant.
  jest.resetAllMocks();
  mockPhone = false;
  useSessionStore.setState({
    status: 'ready', authAuthority: { userId: 'caller', epoch: 1, hydrated: true },
    role: 'tourism_agent', adminRank: 20, orgId: 'ORG-TEST', userId: 'caller',
  });
  jest.mocked(rbac.listBusinessRoles).mockResolvedValue([
    { code: 'editor', name: 'Éditeur', rank: null, position: 1 },
    { code: 'viewer', name: 'Lecteur', rank: null, position: 2 },
  ]);
  jest.mocked(rbac.listAdminRoles).mockResolvedValue([teamLead]);
  jest.mocked(rbac.listPermissionCatalog).mockResolvedValue([]);
  jest.mocked(rbac.listRolePermissions).mockResolvedValue({ viewer: [] });
  jest.mocked(rbac.setBusinessRole).mockResolvedValue(undefined);
  jest.mocked(rbac.setAdminRole).mockResolvedValue(undefined);
});

it.each([
  ['avec un droit visible', ['publish_object'], ' À révoquer dans « Permissions » : publish_object.'],
  ['avec seulement des droits masqués', [], ''],
])('avertit des exceptions %s et n’indique que les cases visibles', async (_label, visible, advice) => {
  const permissionCodes = [...hiddenCodes, ...visible];
  jest.mocked(rbac.listOrgMembers).mockResolvedValue([{ ...member, permissionCodes }]);
  render(<TeamAdminPage />);

  await chooseBusinessRole('viewer');

  await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
    'Membre test conserve ' + permissionCodes.length + ' droits au-delà du rôle Lecteur.',
    { duration: Infinity, description: 'Accordés en exception individuelle, ils ne sont PAS retirés par le changement de rôle.' + advice },
  ));
  expect(rbac.setBusinessRole).toHaveBeenCalledTimes(1);
  expect(rbac.setBusinessRole).toHaveBeenCalledWith(member.membershipId, 'viewer');
});

it('demande de confirmer un rôle d’administration en nommant la personne et les deux rôles', async () => {
  jest.mocked(rbac.listOrgMembers).mockResolvedValue([member]);
  render(<TeamAdminPage />);

  const role = await screen.findByRole('combobox', { name: 'Rôle admin de Membre test' });
  await screen.findByRole('option', { name: 'Responsable' });
  fireEvent.change(role, { target: { value: 'team_lead' } });
  const dialog = await screen.findByRole('dialog', { name: 'Changer le rôle d’administration ?' });
  expect(dialog).toHaveTextContent('Membre test');
  expect(dialog).toHaveTextContent('Rôle admin : aucun → Responsable');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(rbac.setAdminRole).not.toHaveBeenCalled();
  expect(role).toHaveValue('');

  fireEvent.change(role, { target: { value: 'team_lead' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Changer le rôle' }));
  await waitFor(() => expect(rbac.setAdminRole).toHaveBeenCalledWith(member.membershipId, 'team_lead'));
});

it('propose « Annuler » après un changement de rôle métier et rétablit le précédent', async () => {
  fakeRoster(member);
  render(<TeamAdminPage />);

  await chooseBusinessRole('viewer');
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Rôle métier de Membre test : Lecteur.',
    expect.objectContaining({ id: 'team-role-undo', action: { label: 'Annuler', onClick: expect.any(Function) } })));
  await act(async () => { undoAction()(); });

  expect(rbac.setBusinessRole).toHaveBeenLastCalledWith(member.membershipId, 'editor');
  expect(toast.success).toHaveBeenCalledWith('Rôle métier rétabli.');
});

it.each([
  ['le rôle a été réattribué', { businessRoleCode: 'guide' }],
  ['le membre a été désactivé', { isActive: false }],
  ['l’adhésion désigne une autre personne', { userId: 'someone-else' }],
])('n’annule rien quand %s depuis le message', async (_label, later) => {
  const roster = fakeRoster(member);
  render(<TeamAdminPage />);

  await chooseBusinessRole('viewer');
  await waitFor(() => expect(undoAction).not.toThrow());
  roster.member = { ...roster.member, ...later };
  await act(async () => { undoAction()(); });

  expect(rbac.setBusinessRole).toHaveBeenCalledTimes(1);
  expect(toast.error).toHaveBeenCalledWith('Rien n’a été annulé : l’affectation de ce membre a changé depuis.');
});

it('n’annule rien après un changement d’organisation et retire le message', async () => {
  useSessionStore.setState({ role: 'super_admin' });
  jest.mocked(orgs.listTeamOrgs).mockResolvedValue(['ORG-TEST', 'ORG-OTHER'].map((id) => ({
    id, name: id, status: 'published', regionCode: null, accessScope: null, memberCount: 1, createdAt: null,
  })));
  fakeRoster(member);
  render(<TeamAdminPage />);

  await chooseBusinessRole('viewer');
  await waitFor(() => expect(undoAction).not.toThrow());
  const undo = undoAction();
  jest.mocked(toast.dismiss).mockClear();
  fireEvent.change(await screen.findByLabelText('Organisation'), { target: { value: 'ORG-OTHER' } });
  await act(async () => { undo(); });

  expect(toast.dismiss).toHaveBeenCalledWith('team-role-undo');
  expect(rbac.setBusinessRole).toHaveBeenCalledTimes(1);
});

it('confirme avant l’envoi quand aucun rôle métier ne précède, puisqu’il n’y aura rien à annuler', async () => {
  fakeRoster({ ...member, businessRoleCode: null });
  render(<TeamAdminPage />);

  const role = await screen.findByRole('combobox', { name: 'Rôle métier de Membre test' });
  await screen.findByRole('option', { name: 'Lecteur' });
  expect(role).toHaveDisplayValue('— aucun —');
  fireEvent.change(role, { target: { value: 'viewer' } });

  const dialog = await screen.findByRole('dialog', { name: 'Changer le rôle métier ?' });
  expect(dialog).toHaveTextContent('Rôle métier : aucun → Lecteur');
  expect(dialog).toHaveTextContent('ne pourra pas être annulé');
  expect(rbac.setBusinessRole).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Changer le rôle' }));

  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Rôle métier de Membre test : Lecteur.'));
  expect(rbac.setBusinessRole).toHaveBeenCalledWith(member.membershipId, 'viewer');
});

it('sur téléphone, écrit le rôle et le nombre de droits, et ne change rien sans « Modifier » puis confirmation', async () => {
  mockPhone = true;
  fakeRoster({ ...member, rolePermissionCodes: ['publish_object'] });
  render(<TeamAdminPage />);

  expect(await screen.findByText('Éditeur · 1 droit')).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Modifier Membre test' }));
  const editor = await screen.findByRole('dialog', { name: 'Membre test' });
  fireEvent.change(within(editor).getByRole('combobox', { name: 'Rôle métier' }), { target: { value: 'viewer' } });
  fireEvent.click(within(editor).getByRole('button', { name: 'Enregistrer' }));

  const confirm = await screen.findByRole('dialog', { name: 'Changer le rôle métier ?' });
  expect(confirm).toHaveTextContent('Membre test');
  expect(confirm).toHaveTextContent('Rôle métier : Éditeur → Lecteur');
  expect(rbac.setBusinessRole).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole('button', { name: 'Changer le rôle' }));

  await waitFor(() => expect(rbac.setBusinessRole).toHaveBeenCalledWith(member.membershipId, 'viewer'));
  await waitFor(() => expect(undoAction).not.toThrow());
});

it.each([
  ['organisation', () => fireEvent.change(screen.getByLabelText('Organisation'), { target: { value: 'ORG-OTHER' } }),
    'Rôle métier de Membre test enregistré, mais pas son rôle admin : l’organisation a changé entre-temps.'],
  ['session', () => useSessionStore.setState({ authAuthority: { userId: 'caller', epoch: 2, hydrated: true } }),
    'Rôle métier enregistré, mais pas le rôle admin : la session a changé entre-temps.'],
])('n’envoie pas le rôle admin quand %s change pendant le rôle métier, et le dit', async (_what, change, warning) => {
  mockPhone = true;
  asSuperAdmin();
  const roster = fakeRoster(member);
  const write = deferred();
  jest.mocked(rbac.setBusinessRole).mockImplementationOnce(async (_id, code) => {
    await write.promise;
    roster.member = { ...roster.member, businessRoleCode: code };
  });
  render(<TeamAdminPage />);
  await confirmBothRolesOnPhone();

  await act(async () => { change(); });
  await act(async () => { write.resolve(); });

  expect(rbac.setAdminRole).not.toHaveBeenCalled();
  expect(toast.warning).toHaveBeenCalledWith(warning, { duration: Infinity });
  expect(toast.success).not.toHaveBeenCalledWith('Rôle admin mis à jour.');
});

it('prévient quand seul le rôle métier a été enregistré', async () => {
  mockPhone = true;
  fakeRoster(member);
  jest.mocked(rbac.setAdminRole).mockRejectedValueOnce(new Error('RANK_VIOLATION'));
  jest.mocked(rbac.friendlyRbacError).mockReturnValue('Rang insuffisant.');
  render(<TeamAdminPage />);
  await confirmBothRolesOnPhone();

  await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
    'Rôle métier de Membre test enregistré, mais pas son rôle admin : Rang insuffisant.', { duration: Infinity }));
  expect(toast.success).not.toHaveBeenCalledWith('Rôle admin mis à jour.');
  await act(async () => { undoAction()(); });
  expect(rbac.setBusinessRole).toHaveBeenLastCalledWith(member.membershipId, 'editor');
});

it('n’accepte aucun autre changement de rôle tant que le premier s’enregistre puis se recharge', async () => {
  const other = { ...member, membershipId: 'membership-2', userId: 'other-2', displayName: 'Membre deux' };
  const roster = fakeRoster(member, other);
  const write = deferred();
  const reload = deferred();
  jest.mocked(rbac.setBusinessRole).mockImplementationOnce(async (_id, code) => {
    await write.promise;
    roster.member = { ...roster.member, businessRoleCode: code };
  });
  render(<TeamAdminPage />);
  await chooseBusinessRole('viewer');

  const second = screen.getByRole('combobox', { name: 'Rôle métier de Membre deux' });
  expect(second).toBeDisabled();
  fireEvent.change(second, { target: { value: 'viewer' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Rôle métier de Membre test' }), { target: { value: 'editor' } });
  expect(rbac.setBusinessRole).toHaveBeenCalledTimes(1);

  jest.mocked(rbac.listOrgMembers).mockImplementationOnce(async () => { await reload.promise; return [roster.member, other]; });
  await act(async () => { write.resolve(); });
  expect(screen.queryByRole('combobox', { name: 'Rôle métier de Membre deux' })).not.toBeInTheDocument();
  await act(async () => { reload.resolve(); });
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Rôle métier de Membre deux' })).toBeEnabled());

  await act(async () => { undoAction()(); });
  expect(rbac.setBusinessRole).toHaveBeenLastCalledWith(member.membershipId, 'editor');
});

it('garde « Annuler » sans écrire tant qu’un autre changement s’enregistre', async () => {
  const roster = fakeRoster(member);
  render(<TeamAdminPage />);
  await chooseBusinessRole('viewer');
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Rôle métier de Membre test' })).toHaveValue('viewer'));
  const undo = undoAction();
  const write = deferred();
  jest.mocked(rbac.setBusinessRole).mockImplementationOnce(async (_id, code) => {
    await write.promise;
    roster.member = { ...roster.member, businessRoleCode: code };
  });
  await chooseBusinessRole('editor');
  const preventDefault = jest.fn();
  await act(async () => { undo({ preventDefault }); });

  expect(preventDefault).toHaveBeenCalled();
  expect(rbac.setBusinessRole).toHaveBeenCalledTimes(2);
  await act(async () => { write.resolve(); });
});

it('réunit les réglages d’un membre derrière « Modifier », sans suppression d’un superuser pour un non-owner', async () => {
  asSuperAdmin();
  jest.mocked(rbac.listOrgMembers).mockResolvedValue([member, { ...member, membershipId: 'membership-2', userId: 'boss', displayName: 'Chef', isPlatformSuperuser: true }]);
  render(<TeamAdminPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Modifier Chef' }));
  const boss = await screen.findByRole('dialog', { name: 'Chef' });
  expect(within(boss).getByRole('button', { name: 'Désactiver' })).toBeInTheDocument();
  expect(within(boss).queryByRole('button', { name: 'Supprimer' })).not.toBeInTheDocument();
  fireEvent.click(within(boss).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  fireEvent.click(screen.getByRole('button', { name: 'Modifier Membre test' }));
  const other = await screen.findByRole('dialog', { name: 'Membre test' });
  expect(within(other).getByRole('button', { name: 'Supprimer' })).toBeInTheDocument();
});
