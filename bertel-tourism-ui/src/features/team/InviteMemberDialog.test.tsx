import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { inviteUser, upsertMembership } from '@/services/rbac';
import { InviteMemberDialog } from './InviteMemberDialog';

jest.mock('@/services/rbac', () => ({
  friendlyRbacError: () => 'Invitation refusée.',
  inviteUser: jest.fn(),
  upsertMembership: jest.fn(),
}));

// Pas de resetAllMocks : il effacerait le matchMedia configuré dans jest.setup.ts.
beforeEach(() => {
  jest.mocked(inviteUser).mockReset();
  jest.mocked(upsertMembership).mockReset();
});

it('rappelle le rôle avant envoi, fait la synthèse, focalise le bilan et ne renvoie que les attentes', async () => {
  jest.mocked(inviteUser).mockImplementation(async ({ email, resend }) => {
    if (email.startsWith('echec')) throw new Error('refus');
    return {
      userId: email, membershipId: email,
      alreadyExisted: !email.startsWith('nouveau'),
      neverSignedIn: email.startsWith('attente') && !resend,
    };
  });
  render(<InviteMemberDialog orgId="ORG1" orgName="OTi du Sud" onDone={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Inviter' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Inviter des membres' }));
  fireEvent.change(dialog.getByLabelText(/^Rôle métier/), { target: { value: 'editor' } });
  expect(dialog.getByText(/^Organisation : OTi du Sud · Rôle métier : /)).toBeInTheDocument();
  expect(inviteUser).not.toHaveBeenCalled();
  fireEvent.change(dialog.getByLabelText(/^Adresses e-mail/), {
    target: { value: 'nouveau@example.test\nmembre@example.test\nattente@example.test\nechec@example.test' },
  });
  fireEvent.click(dialog.getByRole('button', { name: 'Inviter' }));

  const summary = await dialog.findByText('1 invitation envoyée · 1 compte existant rattaché · 1 en attente de connexion · 1 échec');
  expect(dialog.getByText('Compte existant rattaché')).toBeInTheDocument();
  await waitFor(() => expect(summary.closest('p')).toHaveFocus());
  expect(dialog.getByText(/^Échec/)).toBeInTheDocument();

  jest.mocked(inviteUser).mockClear();
  fireEvent.click(dialog.getByRole('button', { name: 'Renvoyer l’invitation' }));
  const updated = await dialog.findByText('2 invitations envoyées · 1 compte existant rattaché · 1 échec');
  await waitFor(() => expect(updated.closest('p')).toHaveFocus());
  expect(inviteUser).toHaveBeenCalledTimes(1);
  expect(inviteUser).toHaveBeenCalledWith({
    email: 'attente@example.test', orgObjectId: 'ORG1', businessRoleCode: 'editor', resend: true,
  });
});

it('sends the selected organization and role without a second membership write', async () => {
  jest.mocked(inviteUser).mockResolvedValue({ userId: 'u1', membershipId: 'm1', alreadyExisted: false });
  const onDone = jest.fn();
  render(<InviteMemberDialog orgId="ORG1" onDone={onDone} />);
  fireEvent.click(screen.getByRole('button', { name: 'Inviter' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Inviter des membres' }));
  fireEvent.change(dialog.getByLabelText(/^Adresses e-mail/), { target: { value: 'membre@example.test' } });
  fireEvent.change(dialog.getByLabelText(/^Rôle métier/), { target: { value: 'editor' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Inviter' }));

  expect(await dialog.findByText('Invitation envoyée')).toBeInTheDocument();
  expect(inviteUser).toHaveBeenCalledTimes(1);
  expect(inviteUser).toHaveBeenCalledWith({
    email: 'membre@example.test', orgObjectId: 'ORG1', businessRoleCode: 'editor', resend: false,
  });
  expect(upsertMembership).not.toHaveBeenCalled();
  expect(onDone).toHaveBeenCalledTimes(1);
});
