import { getApiClient } from '../lib/supabase';
import { getSupabaseClient } from '../lib/supabase';
import { readApiErrorMessage } from './api-error';
import type { RoleMatrix } from '@/features/team/role-permission-matrix';

export interface OrgMember {
  membershipId: string;
  userId: string;
  email: string | null;
  displayName: string | null;
  isActive: boolean;
  businessRoleCode: string | null;
  adminRoleCode: string | null;
  /** Droits accordés INDIVIDUELLEMENT (`user_permission`) — ce que pilotent les cases à cocher. */
  permissionCodes: string[];
  /** Dernière activité (ISO) = dernière connexion OU dernier refresh de session, au plus récent. */
  lastSeenAt: string | null;
  /**
   * Droits CONFÉRÉS par le rôle métier du membre, dans son ORG (§227, table `org_role_permission`).
   *
   * Remplace `inheritedPermissionCodes` (héritage `org_permission`), retiré le 2026-08-31 : cette
   * couche-là accordait à TOUS les membres sans regarder leur rôle, et c'est elle qui a donné
   * l'écriture CRM aux Lecteurs.
   *
   * Champ SÉPARÉ de `permissionCodes`, et c'est structurant : la case à cocher du tiroir pilote
   * `user_permission` et ne doit jamais prétendre piloter le rôle. Les fusionner rendrait la case
   * menteuse — la décocher ne retirerait pas un droit venu du rôle.
   */
  rolePermissionCodes: string[];
  /**
   * Superuser plateforme (`app_user_profile.role`) — ouvre TOUT, indépendamment des permissions
   * et du rôle d'ORG (17d). Avec `adminRoleCode`, c'est l'accès que l'écran ne montrait pas :
   * en production, les 6 Éditeurs tiennent leurs droits CRM de leur rôle d'administration.
   */
  isPlatformSuperuser: boolean;
}
export interface RefRole { code: string; name: string; rank: number | null; position: number | null; }
export interface RefPermission { code: string; name: string; category: string; }
export interface InviteResult {
  userId: string;
  membershipId: string;
  alreadyExisted: boolean;
  /** Available for an account that was already active in the requested organization. */
  neverSignedIn?: boolean;
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function requireClient() {
  const c = getApiClient();
  if (!c) throw new Error('Supabase non configuré.');
  return c;
}

/** Roster with identities (SECURITY DEFINER RPC — see migration_sp4_list_org_members.sql). */
export async function listOrgMembers(orgObjectId: string): Promise<OrgMember[]> {
  const { data, error } = await requireClient().schema('api').rpc('rpc_list_org_members', { p_org_object_id: orgObjectId });
  if (error) throw error;
  if (!Array.isArray(data) || data.some(row => !hasText(row?.membership_id) || !hasText(row?.user_id))) {
    throw new Error('Liste de membres invalide.');
  }
  return data.map((r: Record<string, unknown>) => ({
    membershipId: String(r.membership_id),
    userId: String(r.user_id),
    email: (r.email as string) ?? null,
    displayName: (r.display_name as string) ?? null,
    isActive: r.is_active === true,
    businessRoleCode: (r.business_role_code as string) ?? null,
    adminRoleCode: (r.admin_role_code as string) ?? null,
    permissionCodes: Array.isArray(r.permission_codes) ? (r.permission_codes as string[]) : [],
    lastSeenAt: (r.last_seen_at as string) ?? null,
    // Tolérant : un backend antérieur à 17i ne porte pas cette clé, et l'écran doit alors
    // afficher « aucun droit conféré » plutôt que casser.
    rolePermissionCodes: Array.isArray(r.role_permission_codes)
      ? (r.role_permission_codes as string[])
      : [],
    isPlatformSuperuser: r.is_platform_superuser === true,
  }));
}

/** Reference catalogs (public ref tables, direct reads). */
export async function listBusinessRoles(): Promise<RefRole[]> {
  const { data, error } = await getSupabaseClient()!.from('ref_org_business_role').select('code,name,position').order('position');
  if (error) throw error;
  return (data ?? []).map((r) => ({ code: r.code, name: r.name, rank: null, position: r.position }));
}
export async function listAdminRoles(): Promise<RefRole[]> {
  const { data, error } = await getSupabaseClient()!.from('ref_org_admin_role').select('code,name,rank').order('rank');
  if (error) throw error;
  return (data ?? []).map((r) => ({ code: r.code, name: r.name, rank: r.rank, position: null }));
}
export async function listPermissionCatalog(): Promise<RefPermission[]> {
  const { data, error } = await getSupabaseClient()!.from('ref_permission').select('code,name,category').eq('is_active', true).order('category');
  if (error) throw error;
  return data ?? [];
}
/**
 * Matrice « rôle métier → permissions » de l'ORG (§227).
 *
 * Remplace `listOrgPermissions` : il n'y a plus de droits d'ORG accordés à tout le monde, il y a
 * des droits attachés à un RÔLE. Un rôle absent de la réponse ne confère rien.
 */
export async function listRolePermissions(orgObjectId: string): Promise<RoleMatrix> {
  const { data, error } = await requireClient().schema('api')
    .rpc('rpc_list_role_permissions', { p_org_object_id: orgObjectId });
  if (error) throw error;
  if (data != null && !Array.isArray(data)) throw new Error('Incomplete team response');
  const matrix: RoleMatrix = {};
  for (const row of (data ?? []) as Array<{ role_code: string; permission_code: string }>) {
    if (!hasText(row?.role_code) || !hasText(row.permission_code)) throw new Error('Incomplete team response');
    (matrix[row.role_code] ??= []).push(row.permission_code);
  }
  return matrix;
}

// ---- Mutations (existing rank-gated RPCs; run as the logged-in admin) ----
async function rpc(name: string, params: Record<string, unknown>): Promise<void> {
  const { error } = await requireClient().schema('api').rpc(name, params);
  if (error) throw error;
}
export async function upsertMembership(userId: string, orgObjectId: string, businessRoleCode: string): Promise<string> {
  const { data, error } = await requireClient().schema('api').rpc('rpc_upsert_membership',
    { p_target_user_id: userId, p_org_object_id: orgObjectId, p_business_role_code: businessRoleCode });
  if (error) throw error;
  return data as string;
}
export const setBusinessRole = (membershipId: string, roleCode: string) =>
  rpc('rpc_set_business_role', { p_membership_id: membershipId, p_role_code: roleCode });
export const setAdminRole = (membershipId: string, roleCode: string) =>
  rpc('rpc_set_admin_role', { p_membership_id: membershipId, p_role_code: roleCode });
export const revokeAdminRole = (membershipId: string) =>
  rpc('rpc_revoke_admin_role', { p_membership_id: membershipId });
export const deactivateMembership = (membershipId: string) =>
  rpc('rpc_deactivate_membership', { p_membership_id: membershipId });
export const grantUserPermission = (userId: string, code: string) =>
  rpc('rpc_grant_user_permission', { p_target_user_id: userId, p_permission_code: code });
export const revokeUserPermission = (userId: string, code: string) =>
  rpc('rpc_revoke_user_permission', { p_target_user_id: userId, p_permission_code: code });
/** Accorde ou retire une permission à un RÔLE métier, dans une ORG (§227, rang ≥ 30). */
export const setRolePermission = (orgObjectId: string, roleCode: string, permissionCode: string, granted: boolean) =>
  rpc('rpc_set_role_permission', {
    p_org_object_id: orgObjectId,
    p_role_code: roleCode,
    p_permission_code: permissionCode,
    p_granted: granted,
  });

/** Invite or attach an account through the server route. Resends keep the same account. */
export async function inviteUser(input: { email: string; orgObjectId: string; businessRoleCode: string; resend?: boolean }): Promise<InviteResult> {
  const client = getSupabaseClient();
  const token = (await client?.auth.getSession())?.data.session?.access_token;
  const res = await fetch('/api/admin/invite/v2', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: token ? `Bearer ${token}` : '' },
    body: JSON.stringify({ email: input.email, orgObjectId: input.orgObjectId, businessRoleCode: input.businessRoleCode, resend: input.resend === true }),
  });
  const body = await res.json().catch(() => null);
  if (res.status === 409 && body?.userId && body?.membershipId) {
    return { userId: body.userId, membershipId: body.membershipId, alreadyExisted: true, neverSignedIn: body.neverSignedIn === true };
  }
  if (!res.ok) {
    const error = rbacRouteError(res.status === 404 ? { error: 'bad_request' } : body, res.status);
    if (input.resend === true && res.status === 409 && body?.error === 'already_active') {
      throw Object.assign(error, { code: 'already_active' });
    }
    throw error;
  }
  if (!body?.userId || !body?.membershipId) throw rbacRouteError({ error: 'create_failed' }, 500);
  return { userId: body.userId, membershipId: body.membershipId, alreadyExisted: false };
}

