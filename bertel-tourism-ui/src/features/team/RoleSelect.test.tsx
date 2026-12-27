import { render, screen } from '@testing-library/react';
import { RoleSelect } from './RoleSelect';

const roles = [
  { code: 'team_lead', name: 'Responsable', rank: 10, position: null },
  { code: 'org_admin', name: 'Administrateur', rank: 30, position: null },
];

it('écrit le rôle en place même quand il dépasse le rang de celui qui regarde, sans le proposer', () => {
  render(<RoleSelect value="org_admin" options={roles} callerRank={20} includeNone label="Rôle admin" onChange={() => {}} />);

  expect(screen.getByRole('combobox', { name: 'Rôle admin' })).toHaveDisplayValue('Administrateur');
  expect(screen.getByRole('option', { name: 'Administrateur' })).toBeDisabled();
});
