'use client';

// Sur téléphone, « Modifier » rassemble les réglages d'un membre. Les rôles sont un brouillon : rien
// ne part avant la confirmation que demande l'écran.
import { useState } from 'react';
import { Modal } from '@/components/common/Modal';
import type { OrgMember, RefRole } from '@/services/rbac';
import { RoleSelect } from './RoleSelect';
import { formatLastSeen } from './format-last-seen';

export function MemberRolesDialog({ member, businessRoles, adminRoles, callerRank, businessReady, adminReady, actions, onSave, onClose }: {
  member: OrgMember | null;
  businessRoles: RefRole[];
  adminRoles: RefRole[];
  callerRank: number;
  businessReady: boolean;
  adminReady: boolean;
  actions: { label: string; tone?: 'danger'; onClick: () => void }[];
  onSave: (member: OrgMember, change: { business?: string; admin: string | null }) => void;
  onClose: () => void;
}) {
  // La fenêtre reste montée pendant sa sortie : elle garde le dernier membre et repart de ses rôles
  // actuels à chaque ouverture.
  const open = member !== null;
  const [wasOpen, setWasOpen] = useState(false);
  const [shown, setShown] = useState<OrgMember | null>(null);
  const [draft, setDraft] = useState<{ business: string | null; admin: string | null }>({ business: null, admin: null });
  if (open !== wasOpen) {
    setWasOpen(open);
    if (member) {
      setShown(member);
      setDraft({ business: member.businessRoleCode, admin: member.adminRoleCode });
    }
  }
  const lastSeen = formatLastSeen(shown?.lastSeenAt ?? null);
  const changed = !!shown && (draft.business !== shown.businessRoleCode || draft.admin !== shown.adminRoleCode);

  return (
    <Modal
      open={open}
      title={shown?.displayName ?? shown?.email ?? 'Membre'}
      onOpenChange={(next) => { if (!next) onClose(); }}
      footer={
        <>
          <button type="button" className="ghost-button" onClick={onClose}>Annuler</button>
          <button type="button" className="primary-button" disabled={!changed}
            onClick={() => { if (shown) onSave(shown, { business: draft.business ?? undefined, admin: draft.admin }); }}>
            Enregistrer
          </button>
        </>
      }
    >
      {shown && (
        <div className="member-roles">
          <label className="field-block">
            <span>Rôle métier</span>
            <RoleSelect label="Rôle métier" value={draft.business} options={businessRoles} callerRank={callerRank}
              disabled={!businessReady} onChange={(business) => setDraft((d) => ({ ...d, business }))} />
          </label>
          <label className="field-block">
            <span>Rôle admin</span>
            <RoleSelect label="Rôle admin" includeNone value={draft.admin} options={adminRoles} callerRank={callerRank}
              disabled={!adminReady} onChange={(admin) => setDraft((d) => ({ ...d, admin }))} />
          </label>
          <p className="muted">
            Dernière activité : {lastSeen ? <>{lastSeen.absolute}, <span className="whitespace-nowrap">{lastSeen.relative}</span></> : 'jamais'}
          </p>
          <div className="member-roles__actions">
            {actions.map((action) => (
              <button key={action.label} type="button" onClick={action.onClick}
                className={action.tone === 'danger' ? 'ghost-button members-deactivate' : 'ghost-button'}>
                {action.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
