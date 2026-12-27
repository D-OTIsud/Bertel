'use client';
import { ShieldCheck } from 'lucide-react';
import type { OrgMember } from '@/services/rbac';
import { resolveRoleLabel } from '@/utils/labels';
import { formatLastSeen } from './format-last-seen';

/** Shape returned by the `children` render-prop — controls both role cells. */
export interface RoleCells { business: React.ReactNode; admin: React.ReactNode; }

// §227 — les deux voies d'accès comptent, sinon le compte rassure à tort : un Éditeur qui ne tient
// ses droits que de son rôle afficherait « 0 permission ». L'UNION : un droit à la fois conféré et
// accordé en exception ne compte qu'une fois. Miroir exact de `api.user_has_permission`.
const rightsCount = (m: OrgMember) => new Set([...m.permissionCodes, ...m.rolePermissionCodes]).size;

/** Sans nom propre (l'adresse fait office de nom), elle ne s'écrit qu'une fois. */
function MemberIdentity({ member: m, isSelf }: { member: OrgMember; isSelf: boolean }) {
  const name = m.displayName && m.displayName !== m.email ? m.displayName : null;
  return (
    <>
      <div className="members-table__name">
        <span>{name ?? m.email ?? m.userId}</span>
        {isSelf && <span className="badge badge--info badge--xs">vous-même</span>}
      </div>
      {name && <div className="members-table__mail">{m.email ?? m.userId}</div>}
    </>
  );
}

export function MembersTable({ members, currentUserId, onOpen, busy, compact, children }: {
  members: OrgMember[];
  currentUserId: string | null;
  /** « Modifier » : rôles, droits, identité, désactivation et suppression d'un autre membre. */
  onOpen?: (m: OrgMember) => void;
  busy?: boolean;
  /** Téléphone : le rôle en toutes lettres et le nombre de droits, sans sélecteurs. */
  compact?: { roleNames: (m: OrgMember) => string[] };
  /** When provided, renders interactive role selects in the Rôle métier + Rôle admin cells. */
  children?: (m: OrgMember, isSelf: boolean) => RoleCells;
}) {
  const modifyButton = (m: OrgMember) => (
    <button type="button" className="ghost-button members-perm-btn" onClick={() => onOpen?.(m)} disabled={busy}
      aria-label={`Modifier ${m.displayName ?? m.email ?? 'ce membre'}`}>
      Modifier
    </button>
  );
  if (members.length === 0) return <p className="muted">Aucun membre actif.</p>;
  if (compact) {
    return (
      <ul className="members-cards">
        {members.map((m) => {
          const isSelf = m.userId === currentUserId;
          const count = rightsCount(m);
          const rights = m.isPlatformSuperuser ? 'tous les droits'
            : count === 0 ? 'aucun droit' : `${count} droit${count > 1 ? 's' : ''}`;
          return (
            <li key={m.membershipId} className="members-card">
              <MemberIdentity member={m} isSelf={isSelf} />
              <p className="members-card__role">{[...compact.roleNames(m), rights].join(' · ')}</p>
              {!isSelf && modifyButton(m)}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    // Le conteneur décide de la mise en cartes (@container) : la place libre, pas la fenêtre.
    <div className="members-table-wrap">
    <table className="data-table members-table">
      <thead>
        <tr>
          <th scope="col">Membre</th>
          <th scope="col">Rôle métier</th>
          <th scope="col">Rôle admin</th>
          <th scope="col">Permissions</th>
          <th scope="col">Dernière activité</th>
          <th scope="col" className="data-table__actions"></th>
        </tr>
      </thead>
      <tbody>
        {members.map((m) => {
          const isSelf = m.userId === currentUserId;
          const cells = children ? children(m, isSelf) : null;
          const count = rightsCount(m);
          const roleCount = m.rolePermissionCodes.length;
          const lastSeen = formatLastSeen(m.lastSeenAt);
          return (
            <tr key={m.membershipId}>
              <td>
                <MemberIdentity member={m} isSelf={isSelf} />
              </td>
              <td data-label="Rôle métier">{cells ? cells.business : (m.businessRoleCode ? resolveRoleLabel(m.businessRoleCode) : '—')}</td>
              <td data-label="Rôle admin">{cells ? cells.admin : (m.adminRoleCode ? resolveRoleLabel(m.adminRoleCode) : '—')}</td>
              <td data-label="Permissions">
                <span className={count > 0 ? 'members-table__rights' : 'members-table__rights muted'}>
                  <ShieldCheck size={13} aria-hidden /> {count} permission{count > 1 ? 's' : ''}
                </span>
                {/* Accès qui ne passe PAS par le compteur. Le superuser plateforme ouvre tout.
                    Le rôle d'administration, lui, ouvrait aussi TOUTE l'écriture CRM jusqu'au
                    2026-08-31 — 17j l'a fermé (arbitrage PO : « un lecteur ne doit jamais écrire
                    le CRM »), il ne donne plus que la gestion d'équipe. La pastille reste : un
                    rang admin ≥ 30 peut s'accorder des permissions, ce que le compteur ne dit pas. */}
                <div className="members-table__access">
                  {m.isPlatformSuperuser && (
                    <span
                      className="badge badge--warn badge--xs"
                      title="Superuser plateforme : accès total, indépendamment des permissions et du rôle d’ORG"
                    >
                      superuser
                    </span>
                  )}
                  {m.adminRoleCode && (
                    <span
                      className="badge badge--info badge--xs"
                      title="Rôle d’administration d’ORG : gestion de l’équipe. À partir du rang 30, ce membre peut s’accorder des permissions. Il n’ouvre plus l’écriture CRM (17j)."
                    >
                      + rôle admin
                    </span>
                  )}
                  {roleCount > 0 && (
                    <span
                      className="badge badge--xs"
                      title="Droits conférés par le rôle métier — ils se règlent dans « Permissions par rôle », pas depuis cette fiche"
                    >
                      dont {roleCount} par le rôle
                    </span>
                  )}
                </div>
              </td>
              <td data-label="Dernière activité">
                {lastSeen ? (
                  <>
                    <div className="members-table__seen">{lastSeen.absolute}</div>
                    <div className="members-table__mail">{lastSeen.relative}</div>
                  </>
                ) : (
                  <span className="muted" title="Ce compte ne s'est jamais connecté">Jamais</span>
                )}
              </td>
              <td className="data-table__actions">
                {!isSelf && onOpen && modifyButton(m)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
}
