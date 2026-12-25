'use client';
import { useEffect, useState, useCallback, useLayoutEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useSessionStore } from '@/store/session-store';
import { canAdministerTeam } from '@/store/session-selectors';
import {
  listOrgMembers,
  listBusinessRoles,
  listAdminRoles,
  listPermissionCatalog,
  listRolePermissions,
  setBusinessRole,
  setAdminRole,
  revokeAdminRole,
  deactivateMembership,
  deleteUserAccount,
  friendlyRbacError,
  type OrgMember,
  type RefRole,
  type RefPermission,
} from '@/services/rbac';
import type { MemberRef, RoleMatrix } from '@/features/team/role-permission-matrix';
import { listTeamOrgs, type OrgSummary } from '@/services/orgs';
import { MembersTable } from '@/features/team/MembersTable';
import { RoleSelect } from '@/features/team/RoleSelect';
import { InviteMemberDialog } from '@/features/team/InviteMemberDialog';
import { isVisibleTeamPermission, MemberPermissionsDrawer } from '@/features/team/MemberPermissionsDrawer';
import { OrgRolePermissionsModal } from '@/features/team/OrgRolePermissionsModal';
import { MemberProfileModal } from '@/features/team/MemberProfileModal';
import { businessRoleLabel, reviewRoleChange } from '@/features/team/permission-presets';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ShieldCheck } from 'lucide-react';
import { strictErrorMessage } from '../lib/strict-error-message';

type Session = ReturnType<typeof useSessionStore.getState>;
function teamScope(s: Session) {
  return JSON.stringify([s.userId, s.orgId, s.role, s.adminRank, s.status, s.demoMode, s.isTestRealm,
    s.isSandboxDiscovery, s.authAuthority?.userId, s.authAuthority?.hydrated, s.authAuthority?.epoch]);
}

// A bookmark requests one team. Never substitute another team for an invalid target.
function chooseTeam(ids: string[], sessionOrg: string | null) {
  const requested = new URLSearchParams(window.location.search).getAll('org');
  const id = requested.length ? requested[0] : sessionOrg ?? ids[0];
  return requested.length <= 1 && id?.trim() && ids.includes(id) ? id : null;
}

type TeamData = {
  revision: number;
  members?: OrgMember[];
  matrix?: RoleMatrix;
  business?: RefRole[];
  admin?: RefRole[];
  permissions?: RefPermission[];
  error?: string;
  unavailable?: boolean;
  refreshingInvite?: boolean;
};

export default function TeamAdminPage() {
  const identity = useSessionStore(teamScope);
  const [generation, advance] = useState(0);
  const latest = useRef(0);
  // Invalidate immediately, even when React batches an A → B → A transition.
  useLayoutEffect(() => useSessionStore.subscribe((next, prev) => {
    if (teamScope(next) !== teamScope(prev)) advance(++latest.current);
  }), []);
  const live = useCallback(() => latest.current === generation && teamScope(useSessionStore.getState()) === identity,
    [generation, identity]);
  return <ScopedTeam key={JSON.stringify([identity, generation])} live={live} />;
}

