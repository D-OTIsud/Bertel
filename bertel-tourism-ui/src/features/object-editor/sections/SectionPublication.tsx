import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, EyeOff, Globe, RotateCcw, Trash2, type LucideIcon } from 'lucide-react';
import { Chip, ChipSet, ConfirmDialog, Field, Fs, Select } from '../primitives';
import type { SectionProps } from './section-types';
import { useSetObjectStatusMutation } from '../../../hooks/useExplorerQueries';
import { useObjectLifecycleDetailsQuery } from '../../../hooks/useObjectLifecycleDetailsQuery';
import { getApiClient } from '../../../lib/supabase';
import { DeleteObjectModal } from '../widgets/DeleteObjectModal';
import { computeStatusActions, STATUS_ACTION_CONFIRM, type StatusAction, type StatusActionKind } from './status-actions';
import { strictErrorMessage } from '../../../lib/strict-error-message';

const VISIBILITY_OPTIONS = [
  { v: 'active', l: 'Complète' },
  { v: 'lapsed', l: 'En pause' },
  { v: 'suspended', l: 'Masquée' },
];

// Read-only status chip tones reuse the existing .fs-pill ok/warn styling.
const STATUS_PILL: Record<string, { tone: 'ok' | 'warn'; label: string }> = {
  published: { tone: 'ok', label: 'Publié — en ligne' },
  draft: { tone: 'warn', label: 'Brouillon' },
  hidden: { tone: 'warn', label: 'Hors ligne' },
  archived: { tone: 'warn', label: 'Archivé' },
};

// One-line explanation of what the current state means — drives the lifecycle state card.
const STATUS_DESCRIPTION: Record<string, string> = {
  published: "Visible publiquement sur le site et dans l'explorateur.",
  draft: 'Brouillon — visible uniquement par votre organisation.',
  hidden: 'Hors ligne — retirée du site public, modifiable et republiable.',
  archived: "Archivée — retirée du site public, restaurable à tout moment.",
};

// Each lifecycle action carries a glyph so the row reads at a glance.
const ACTION_ICON: Record<StatusActionKind, LucideIcon> = {
  publish: Globe,
  unpublish: EyeOff,
  archive: Archive,
  restore: RotateCcw,
};

