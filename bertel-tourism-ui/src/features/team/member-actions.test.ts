import { memberActions } from './member-actions';
import type { OrgMember } from '@/services/rbac';

const member: OrgMember = {
  membershipId: 'm1', userId: 'u1', email: 'a@b.c', displayName: 'Alice', isActive: true,
  businessRoleCode: 'editor', adminRoleCode: null, permissionCodes: [], lastSeenAt: null,
  rolePermissionCodes: [], isPlatformSuperuser: false,
};
const caller = { businessReady: true, canEditProfile: true, isSuperuser: false, isOwner: false };

describe('memberActions — ce que « Modifier » propose', () => {
  it('un admin d’organisation désactive mais ne supprime pas (SEC-01)', () => {
    expect(memberActions(member, caller)).toEqual(['rights', 'profile', 'deactivate']);
  });

  it('un superuser supprime un membre ordinaire', () => {
    expect(memberActions(member, { ...caller, isSuperuser: true })).toContain('delete');
  });

  it('un superuser non owner ne supprime pas une cible superuser', () => {
    expect(memberActions({ ...member, isPlatformSuperuser: true }, { ...caller, isSuperuser: true })).not.toContain('delete');
  });

  it('un owner voit la suppression d’une cible superuser (le serveur tranche)', () => {
    expect(memberActions({ ...member, isPlatformSuperuser: true }, { ...caller, isSuperuser: true, isOwner: true })).toContain('delete');
  });

  it('cache les droits sans catalogue et le profil sans rang suffisant', () => {
    expect(memberActions(member, { ...caller, businessReady: false, canEditProfile: false })).toEqual(['deactivate']);
  });
});