/** Suppression DÉFINITIVE du compte (auth + cascade profil/membership/permissions).
 *  Pour un retrait d'accès réversible, utiliser deactivateMembership. */
export async function deleteUserAccount(userId: string, scope?: { actorId: string; current: () => boolean }): Promise<void> {
  const client = getSupabaseClient();
  const reply = await client?.auth.getSession();
  const session = reply?.data.session;
  if (scope && (reply?.error || !scope.current() || !session?.access_token || session.user?.id !== scope.actorId)) {
    throw new Error('FORBIDDEN');
  }
  const token = session?.access_token;
  const res = await fetch('/api/admin/delete-user', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: token ? `Bearer ${token}` : '' },
    body: JSON.stringify({ userId }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw rbacRouteError(body, res.status);
  }
}

/**
 * Erreur FR d'une route `/api/admin/*` (chantier 2026-08-28 n°4).
 *
 * Ces deux sites étaient les SEULS de tout `src/` dont le repli terminal n'était pas français mais
 * un code machine (`invite_failed`, `delete_failed`). Le correctif ne peut pas se contenter
 * d'appeler `readApiErrorMessage` : le `detail` de ces routes relaie souvent un `RAISE` de RPC
 * portant un code métier (`SELF_ACTION_FORBIDDEN`, `INSUFFICIENT_RANK`…) que la table `FRIENDLY`
 * ci-dessous traduit BEAUCOUP mieux. On la consulte donc d'abord, et on ne retombe sur la table
 * générique que si aucun code métier n'est reconnu.
 */
