'use client';
// Console admin — liste des organisations (superadmin). La création passe par
// CreateOrgDialog (identité + périmètre, puis invitation optionnelle du premier admin).
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { listOrgs, type OrgSummary } from '../../services/orgs';
import { CreateOrgDialog } from './CreateOrgDialog';
import { Modal } from '@/components/common/Modal';
import { OrgBrandingForm } from './OrgBrandingForm';
import { strictErrorMessage } from '../../lib/strict-error-message';

const SCOPE_LABEL: Record<string, string> = {
  own_objects_only: 'Ses fiches uniquement',
  all_published: 'Tout le publié',
};
const ORG_STATUS_LABEL: Record<string, string> = {
  published: 'Publiée',
  draft: 'Brouillon',
  hidden: 'Hors ligne',
  archived: 'Archivée',
};

export function OrgsPanel() {
  const router = useRouter();
  const [orgs, setOrgs] = useState<OrgSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Task 11 — action « Branding » par ligne : ouvre le formulaire partagé OrgBrandingForm
  // dans une modale (même composant que la section « Mon organisation » de /settings).
  const [brandingOrg, setBrandingOrg] = useState<OrgSummary | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try { setOrgs(await listOrgs()); setError(null); }
    catch (e) { setError(strictErrorMessage(e, 'Erreur de chargement')); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  return (
    <section className="settings-pane">
      <div className="settings-pane__head">
        <div>
          <h2>Organisations</h2>
          <p className="muted">Structures institutionnelles porteuses des fiches (ORG). La création est réservée au superadmin plateforme.</p>
        </div>
        <div className="settings-pane__actions">
          <CreateOrgDialog onDone={reload} />
        </div>
      </div>

      {error && <div className="inline-alert inline-alert--danger" role="alert">{error}</div>}
      {loading ? (
        <p className="muted">Chargement des organisations…</p>
      ) : orgs.length === 0 ? (
        <p className="muted">Aucune organisation pour l’instant.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr><th>Nom</th><th>Statut</th><th>Périmètre d’accès</th><th>Membres</th><th>Créée le</th><th className="data-table__actions" aria-label="Actions" /></tr>
          </thead>
          <tbody>
            {orgs.map((o) => (
              <tr key={o.id}>
                <td>{o.name}</td>
                <td><span className="badge badge--info badge--xs">{ORG_STATUS_LABEL[o.status] ?? o.status}</span></td>
                <td>{SCOPE_LABEL[o.accessScope ?? ''] ?? '—'}</td>
                <td>{o.memberCount}</td>
                <td>{o.createdAt ? new Date(o.createdAt).toLocaleDateString('fr-FR') : '—'}</td>
                <td className="data-table__actions">
                  <button type="button" className="ghost-button" onClick={() => router.push(`/settings?section=team&org=${encodeURIComponent(o.id)}`)}>
                    Gérer l’équipe
                  </button>
                  <button type="button" className="ghost-button" onClick={() => setBrandingOrg(o)}>
                    Apparence
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Modal
        title={`Apparence — ${brandingOrg?.name ?? ''}`}
        open={!!brandingOrg}
        onOpenChange={(next) => { if (!next) setBrandingOrg(null); }}
        footer={<button type="button" className="ghost-button" onClick={() => setBrandingOrg(null)}>Fermer</button>}
      >
        {brandingOrg && <OrgBrandingForm orgId={brandingOrg.id} onSaved={reload} />}
      </Modal>
    </section>
  );
}
