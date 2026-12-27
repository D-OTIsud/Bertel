import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MfaSettings } from './MfaSettings';
import { getSupabaseClient } from '../../lib/supabase';

jest.mock('../../lib/supabase', () => ({ getSupabaseClient: jest.fn() }));
const mockedClient = jest.mocked(getSupabaseClient);

function clientWithFactors(totp: Array<{ id: string }> = []) {
  return { auth: { mfa: {
    listFactors: jest.fn().mockResolvedValue({ data: { totp }, error: null }),
    getAuthenticatorAssuranceLevel: jest.fn().mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null }),
    enroll: jest.fn().mockResolvedValue({ data: { id: 'pending', totp: { secret: 'SIMULATEDSEED' } }, error: null }),
    challengeAndVerify: jest.fn().mockResolvedValue({ data: {}, error: null }),
    unenroll: jest.fn().mockResolvedValue({ data: {}, error: null }),
  } } };
}

beforeEach(() => jest.clearAllMocks());

it('does not contact Auth in demo/disabled mode', () => {
  render(<MfaSettings disabled />);
  expect(mockedClient).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('gives every button the shared button treatment', async () => {
  mockedClient.mockReturnValue(clientWithFactors() as never);
  render(<MfaSettings />);
  const enroll = screen.getByRole('button', { name: 'Associer une application' });
  expect(enroll).toHaveClass('primary-button');
  fireEvent.click(enroll);
  expect(await screen.findByRole('button', { name: 'Annuler l’association' })).toHaveClass('ghost-button');
  expect(screen.getByRole('button', { name: 'Valider le second facteur' })).toHaveClass('primary-button');
});

it('challenges an existing factor without enrolling for anyone else', async () => {
  const client = clientWithFactors([{ id: 'existing' }]);
  mockedClient.mockReturnValue(client as never);
  render(<MfaSettings />);
  const input = await screen.findByLabelText(/Code à six chiffres/);
  fireEvent.change(input, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Valider le second facteur' }));
  await waitFor(() => expect(client.auth.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'existing', code: '123456' }));
  expect(client.auth.mfa.enroll).not.toHaveBeenCalled();
});

it('removes the seed from the screen after verification', async () => {
  const client = clientWithFactors();
  mockedClient.mockReturnValue(client as never);
  render(<MfaSettings />);
  fireEvent.click(screen.getByRole('button', { name: 'Associer une application' }));
  await screen.findByText('SIMULATEDSEED');
  fireEvent.change(screen.getByLabelText(/Code à six chiffres/), { target: { value: '654321' } });
  fireEvent.click(screen.getByRole('button', { name: 'Valider le second facteur' }));
  await waitFor(() => expect(screen.queryByText('SIMULATEDSEED')).not.toBeInTheDocument());
  expect(client.auth.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'pending', code: '654321' });
  expect(client.auth.mfa.enroll).toHaveBeenCalledWith(expect.objectContaining({ factorType: 'totp' }));
});