export function rbacRouteError(body: { detail?: string; error?: string } | null | undefined, status: number): Error {
  const raw = typeof body?.detail === 'string' ? body.detail : '';
  for (const [code, friendly] of FRIENDLY) {
    if (raw.includes(code)) return new Error(friendly);
  }
  return new Error(readApiErrorMessage(body, status));
}

const FRIENDLY: Array<[string, string]> = [
  ['SELF_ACTION_FORBIDDEN', 'Un administrateur ne peut pas modifier son propre rôle ou ses permissions — demandez à un autre admin.'],
  ['INSUFFICIENT_RANK', "Vous n'avez pas un rang d'administration suffisant pour cette action."],
  ['RANK_VIOLATION', 'Action impossible sur un membre de rang égal ou supérieur au vôtre.'],
  ['INVARIANT_VIOLATION', "Un rôle admin exige d'abord un rôle métier actif."],
  ['INVALID_ORG', "Organisation cible invalide."],
  ['FORBIDDEN', "Action non autorisée pour votre rôle."],
  ['NOT_FOUND', "Élément introuvable (le membre ou l'objet n'existe pas / plus)."],
];
export function friendlyRbacError(err: { message?: string } | null | undefined): string {
  const msg = err?.message ?? '';
  for (const [code, friendly] of FRIENDLY) if (msg.includes(code)) return friendly;
  return msg || 'Action impossible.';
}