function ScopedTeam({ live }: { live: () => boolean }) {
  const role = useSessionStore((s) => s.role);
  const adminRank = useSessionStore((s) => s.adminRank);
  const orgId = useSessionStore((s) => s.orgId);
  const userId = useSessionStore((s) => s.userId);
  const subject = useSessionStore((s) => s.authAuthority);
  const status = useSessionStore((s) => s.status);
  const allowed = status === 'ready' && !!userId && subject?.userId === userId && subject.hydrated
    && canAdministerTeam({ role, adminRank });
  const isSuperuser = role === 'owner' || role === 'super_admin';
  const [orgs, setOrgs] = useState<OrgSummary[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [discoveryFailed, setDiscoveryFailed] = useState(false);
  const [selection, setSelection] = useState<{ org: string | null; version: number }>({ org: null, version: 0 });
  const selected = useRef(selection);
  const effectiveOrgId = selection.org;
  const revision = useRef(0);
  const [data, setData] = useState<TeamData>({ revision: 0 });
  const { members = [], matrix: roleMatrix = {}, business: bizRoles = [], admin: adminRoles = [], permissions: catalog = [] } = data;
  const teamHeading = useRef<HTMLHeadingElement>(null);
  const orgSelector = useRef<HTMLSelectElement>(null);

  // Écran de réglage des permissions par rôle métier (§227) — portée ORG, surface séparée.
  const [roleMatrixOpen, setRoleMatrixOpen] = useState(false);
  // Les deux identifiants doivent encore correspondre après un rechargement.
  const [managed, setManaged] = useState<OrgMember | null>(null);
  const [editingProfile, setEditingProfile] = useState<OrgMember | null>(null);
  // Membre en attente de confirmation de désactivation (null = aucune ; remplace window.confirm).
  const [confirmDeactivate, setConfirmDeactivate] = useState<OrgMember | null>(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  // Membre en attente de confirmation de suppression DÉFINITIVE (compte auth + cascade).
  const [confirmDelete, setConfirmDelete] = useState<OrgMember | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const reset = useCallback((refreshingInvite = false) => {
    setData({ revision: ++revision.current, refreshingInvite });
    setConfirmDeactivate(null);
    setConfirmDelete(null);
    setDeactivateBusy(false);
    setDeleteBusy(false);
  }, []);

  const activate = useCallback((org: string | null) => {
    if (!live()) return;
    setDiscoveryFailed(!org);
    if (selected.current.org === org) return;
    selected.current = { org, version: selected.current.version + 1 };
    reset();
    setRoleMatrixOpen(false);
    setManaged(null);
    setEditingProfile(null);
    setSelection(selected.current);
  }, [live, reset]);

  useEffect(() => {
    if (!allowed || !live()) return;
    let valid = true;
    const discover = async () => {
      try {
        const rows = isSuperuser ? await listTeamOrgs() : [];
        if (!valid || !live()) return;
        const ids = isSuperuser ? rows.map(row => row.id) : orgId ? [orgId] : [];
        if (new Set(ids).size !== ids.length || ids.some(id => !id.trim())) throw Error('Organisation non confirmée.');
        const navigate = () => activate(chooseTeam(ids, orgId));
        setOrgs(rows);
        navigate();
        window.addEventListener('popstate', navigate);
        remove = () => window.removeEventListener('popstate', navigate);
      } catch {
        if (valid && live()) { setOrgs([]); activate(null); }
      }
    };
    let remove: (() => void) | undefined;
    void discover();
    return () => { valid = false; remove?.(); };
  }, [allowed, isSuperuser, orgId, attempt, activate, live]);

  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const reload = useCallback((refreshingInvite = false) => {
    if (!mounted.current || !live() || selected.current !== selection || !effectiveOrgId) return;
    reset(refreshingInvite);
    const token = revision.current;
    const relevant = () => mounted.current && live() && revision.current === token;
    const load = async (read: () => Promise<Partial<TeamData>>, roster = false) => {
      try {
        const result = await read();
        if (relevant()) setData(prev => ({ ...prev, ...result }));
      } catch (e) {
        if (!relevant()) return;
        if (roster) setEditingProfile(null);
        setRoleMatrixOpen(false);
        setManaged(null);
        setData(prev => ({ ...prev, refreshingInvite: false,
          ...(roster ? { error: strictErrorMessage(e, '') || 'Erreur de chargement' } : { unavailable: true }) }));
      }
    };
    void load(async () => {
      const rows = await listOrgMembers(effectiveOrgId);
      if (new Set(rows.map(m => m.membershipId)).size !== rows.length ||
          new Set(rows.map(m => m.userId)).size !== rows.length) throw Error('Liste de membres invalide.');
      if (relevant()) setEditingProfile(prev => prev ? rows.find(m =>
        m.membershipId === prev.membershipId && m.userId === prev.userId) ?? null : null);
      return { members: rows };
    }, true);
    void load(async () => ({ matrix: await listRolePermissions(effectiveOrgId) }));
    const catalogRows = <T extends { code: string }>(rows: T[]) => {
      if (!Array.isArray(rows) || rows.some(row => typeof row?.code !== 'string' || !row.code.trim()) ||
          new Set(rows.map(row => row.code)).size !== rows.length) throw Error('Catalogue invalide.');
      return rows;
    };
    void load(async () => ({ business: catalogRows(await listBusinessRoles()) }));
    void load(async () => ({ admin: catalogRows(await listAdminRoles()) }));
    void load(async () => ({ permissions: catalogRows(await listPermissionCatalog()) }));
  }, [live, selection, effectiveOrgId, reset]);

  useEffect(() => { reload(); }, [reload]);
  const current = () => mounted.current && live() && selected.current === selection && revision.current === data.revision;
  const businessReady = !!(data.members && data.matrix && data.business && data.permissions);
  const adminReady = !!(data.members && data.matrix && data.admin);
  function retry() {
    if (!current()) return;
    if (discoveryFailed) { setDiscoveryFailed(false); setAttempt(value => value + 1); }
    else reload();
    (orgSelector.current ?? teamHeading.current)?.focus();
  }

  // Caller's effective admin rank (superuser/owner → Infinity so all ranks are assignable).
  const callerRank = (role === 'owner' || role === 'super_admin') ? Infinity : (adminRank ?? 0);

  const managing = managed ? members.find(m => m.membershipId === managed.membershipId && m.userId === managed.userId) ?? null : null;

  // Réglage des permissions par rôle : org_admin rang >= 30, owner ou superuser.
  const canManageOrgDefaults = role === 'owner' || role === 'super_admin' || (adminRank ?? 0) >= 30;

  // Projection minimale du roster pour la matrice : elle doit pouvoir NOMMER qui bascule.
  const memberRefs: MemberRef[] = members.map((m) => ({
    userId: m.userId,
    displayName: m.displayName ?? m.email ?? m.userId,
    businessRoleCode: m.businessRoleCode,
    individualCodes: m.permissionCodes,
  }));

  /**
   * §227 — dire ce que le changement de rôle FAIT, maintenant qu'il fait quelque chose.
   *
   * Ce bloc annonçait l'inverse : « le rôle seul n'accorde aucun droit », et proposait
   * d'appliquer un préréglage à la main. Le rôle confère désormais ses droits immédiatement
   * (table `org_role_permission`). Ce qui mérite une alerte a changé de camp : ce n'est plus
   * ce que le rôle N'A PAS donné, c'est ce que la RÉTROGRADATION N'A PAS retiré — les
   * exceptions individuelles, accordées nommément, survivent au changement d'étiquette.
   */
  function announceRoleChange(m: OrgMember, code: string) {
    const { granted, residualExceptions } = reviewRoleChange(code, m.permissionCodes, roleMatrix);
    const roleLabel = businessRoleLabel(code);
    const who = m.displayName ?? m.email ?? 'Ce membre';

    if (residualExceptions.length > 0) {
      const visibleExceptions = residualExceptions.filter(isVisibleTeamPermission);
      toast.warning(
        `${who} conserve ${residualExceptions.length} droit${residualExceptions.length > 1 ? 's' : ''} au-delà du rôle ${roleLabel}.`,
        {
          duration: Infinity,
          description:
            'Accordés en exception individuelle, ils ne sont PAS retirés par le changement de rôle.'
            + (visibleExceptions.length > 0 ? ` À révoquer dans « Permissions » : ${visibleExceptions.join(', ')}.` : ''),
        },
      );
      return;
    }

    toast.success(
      granted.length > 0
        ? `Rôle ${roleLabel} : ${granted.length} droit${granted.length > 1 ? 's' : ''} appliqué${granted.length > 1 ? 's' : ''}.`
        : `Rôle ${roleLabel} : lecture seule, aucun droit d’écriture.`,
    );
  }

  async function mutate(member: OrgMember, write: () => Promise<void>, success: () => void) {
    if (!current() || !effectiveOrgId || member.userId === userId || !members.includes(member)) return;
    try {
      await write();
      if (current()) success();
    } catch (e) {
      if (current()) toast.error(friendlyRbacError(e as { message?: string }));
    } finally {
      if (current()) reload();
    }
  }

  function changeBusinessRole(m: OrgMember, code: string) {
    if (!businessReady || !bizRoles.some(r => r.code === code)) return;
    return mutate(m, () => setBusinessRole(m.membershipId, code), () => {
      toast.success('Rôle métier mis à jour.');
      announceRoleChange(m, code);
    });
  }

  function changeAdminRole(m: OrgMember, code: string | null) {
    if (!adminReady || (code !== null && !adminRoles.some(r => r.code === code && r.rank != null && r.rank < callerRank))) return;
    return mutate(m, () => code === null ? revokeAdminRole(m.membershipId) : setAdminRole(m.membershipId, code),
      () => toast.success('Rôle admin mis à jour.'));
  }

  function doDelete(m: OrgMember) {
    if (!isSuperuser || deleteBusy || !userId || (m.isPlatformSuperuser && role !== 'owner')) return;
    return mutate(m, () => {
      setDeleteBusy(true);
      return deleteUserAccount(m.userId, { actorId: userId, current });
    }, () => toast.success('Compte supprimé définitivement.'));
  }

  function doDeactivate(m: OrgMember) {
    if (deactivateBusy) return;
    return mutate(m, () => {
      setDeactivateBusy(true);
      return deactivateMembership(m.membershipId);
    }, () => toast.success('Membre désactivé.'));
  }

  if (!allowed) {
    return (
      <section className="settings-pane">
        <div className="notice notice--warn">Accès réservé aux administrateurs d’organisation.</div>
      </section>
    );
  }
  return (
    <section className="settings-pane">
      <div className="settings-pane__head">
        <div>
          <h2 ref={teamHeading} tabIndex={-1}>Équipe</h2>
          <p>Membres de votre organisation, rôles et permissions.</p>
        </div>
        <div className="settings-pane__actions">
          {canManageOrgDefaults && businessReady && (
            <button type="button" className="ghost-button" onClick={() => setRoleMatrixOpen(true)}>
              <ShieldCheck size={14} aria-hidden /> Permissions par rôle
            </button>
          )}
          {canManageOrgDefaults ? (
            effectiveOrgId && (businessReady || data.refreshingInvite) && (
              <InviteMemberDialog key={selection.version} orgId={effectiveOrgId} orgName={orgs.find(o => o.id === effectiveOrgId)?.name} onDone={() => { if (current()) reload(true); }} />
            )
          ) : (
            <>
              <span className="badge badge--info badge--xs" title="Inviter un membre nécessite le rang ≥ 30">rang ≥ 30</span>
              <button type="button" className="primary-button" disabled title="Réservé aux administrateurs de rang ≥ 30">
                Inviter
              </button>
            </>
          )}
        </div>
      </div>

      {isSuperuser && orgs.length > 1 && (
        <label className="field-block" htmlFor="team-org">
          <span>Organisation</span>
          <select ref={orgSelector} id="team-org" className="select" value={effectiveOrgId ?? ''}
            onChange={(e) => {
              const id = e.currentTarget.value;
              if (current() && orgs.some(org => org.id === id)) activate(id);
            }}>
            {!effectiveOrgId && <option value="" disabled>—</option>}
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
      )}

      {(data.error || discoveryFailed || data.unavailable) && (
        <div className="inline-alert inline-alert--danger">
          <span role="alert">{data.error || (discoveryFailed ? 'Organisation non confirmée.' : 'Droits indisponibles pour cette organisation.')}</span>
          <button type="button" className="ghost-button" onClick={retry}>Réessayer</button>
        </div>
      )}
      {!discoveryFailed && !data.error && (!data.members ? <p className="muted">Chargement…</p>
        : (
          <MembersTable
            members={members}
            currentUserId={userId}
            onManagePermissions={businessReady ? setManaged : undefined}
            onEditProfile={canManageOrgDefaults ? setEditingProfile : undefined}
            onDeactivate={(m) => setConfirmDeactivate(m)}
            // SEC-01 (audit sécurité 2026-09-05) : la suppression définitive traverse toutes les
            // organisations — capacité PLATEFORME (owner/super_admin), jamais un rang d'ORG local
            // (`canManageOrgDefaults` inclut le rang ≥ 30, qui ne garde que « Désactiver »).
            onDelete={isSuperuser ? (m) => setConfirmDelete(m) : undefined}
            callerIsOwner={role === 'owner'}
          >
            {(m, isSelf) => ({
              business: (
                <RoleSelect
                  value={m.businessRoleCode}
                  options={bizRoles}
                  callerRank={callerRank}
                  disabled={isSelf || !businessReady}
                  label={`Rôle métier de ${m.displayName ?? m.email ?? 'ce membre'}`}
                  onChange={(c) => { if (c) void changeBusinessRole(m, c); }}
                />
              ),
              admin: (
                <RoleSelect
                  value={m.adminRoleCode}
                  options={adminRoles}
                  callerRank={callerRank}
                  includeNone
                  disabled={isSelf || !adminReady}
                  label={`Rôle admin de ${m.displayName ?? m.email ?? 'ce membre'}`}
                  onChange={(c) => void changeAdminRole(m, c)}
                />
              ),
            })}
          </MembersTable>
        ))}
      <MemberPermissionsDrawer
        key={'MemberPermissionsDrawer-' + selection.version}
        member={businessReady ? managing : null}
        catalog={catalog}
        roleMatrix={roleMatrix}
        onOpenRoleMatrix={canManageOrgDefaults ? () => { setManaged(null); setRoleMatrixOpen(true); } : undefined}
        onClose={() => setManaged(null)}
        onChanged={() => { if (current()) reload(); }}
      />
      <OrgRolePermissionsModal
        key={'OrgRolePermissionsModal-' + selection.version}
        open={businessReady && roleMatrixOpen}
        orgId={effectiveOrgId ?? ''}
        catalog={catalog}
        roles={bizRoles}
        matrix={roleMatrix}
        members={memberRefs}
        onClose={() => setRoleMatrixOpen(false)}
        onChanged={() => { if (current()) reload(); }}
      />
      <MemberProfileModal
        key={'MemberProfileModal-' + selection.version}
        member={data.members ? editingProfile : null}
        canEditPlatformRole={role === 'owner'}
        onClose={() => setEditingProfile(null)}
        onSaved={() => { if (current()) reload(); }}
      />

      <ConfirmDialog
        key={'deactivate-' + selection.version}
        open={Boolean(confirmDeactivate)}
        tone="danger"
        title="Désactiver ce membre ?"
        confirmLabel="Désactiver"
        busy={deactivateBusy}
        message={
          confirmDeactivate
            ? `${confirmDeactivate.displayName ?? confirmDeactivate.email ?? 'Ce membre'} perdra l’accès à l’organisation. Son compte peut être réactivé ultérieurement.`
            : ''
        }
        onCancel={() => setConfirmDeactivate(null)}
        onConfirm={() => confirmDeactivate && void doDeactivate(confirmDeactivate)}
      />

      <ConfirmDialog
        key={'delete-' + selection.version}
        open={Boolean(confirmDelete)}
        tone="danger"
        title="Supprimer définitivement ce compte ?"
        confirmLabel="Supprimer définitivement"
        busy={deleteBusy}
        message={
          confirmDelete
            ? `Le compte plateforme de ${confirmDelete.displayName ?? confirmDelete.email ?? 'ce membre'} sera supprimé définitivement, avec TOUTES ses adhésions à des organisations (pas seulement celle-ci). Cette action est irréversible — pour un retrait temporaire, utilisez « Désactiver ».`
            : ''
        }
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && void doDelete(confirmDelete)}
      />
    </section>
  );
}
