import type { OrgMember } from '@/services/rbac';

export type MemberAction = 'rights' | 'profile' | 'deactivate' | 'delete';

/**
 * Ce que « Modifier » propose pour un membre. SEC-01 : la suppression définitive est une capacité
 * plateforme, masquée sur une cible superuser tant que l'appelant n'est pas owner (le serveur reste
 * seul juge entre owner et super_admin).
 */
export function memberActions(member: OrgMember, caller: {
  businessReady: boolean; canEditProfile: boolean; isSuperuser: boolean; isOwner: boolean;
}): MemberAction[] {
  return [
    ...(caller.businessReady ? ['rights' as const] : []),
    ...(caller.canEditProfile ? ['profile' as const] : []),
    'deactivate',
    ...(caller.isSuperuser && (!member.isPlatformSuperuser || caller.isOwner) ? ['delete' as const] : []),
  ];
}
