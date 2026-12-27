import { render, screen } from '@testing-library/react';
import { MembersTable } from './MembersTable';
import type { OrgMember } from '@/services/rbac';

const base: OrgMember = {
  membershipId: 'm1',
  userId: 'u1',
  email: 'a@b.c',
  displayName: 'Alice',
  isActive: true,
  businessRoleCode: 'editor',
  adminRoleCode: null,
  permissionCodes: [],
  lastSeenAt: null,
  rolePermissionCodes: [],
  isPlatformSuperuser: false,
};

function renderTable(members: OrgMember[]) {
  render(<MembersTable members={members} currentUserId={null} onOpen={() => {}} />);
}

describe('MembersTable — colonne Dernière activité', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 6, 29, 11, 11, 0));
  });
  afterEach(() => jest.useRealTimers());

  it('renders the date, the time and the relative gap of the last activity', () => {
    renderTable([{ ...base, lastSeenAt: new Date(2026, 6, 29, 9, 5, 0).toISOString() }]);

    expect(screen.getByRole('columnheader', { name: 'Dernière activité' })).toBeInTheDocument();
    expect(screen.getByText('29 juil. 2026 à 09:05')).toBeInTheDocument();
    expect(screen.getByText('il y a 2 h')).toBeInTheDocument();
  });

  it('says "Jamais" when the account has no known activity', () => {
    renderTable([base]);
    expect(screen.getByText('Jamais')).toBeInTheDocument();
  });
});

describe('MembersTable — une carte par membre sur les écrans étroits', () => {
  it('nomme chaque information, qui devient le titre de son champ en carte', () => {
    renderTable([base]);
    const row = screen.getByRole('row', { name: /Alice/ });
    expect(Array.from(row.querySelectorAll('td'), (cell) => cell.getAttribute('data-label')))
      .toEqual([null, 'Rôle métier', 'Rôle admin', 'Permissions', 'Dernière activité', null]);
  });

  it('sur téléphone, écrit le rôle et le nombre de droits, sans « Modifier » sur sa propre ligne', () => {
    const onOpen = jest.fn();
    render(<MembersTable
      members={[{ ...base, isPlatformSuperuser: true }, { ...base, membershipId: 'm2', userId: 'u2', displayName: 'Bruno' }]}
      currentUserId="u1"
      compact={{ roleNames: () => ['Lecteur'] }}
      onOpen={onOpen}
    />);
    expect(screen.getByText('Lecteur · tous les droits')).toBeInTheDocument();
    expect(screen.getByText('Lecteur · aucun droit')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Modifier Alice' })).not.toBeInTheDocument();
    screen.getByRole('button', { name: 'Modifier Bruno' }).click();
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ membershipId: 'm2' }));
  });

  it('n’écrit l’adresse qu’une fois quand elle tient lieu de nom', () => {
    renderTable([{ ...base, displayName: 'a@b.c' }]);
    expect(screen.getAllByText('a@b.c')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------
// Chantier 2026-08-28 n°1, sous-lot 1c — l'écran /team ne montrait pas l'accès qui compte.
// Mesuré en production : les 6 Éditeurs de l'OTI portent `team_lead` ou `org_admin`, et c'est
// de là que viennent leurs droits CRM — pas de leurs cases à cocher.
// ---------------------------------------------------------------------------------------
describe('MembersTable — provenance de l’accès (§227)', () => {
  it('le compteur inclut les droits conférés par le RÔLE, sans les compter deux fois', () => {
    renderTable([{
      ...base,
      permissionCodes: ['create_object', 'publish_object'],
      rolePermissionCodes: ['publish_object', 'write_crm_notes'],
    }]);
    // Union = create_object + publish_object + write_crm_notes = 3, pas 4.
    expect(screen.getByText('3 permissions')).toBeInTheDocument();
    expect(screen.getByText(/dont 2 par le rôle/)).toBeInTheDocument();
  });

  it('un membre SANS exception individuelle mais avec un rôle porteur n’affiche plus « 0 permission »', () => {
    renderTable([{ ...base, permissionCodes: [], rolePermissionCodes: ['write_crm_notes'] }]);
    expect(screen.getByText('1 permission')).toBeInTheDocument();
    expect(screen.queryByText('0 permission')).not.toBeInTheDocument();
  });

  it('§227 : un rôle d’administration d’ORG est signalé — rang ≥ 30, il peut s’accorder des permissions', () => {
    renderTable([{ ...base, adminRoleCode: 'team_lead', permissionCodes: [] }]);
    expect(screen.getByText('+ rôle admin')).toBeInTheDocument();
  });

  it('§227 : le statut superuser est signalé, même avec zéro permission', () => {
    renderTable([{ ...base, isPlatformSuperuser: true, permissionCodes: [] }]);
    expect(screen.getByText('superuser')).toBeInTheDocument();
  });

  it('§227 : un simple lecteur ne porte AUCUNE pastille d’accès (pas de bruit)', () => {
    renderTable([{ ...base, businessRoleCode: 'viewer' }]);
    expect(screen.queryByText('superuser')).not.toBeInTheDocument();
    expect(screen.queryByText('+ rôle admin')).not.toBeInTheDocument();
    expect(screen.queryByText(/dont \d+ héritée/)).not.toBeInTheDocument();
  });
});

// Un seul « Modifier » par ligne : rôles, droits, identité, désactivation et suppression sont dans
// la fenêtre qu'il ouvre (member-actions.test.ts garde la règle SEC-01). Jamais sur sa propre ligne.
describe('MembersTable — action Modifier', () => {
  it('propose un seul « Modifier » qui nomme le membre', () => {
    const onOpen = jest.fn();
    render(<MembersTable members={[base]} currentUserId="autre" onOpen={onOpen} />);
    const row = screen.getByRole('row', { name: /Alice/ });
    expect(row.querySelectorAll('button')).toHaveLength(1);
    screen.getByRole('button', { name: 'Modifier Alice' }).click();
    expect(onOpen).toHaveBeenCalledWith(base);
  });

  it('n’offre aucun bouton sur sa propre ligne', () => {
    render(<MembersTable members={[base]} currentUserId="u1" onOpen={() => {}} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
