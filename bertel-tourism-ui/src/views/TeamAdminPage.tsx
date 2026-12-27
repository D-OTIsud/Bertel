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
import { memberActions, type MemberAction } from '@/features/team/member-actions';
import { RoleSelect } from '@/features/team/RoleSelect';
import { InviteMemberDialog } from '@/features/team/InviteMemberDialog';
import { isVisibleTeamPermission, MemberPermissionsDrawer } from '@/features/team/MemberPermissionsDrawer';
import { OrgRolePermissionsModal } from '@/features/team/OrgRolePermissionsModal';
import { MemberProfileModal } from '@/features/team/MemberProfileModal';
import { businessRoleLabel, reviewRoleChange } from '@/features/team/permission-presets';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ShieldCheck } from 'lucide-react';
import { strictErrorMessage } from '../lib/strict-error-message';
import { MemberRolesDialog } from '@/features/team/MemberRolesDialog';
import { useMediaQuery } from '@/hooks/useMediaQuery';

// Un seul « Annuler » à la fois : un nouveau changement remplace le précédent.
const UNDO_TOAST = 'team-role-undo';

/** `admin: undefined` = inchangé, `null` = retiré. */
type RoleChange = { business?: string; admin?: string | null };
type RoleUndo = { scope: { org: string | null; version: number }; membershipId: string; userId: string; applied: string; previous: string };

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
  // Changement de rôle en attente de confirmation : rôle d'administration (il ouvre la gestion
  // d'équipe), premier rôle métier (rien à annuler ensuite) ou saisie faite dans « Modifier ».
  const [pendingRoles, setPendingRoles] = useState<({ membershipId: string; userId: string } & RoleChange) | null>(null);
  // Téléphone : membre ouvert par « Modifier ».
  const [editingRoles, setEditingRoles] = useState<OrgMember | null>(null);
  const phone = useMediaQuery('(max-width: 640px)');
  // Membre en attente de confirmation de désactivation (null = aucune ; remplace window.confirm).
  const [confirmDeactivate, setConfirmDeactivate] = useState<OrgMember | null>(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  // Membre en attente de confirmation de suppression DÉFINITIVE (compte auth + cascade).
  const [confirmDelete, setConfirmDelete] = useState<OrgMember | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const reset = useCallback((refreshingInvite = false) => {
    setData({ revision: ++revision.current, refreshingInvite });
    setPendingRoles(null);
    setEditingRoles(null);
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
    toast.dismiss(UNDO_TOAST);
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
  // Quitter l'écran ou changer de session retire aussi l'« Annuler » affiché.
  useEffect(() => () => { toast.dismiss(UNDO_TOAST); }, []);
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

  const roleName = (list: RefRole[], code: string | null) =>
    code === null ? 'aucun' : list.find(r => r.code === code)?.name ?? code;
  const canAssignAdminRole = (code: string | null) =>
    adminReady && (code === null || adminRoles.some(r => r.code === code && r.rank != null && r.rank < callerRank));

  // Un seul changement de rôle à la fois, jusqu'au rechargement : sinon le retour du second se perd
  // et « Annuler » vise un rôle dépassé. La référence bloque à l'instant, l'état grise les commandes.
  const roleWrite = useRef(false);
  const [savingRole, setSavingRole] = useState(false);
  async function withRoleLock(run: () => Promise<unknown>) {
    if (roleWrite.current) return;
    roleWrite.current = true;
    setSavingRole(true);
    try {
      await run();
    } finally {
      roleWrite.current = false;
      if (mounted.current) setSavingRole(false);
    }
  }

  // Seul un rôle métier qui en remplace un autre part sans confirmation : il peut être annulé.
  function requestRoleChange(m: OrgMember, change: RoleChange, fromEditor = false) {
    if (roleWrite.current) return;
    const business = change.business && change.business !== m.businessRoleCode && businessReady
      && bizRoles.some(r => r.code === change.business) ? change.business : undefined;
    const admin = change.admin !== undefined && change.admin !== m.adminRoleCode && canAssignAdminRole(change.admin)
      ? change.admin : undefined;
    if (business === undefined && admin === undefined) return;
    if (fromEditor || admin !== undefined || !m.businessRoleCode) {
      setPendingRoles({ membershipId: m.membershipId, userId: m.userId, business, admin });
    } else {
      void applyRoleChange(m, { business });
    }
  }

  function applyRoleChange(m: OrgMember, { business, admin }: RoleChange) {
    // L'organisation et la session du geste, revérifiées avant le second envoi.
    const sameContext = () => live() && selected.current === selection;
    const partial = (reason: string) => toast.warning(live()
      ? `Rôle métier de ${m.displayName ?? m.email ?? 'ce membre'} enregistré, mais pas son rôle admin : ${reason}`
      : `Rôle métier enregistré, mais pas le rôle admin : ${reason}`, { duration: Infinity });
    let adminSaved = false;
    return withRoleLock(() => mutate(m, async () => {
      if (business) {
        await setBusinessRole(m.membershipId, business);
        // Annoncé avant le rôle admin : un échec de celui-ci laisse « Annuler » disponible.
        if (current()) announceBusinessRole(m, business);
      }
      if (admin === undefined) return;
      if (business && !sameContext()) {
        partial(live() ? 'l’organisation a changé entre-temps.' : 'la session a changé entre-temps.');
        return;
      }
      try {
        await (admin === null ? revokeAdminRole(m.membershipId) : setAdminRole(m.membershipId, admin));
        adminSaved = true;
      } catch (e) {
        if (!business) throw e;
        partial(friendlyRbacError(e as { message?: string }));
      }
    }, () => { if (adminSaved) toast.success('Rôle admin mis à jour.'); }));
  }

  function announceBusinessRole(m: OrgMember, code: string) {
    const previous = m.businessRoleCode;
    const message = `Rôle métier de ${m.displayName ?? m.email ?? 'ce membre'} : ${roleName(bizRoles, code)}.`;
    if (previous) {
      const undo = { scope: selected.current, membershipId: m.membershipId, userId: m.userId, applied: code, previous };
      toast.success(message, {
        id: UNDO_TOAST,
        duration: 10_000,
        action: {
          label: 'Annuler',
          onClick: (event) => {
            // Pendant un autre enregistrement, le message reste : « Annuler » attend son tour.
            if (roleWrite.current) {
              event.preventDefault();
              toast.warning('Un autre changement s’enregistre : réessayez « Annuler » dans un instant.');
              return;
            }
            void undoBusinessRole(undo);
          },
        },
      });
    } else {
      toast.dismiss(UNDO_TOAST);
      toast.success(message);
    }
    announceRoleChange(m, code);
  }

  const reloadRef = useRef(reload);
  useLayoutEffect(() => { reloadRef.current = reload; }, [reload]);

  // Lié à son organisation, à son membre et au rôle posé : il n'écrase jamais une affectation plus
  // récente. La liste est relue juste avant d'écrire, car un autre administrateur a pu agir.
  async function undoBusinessRole({ scope, membershipId, userId: memberId, applied, previous }: RoleUndo) {
    const still = () => live() && selected.current === scope;
    const org = scope.org;
    if (!still() || !org) return;
    await withRoleLock(async () => {
      try {
        const now = (await listOrgMembers(org)).find(r => r.membershipId === membershipId && r.userId === memberId);
        if (!still()) return;
        if (!now?.isActive || now.businessRoleCode !== applied) {
          toast.error('Rien n’a été annulé : l’affectation de ce membre a changé depuis.');
          return;
        }
        await setBusinessRole(membershipId, previous);
        if (still()) toast.success('Rôle métier rétabli.');
      } catch (e) {
        if (still()) toast.error(friendlyRbacError(e as { message?: string }));
      } finally {
        if (still()) reloadRef.current();
      }
    });
  }

  const pendingMember = pendingRoles
    ? members.find(m => m.membershipId === pendingRoles.membershipId && m.userId === pendingRoles.userId) ?? null
    : null;

  // Les autres réglages de « Modifier » : chacun garde sa fenêtre et sa confirmation.
  const editing = editingRoles;
  const actionButtons: Record<MemberAction, { label: string; tone?: 'danger'; run: (m: OrgMember) => void }> = {
    rights: { label: 'Droits', run: setManaged },
    profile: { label: 'Nom et adresse', run: setEditingProfile },
    deactivate: { label: 'Désactiver', tone: 'danger', run: setConfirmDeactivate },
    delete: { label: 'Supprimer', tone: 'danger', run: setConfirmDelete },
  };
  const editorActions = editing ? memberActions(editing, {
    businessReady, canEditProfile: canManageOrgDefaults, isSuperuser, isOwner: role === 'owner',
  }).map((id) => ({
    label: actionButtons[id].label,
    tone: actionButtons[id].tone,
    onClick: () => { setEditingRoles(null); actionButtons[id].run(editing); },
  })) : [];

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
            onOpen={setEditingRoles}
            busy={savingRole}
            compact={phone ? {
              roleNames: (m) => [
                m.businessRoleCode ? roleName(bizRoles, m.businessRoleCode) : 'Sans rôle métier',
                ...(m.adminRoleCode ? [roleName(adminRoles, m.adminRoleCode)] : []),
              ],
            } : undefined}
          >
            {(m, isSelf) => ({
              business: (
                <RoleSelect
                  value={m.businessRoleCode}
                  options={bizRoles}
                  callerRank={callerRank}
                  disabled={isSelf || !businessReady || savingRole}
                  label={`Rôle métier de ${m.displayName ?? m.email ?? 'ce membre'}`}
                  onChange={(business) => { if (business) requestRoleChange(m, { business }); }}
                />
              ),
              admin: (
                <RoleSelect
                  value={m.adminRoleCode}
                  options={adminRoles}
                  callerRank={callerRank}
                  includeNone
                  disabled={isSelf || !adminReady || savingRole}
                  label={`Rôle admin de ${m.displayName ?? m.email ?? 'ce membre'}`}
                  onChange={(admin) => requestRoleChange(m, { admin })}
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

      <MemberRolesDialog
        key={'MemberRolesDialog-' + selection.version}
        member={editingRoles}
        businessRoles={bizRoles}
        adminRoles={adminRoles}
        callerRank={callerRank}
        businessReady={businessReady}
        adminReady={adminReady}
        actions={editorActions}
        onClose={() => setEditingRoles(null)}
        onSave={(m, change) => { setEditingRoles(null); requestRoleChange(m, change, true); }}
      />

      <ConfirmDialog
        key={'roles-' + selection.version}
        open={Boolean(pendingMember)}
        title={pendingRoles?.admin === undefined ? 'Changer le rôle métier ?'
          : pendingRoles.business ? 'Changer les rôles ?' : 'Changer le rôle d’administration ?'}
        confirmLabel={pendingRoles?.business && pendingRoles.admin !== undefined ? 'Changer les rôles' : 'Changer le rôle'}
        message={pendingRoles && pendingMember ? (
          <>
            <strong>{pendingMember.displayName ?? pendingMember.email ?? 'Ce membre'}</strong>
            <ul>
              {pendingRoles.business && (
                <li>Rôle métier : {roleName(bizRoles, pendingMember.businessRoleCode)} → {roleName(bizRoles, pendingRoles.business)}</li>
              )}
              {pendingRoles.admin !== undefined && (
                <li>Rôle admin : {roleName(adminRoles, pendingMember.adminRoleCode)} → {roleName(adminRoles, pendingRoles.admin)}</li>
              )}
            </ul>
            {pendingRoles.business && !pendingMember.businessRoleCode && (
              <p>Ce membre n’avait pas de rôle métier : ce changement ne pourra pas être annulé depuis le message.</p>
            )}
            {pendingRoles.admin !== undefined && <p>Le rôle admin règle l’accès à la gestion de l’équipe.</p>}
          </>
        ) : ''}
        onCancel={() => setPendingRoles(null)}
        onConfirm={() => {
          if (!pendingRoles || !pendingMember) return;
          setPendingRoles(null);
          void applyRoleChange(pendingMember, pendingRoles);
        }}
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