function formatLifecycleDate(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('fr-FR', {
      timeZone, day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.day}/${values.month}/${values.year} à ${values.hour}:${values.minute}`;
  } catch {
    return '';
  }
}

export function SectionPublication({ editor, permissions, objectId, archetype, folded }: SectionProps) {
  const publication = editor.draft.publication;
  const generalInfo = editor.draft.generalInfo;
  const memberships = editor.draft.memberships;
  const status = generalInfo.status || publication.status || 'draft';
  const publishedAt = publication.publishedAt || generalInfo.publishedAt || '';
  const pill = STATUS_PILL[status] ?? { tone: 'warn' as const, label: status };
  const lifecycleStatus = status === 'archived' || status === 'hidden' ? status : null;
  const lifecycleDetails = useObjectLifecycleDetailsQuery(objectId ?? null, lifecycleStatus);
  const lifecycleDate = formatLifecycleDate(lifecycleDetails.data?.createdAt ?? '', generalInfo.businessTimezone || 'Indian/Reunion');

  const canPublish = permissions.publication.canDirectWrite;
  const setStatus = useSetObjectStatusMutation(objectId ?? null);
  const [error, setError] = useState<string | null>(null);
  // The lifecycle change the user clicked, held until they confirm (or cancel) in the modal.
  const [pendingAction, setPendingAction] = useState<StatusAction | null>(null);
  const [justification, setJustification] = useState('');
  const actionInFlight = useRef(false);
  const actions = computeStatusActions(status, publishedAt);
  const publishHintId = useId();
  const publishHint = editor.isDirty && actions.some(action => action.kind === 'publish')
    ? 'Ce bouton publie la dernière version enregistrée. Enregistrez vos modifications avant de publier depuis cette rubrique.'
    : null;

  // §108 — suppression définitive : action terminale du cycle de vie, à côté de « Restaurer ».
  // Superuser-only (permissions.delete) ET seulement sur une fiche archivée — la garde dure est le RPC.
  const router = useRouter();
  const canHardDelete = permissions.delete.canDirectWrite;
  const canDeleteHere = canHardDelete && status === 'archived' && !!objectId;
  const objectName = generalInfo.name ?? '';
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  useEffect(() => {
    if (!canHardDelete) return;
    const client = getApiClient();
    if (!client) return;
    void client.auth.getSession().then(({ data }) => setAccessToken(data.session?.access_token ?? null));
  }, [canHardDelete]);

  async function runAction(action: StatusAction) {
    if (actionInFlight.current || setStatus.isPending) return;
    const needsReason = action.kind === 'archive' || action.kind === 'unpublish';
    if (needsReason && !justification.trim()) return;
    actionInFlight.current = true;
    setError(null);
    try {
      await setStatus.mutateAsync(needsReason ? { status: action.target, reason: justification.trim() } : action.target);
      editor.setSavedStatus(action.target);
      setPendingAction(null);
      setJustification('');
    } catch (e) {
      setError(strictErrorMessage(e, 'Changement de statut impossible.'));
    } finally {
      actionInFlight.current = false;
    }
  }

  const confirm = pendingAction ? STATUS_ACTION_CONFIRM[pendingAction.kind] : null;

  return (
    <Fs num="21" title="Publication & cycle de vie" sub={archetype === 'ITI' ? 'Statut, visibilité de la fiche et dates clés' : 'Statut, visibilité commerciale, dates clés'} folded={folded} pill={pill}>
      {/* État courant — carte lisible (remplace l'ancien faux champ read-only). */}
      <div className={`lifecycle-state lifecycle-state--${pill.tone}`}>
        <span className="lifecycle-state__dot" aria-hidden />
        <div className="lifecycle-state__body">
          <strong className="lifecycle-state__label">{pill.label}</strong>
          <p className="lifecycle-state__desc">{STATUS_DESCRIPTION[status] ?? 'Statut courant de la fiche.'}</p>
          {lifecycleStatus && !lifecycleDetails.isPending && (
            <div className="lifecycle-state__audit">
              {lifecycleDetails.isError && !lifecycleDetails.data ? (
                <p className="lifecycle-state__desc">Informations de changement de statut indisponibles.</p>
              ) : (
                <>
                  <p className="lifecycle-state__desc">
                    {lifecycleDetails.data?.createdByName.trim()
                      ? `${status === 'archived' ? 'Archivée' : 'Statut modifié'} par ${lifecycleDetails.data.createdByName.trim()}`
                      : 'Auteur non renseigné'}
                    {lifecycleDate && <> · le <time dateTime={lifecycleDetails.data?.createdAt}>{lifecycleDate}</time></>}
                  </p>
                  {lifecycleDetails.data?.changeReason.trim() && (
                    <p className="lifecycle-state__reason"><strong>Motif :</strong> {lifecycleDetails.data.changeReason}</p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {publishedAt && (
          <div className="lifecycle-state__meta">
            <span className="lifecycle-state__meta-k">Première publication</span>
            <span className="lifecycle-state__meta-v">{publishedAt}</span>
          </div>
        )}
      </div>

      <div className="grid-3" style={{ marginTop: 14 }}>
        <Field label={archetype === 'ITI' ? 'Visibilité de la fiche' : 'Visibilité commerciale'}>
          <Select
            value={generalInfo.commercialVisibility}
            options={generalInfo.commercialVisibility === 'private'
              ? [...VISIBILITY_OPTIONS, { v: 'private', l: 'Privée', disabled: true }]
              : VISIBILITY_OPTIONS}
            onChange={(commercialVisibility) => editor.patchModule('generalInfo', { commercialVisibility })}
          />
        </Field>
      </div>

      <div className="lifecycle-actions">
        <div className="chip-group__label" style={{ marginTop: 0 }}>Cycle de vie</div>
        {canPublish ? (
          <>
            <div className="lifecycle-actions__row">
              {actions.map((a) => {
                const Icon = ACTION_ICON[a.kind];
                const constructive = a.kind === 'publish' || a.kind === 'restore';
                return (
                  <button
                    key={a.target}
                    type="button"
                    className={constructive ? 'btn primary' : 'btn'}
                    disabled={setStatus.isPending}
                    aria-describedby={a.kind === 'publish' && publishHint ? publishHintId : undefined}
                    onClick={() => {
                      setError(null);
                      setJustification('');
                      setPendingAction(a);
                    }}
                  >
                    <Icon size={14} aria-hidden />
                    {a.label}
                  </button>
                );
              })}
              {canDeleteHere && (
                <button
                  type="button"
                  className="btn danger"
                  disabled={setStatus.isPending}
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 size={14} aria-hidden />
                  Supprimer définitivement
                </button>
              )}
            </div>
            {publishHint && <p className="lifecycle-actions__hint" id={publishHintId}>{publishHint}</p>}
            <p className="lifecycle-actions__hint">Chaque changement de statut demande une confirmation avant d'être appliqué.</p>
          </>
        ) : (
          <div className="contacts-notice">{permissions.publication.disabledReason ?? 'Lecture seule — publication.'}</div>
        )}
        {error && !pendingAction && <div className="field__error" style={{ marginTop: 8 }}>{error}</div>}
      </div>

      {publication.moderation.items.length > 0 || publication.printPublications.items.length > 0 ? (
        <div className="grid-2" style={{ marginTop: 14 }}>
          {publication.moderation.items.length > 0 && (
            <div>
              <div className="chip-group__label" style={{ marginTop: 0 }}>Modération</div>
              <div className="kv"><span className="k">En attente</span><span className="v">{publication.moderation.pendingCount}</span></div>
              {publication.moderation.items.map((item) => (
                <div key={item.id} className="kv"><span className="k">{item.status}</span><span className="v">{item.summary}</span></div>
              ))}
            </div>
          )}
          {publication.printPublications.items.length > 0 && (
            <div>
              <div className="chip-group__label" style={{ marginTop: 0 }}>Supports imprimés</div>
              <div className="kv"><span className="k">Sélections</span><span className="v">{publication.printPublications.selectionCount}</span></div>
              {publication.printPublications.items.map((item) => (
                <div key={`${item.publicationId}-${item.workflowStatus}`} className="kv"><span className="k">{item.workflowStatus}</span><span className="v">{item.publicationName || item.publicationCode}</span></div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <div className="chip-group__label" style={{ marginTop: 14 }}>Résumé publication</div>
      <ChipSet>
        <Chip label={pill.label} on />
        {publishedAt && <Chip label={`Publié le ${publishedAt}`} on />}
        {memberships.items.length > 0 && <Chip label={`${memberships.items.length} adhésion(s)`} on />}
      </ChipSet>

      {/* Confirmation avant tout changement de statut (action immédiate + visible publiquement). */}
      {pendingAction && confirm && (
        <ConfirmDialog
          open
          title={confirm.title}
          message={<>
            {confirm.message}
            {pendingAction.kind === 'publish' && publishHint && <span className="block mt-2">{publishHint}</span>}
            {error && <span className="field__error" role="alert" style={{ display: 'block', marginTop: 8 }}>{error}</span>}
          </>}
          confirmLabel={confirm.confirmLabel}
          tone={confirm.tone}
          busy={setStatus.isPending}
          justification={pendingAction.kind === 'archive' || pendingAction.kind === 'unpublish' ? {
            label: pendingAction.kind === 'archive' ? 'Motif de l’archivage' : 'Motif de la dépublication',
            value: justification,
            onChange: (value) => { setJustification(value); setError(null); },
          } : undefined}
          onCancel={() => {
            if (actionInFlight.current || setStatus.isPending) return;
            setPendingAction(null);
            setJustification('');
            setError(null);
          }}
          onConfirm={() => void runAction(pendingAction)}
        />
      )}

      {/* §108 — suppression définitive (irréversible) : modale de confirmation par saisie du nom. */}
      {objectId && (
        <DeleteObjectModal
          open={deleteOpen}
          objectId={objectId}
          objectName={objectName}
          accessToken={accessToken}
          onClose={() => setDeleteOpen(false)}
          onDeleted={() => {
            setDeleteOpen(false);
            router.push('/explorer');
          }}
        />
      )}
    </Fs>
  );
}
