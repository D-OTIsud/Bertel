"use client";
import { crmQueryKeys } from '../lib/crm-query-keys';


// Modération P2.1 (§120) — file de suggestions terrain (`pending_change`) câblée aux RPCs
// api.list/approve/reject_pending_change (services/rpc → services/moderation). Vue split avant /
// après + actions Approuver / Rejeter (motif obligatoire en modale). EmptyState honnête conservé.
//
// 18a/D9 — la file porte désormais DEUX populations :
//   • les propositions internes (contributeurs §120/§122), sans `submissionId` : affichage plat ;
//   • les ENVOIS du portail partenaire, groupés sous un en-tête (acteur, message, gestes groupés).
// Certaines rubriques ouvertes au partenaire n’ont aucun report automatique. Les
// approuver n'écrit rien dans la fiche — l'office doit les recopier à la main dans l'éditeur.
// Le serveur ne peut pas vérifier ce report, seulement l'IMPUTER (attested_by/attested_at) :
// cet écran est donc la seule vraie garde. Si l'attestation se cochait par réflexe, le
// partenaire lirait « validée » sur une fiche publique qui n'a pas bougé, sans moyen de le voir.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Eye, Info } from 'lucide-react';
import { useSessionStore } from '../store/session-store';
import { ModerationPreview } from '../features/moderation/ModerationPreview';
import '../features/moderation/moderation.css';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listPendingChanges,
  approvePendingChange,
  rejectPendingChange,
  approveFicheSubmission,
  rejectFicheSubmission,
} from '../services/rpc';
import {
  isPending,
  requiresAttestation,
  buildQueue,
  rubricLabel,
  describeApproval,
  type SubmissionGroup,
  type RejectTarget,
} from '../features/moderation/moderation-queue';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { EmptyState } from '../components/common/EmptyState';
import { Modal } from '../components/common/Modal';
import { diffWords } from '../lib/diff-words';
import type { PendingChangeItem } from '../types/domain';
import { strictErrorMessage } from '../lib/strict-error-message';
import { PortalPhotoReview } from '../features/portal/PortalPhotoReview';

/** D6 — rendu du diff : Avant = same+del (<del> rouge), Après = same+ins (<ins> vert). */
function DiffText({ before, after, side }: { before: string; after: string; side: 'before' | 'after' }) {
  const segments = diffWords(before, after);
  const visible = segments.filter((segment) => segment.type === 'same' || segment.type === (side === 'before' ? 'del' : 'ins'));
  if (visible.length === 0) return <p className="mod-diff">—</p>;
  return (
    <p className="mod-diff">
      {visible.map((segment, index) =>
        segment.type === 'same' ? (
          <span key={index}>{segment.text}</span>
        ) : segment.type === 'del' ? (
          <del key={index}>{segment.text}</del>
        ) : (
          <ins key={index}>{segment.text}</ins>
        ),
      )}
    </p>
  );
}

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'pending', label: 'En attente' },
  { value: 'applied', label: 'Approuvées' },
  // 18a/D9 — SANS cette entrée, les lignes attestées deviennent INTROUVABLES. La §7 est le
  // premier producteur de `pending_change.status='approved'` (aucune autre migration ne l'écrit) :
  // une ligne attestée quitte « En attente » et n'apparaît ni sous « Approuvées » (qui interroge
  // `applied`) ni sous « Rejetées ». Et approve/reject lèvent 22023 sur toute ligne non pending :
  // l'agent ne pourrait plus relire ce qu'il a signé, ni vérifier qui l'a signé. Le libellé dit
  // « report manuel » parce que c'est ce que ce statut SIGNIFIE : validé par un humain, jamais
  // écrit par la machine.
  { value: 'approved', label: 'Approuvées (report manuel)' },
  { value: 'rejected', label: 'Rejetées' },
];

/**
 * Les statuts de `pending_change` sont des valeurs de base, en anglais. Les afficher bruts
 * (« · approved ») demande à l'agent de traduire, et surtout d'INFÉRER ce que « approved »
 * veut dire ici : validé par un humain qui a reporté à la main, jamais écrit par la machine.
 */
const STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  applied: 'Appliquée automatiquement',
  approved: 'Validée sur attestation (report manuel)',
  rejected: 'Refusée',
};

const noopSubscribe = () => () => {};

export default function ModerationPage() {
  // The cache can be ready before the server loading markup finishes hydrating.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  // 18a — Task 19 ouvre /moderation?object=<id> depuis le kanban CRM. Sans cette lecture, la
  // page afficherait toute la file de l'organisation et l'agent trancherait la ligne d'un AUTRE
  // partenaire en croyant traiter celle qu'il vient d'ouvrir.
  const objectFilter = searchParams.get('object');
  const canEdit = useSessionStore((session) => session.canEditObjects);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const suggestion = searchParams.get('suggestion');
  const restored = useRef<string | null>(null);
  const interrupted = useRef<string | null>(null);
  const [status, setStatus] = useState<string>('pending');
  // D6 : « Approuver » n'est plus fire-and-forget — confirmation nommant fiche + champ.
  const [approveTarget, setApproveTarget] = useState<PendingChangeItem | null>(null);
  // D9 : l'attestation du report manuel. Repart TOUJOURS décochée à chaque ouverture — une case
  // qui garderait son état d'une ligne à l'autre signerait la suivante sans qu'on y pense.
  const [attested, setAttested] = useState(false);
  const [approveGroup, setApproveGroup] = useState<SubmissionGroup | null>(null);
  const [includeManual, setIncludeManual] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<RejectTarget | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Compte rendu du dernier geste groupé (compteurs du RPC). Distinct de `actionError` : ce
  // n'est pas une panne, c'est ce qui vient d'être fait — et sans lui rien ne le dit.
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const query = useQuery({
    // `objectFilter` FAIT PARTIE de la clé : la navigation Next entre ?object=A et ?object=B ne
    // remonte pas le composant, et React Query re-servirait alors le cache de l'objet précédent.
    queryKey: ['pending-changes', status, objectFilter],
    queryFn: () => listPendingChanges(status, objectFilter),
    // Another user can submit while this queue is cached or open in a background tab.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['pending-changes'] });
    // Le trigger de résolution (§8) tourne sur pending_change : la dernière ligne tranchée —
    // unitaire ou groupée — bascule la tâche CRM de l'envoi en `done`. Un kanban laissé sur son
    // cache afficherait une tâche déjà close.
    void queryClient.invalidateQueries({ queryKey: crmQueryKeys.tasks });
  }

  const approveMutation = useMutation({
    mutationFn: ({ id, appliedManually }: { id: string; appliedManually: boolean }) =>
      query.data?.some((item) => item.id === id && item.targetTable === 'media' && item.submissionId && item.manualApply === false)
        ? approvePendingChange(id, null, appliedManually, true)
        : approvePendingChange(id, null, appliedManually),
    onSuccess: () => {
      setActionError(null);
      setActionNotice(null);
      closeApprove();
      refresh();
    },
    onError: (error) => {
      closeApprove();
      setActionError(strictErrorMessage(error, "Échec de l'approbation."));
    },
  });

  const approveGroupMutation = useMutation({
    mutationFn: ({ id, withManual }: { id: string; withManual: boolean }) =>
      query.data?.some((item) => item.submissionId === id && isPending(item) && item.targetTable === 'media' && item.manualApply === false)
        ? approveFicheSubmission(id, null, withManual, true)
        : approveFicheSubmission(id, null, withManual),
    onSuccess: (result) => {
      setActionError(null);
      // Le RPC ne traite pas forcément tout : ses trois compteurs sont le SEUL moyen pour
      // l'agent de savoir ce qui est parti et ce qui reste. Les jeter rendait le geste muet.
      setActionNotice(describeApproval(result));
      closeApproveGroup();
      refresh();
    },
    onError: (error) => {
      closeApproveGroup();
      setActionNotice(null);
      setActionError(strictErrorMessage(error, "Échec de l'approbation de l’envoi."));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (target: RejectTarget & { note: string }) =>
      target.kind === 'submission'
        ? rejectFicheSubmission(target.id, target.note)
        : rejectPendingChange(target.id, target.note),
    onSuccess: () => {
      setActionError(null);
      setActionNotice(null);
      closeReject();
      refresh();
    },
    onError: (error) => setNoteError(strictErrorMessage(error, 'Échec du refus.')),
  });

  function closeApprove() {
    setApproveTarget(null);
    setAttested(false);
  }

  function closeApproveGroup() {
    setApproveGroup(null);
    setIncludeManual(false);
  }

  function closeReject() {
    setRejectTarget(null);
    setRejectNote('');
    setNoteError(null);
  }

  function submitReject() {
    if (!rejectTarget) return;
    if (rejectNote.trim().length === 0) {
      setNoteError('Un motif de refus est obligatoire.');
      return;
    }
    rejectMutation.mutate({ ...rejectTarget, note: rejectNote.trim() });
  }

  // The cached queue is already interactive. A late refresh must not interrupt someone
  // reading it, even when scrolling or using the pointer has left focus on the body.
  useEffect(() => {
    if (!suggestion || !hydrated || restored.current === suggestion) return;
    if (query.isFetching || !query.isSuccess) {
      const stop = () => { interrupted.current = suggestion; };
      const controller = new AbortController();
      const options = { capture: true, passive: true, signal: controller.signal };
      window.addEventListener('scroll', stop, options);
      window.addEventListener('pointerdown', stop, options);
      window.addEventListener('keydown', stop, options);
      return () => controller.abort();
    }

    restored.current = suggestion;
    const target = document.getElementById(`mod-view-${suggestion}`);
    if (!target) setActionNotice('La suggestion ne figure plus dans cette liste.');
    const active = document.activeElement;
    if (interrupted.current === suggestion || (active !== document.body && active?.id !== 'main-content')) return;
    const destination = target ?? document.getElementById('mod-title');
    destination?.focus({ preventScroll: true });
    destination?.scrollIntoView?.({ block: 'center' });
  }, [suggestion, hydrated, query.isFetching, query.isSuccess]);

  const loading = !hydrated || query.isLoading;
  const items = query.data ?? [];
  const queue = buildQueue(items);
  const preview = hydrated && previewId ? items.find((item) => item.id === previewId) : undefined;

  /** Une ligne de la file — identique qu'elle appartienne à un envoi ou non. */
  function renderCard(item: PendingChangeItem) {
    const resolved = !isPending(item);
    const showWarning = !resolved && requiresAttestation(item);
    const titleId = `mod-title-${item.id}`;
    const warningId = `mod-warning-${item.id}`;
    return (
      <article key={item.id} className="panel-card mod-item" aria-labelledby={titleId}>
        <h3 id={titleId}>{item.objectName}<span>{rubricLabel(item)}</span></h3>
        <div className="mod-values">
          <div>
            <span className="facet-title">Avant</span>
            <DiffText before={item.before ?? ''} after={item.after ?? ''} side="before" />
          </div>
          <div>
            <span className="facet-title">Après</span>
            <DiffText before={item.before ?? ''} after={item.after ?? ''} side="after" />
            {!resolved && item.targetTable === 'media' && item.submissionId && item.manualApply === false && (
              <PortalPhotoReview changeId={item.id} />
            )}
          </div>
        </div>
        <div className="mod-source">
          <div className="mod-meta">
            <span className="mod-meta__byline">{item.author} · {item.submittedAt}</span>
            {resolved && <strong>{STATUS_LABELS[item.status ?? ''] ?? item.status}</strong>}
            {resolved && item.reviewerLabel && (
              <span className="mod-meta__byline">
                {item.status === 'rejected' ? 'Refusée par' : 'Validée par'} {item.reviewerLabel}
                {item.reviewedAt ? ` le ${item.reviewedAt}` : ''}
              </span>
            )}
            {resolved && item.reviewNote && <span className="mod-meta__byline">Motif : {item.reviewNote}</span>}
          </div>
          {item.objectId?.trim() && (
            <button
              type="button"
              className="mod-view"
              id={`mod-view-${item.id}`}
              aria-label={`Voir la fiche ${item.objectName}, ${rubricLabel(item)}`}
              aria-haspopup="dialog"
              onClick={() => setPreviewId(item.id)}
            >
              <Eye size={17} aria-hidden="true" /> Voir la fiche
            </button>
          )}
        </div>
        {showWarning && (
          <p id={warningId} className="mod-warning">
            <Info size={17} aria-hidden="true" />
            {item.manualApply === true ? (
              <span>
                <strong>Approuver ne modifie pas la fiche.</strong>{' '}
                {canEdit && item.objectId?.trim()
                  ? 'Enregistrez la correction dans l’éditeur avant de la certifier.'
                  : 'Une personne ayant le droit de modifier la fiche doit y reporter la correction.'}
              </span>
            ) : (
              <span><strong>Report automatique non confirmé.</strong> Vérifiez la fiche avant de certifier la correction.</span>
            )}
          </p>
        )}
        {!resolved && (
          <footer className="mod-actions">
            <button
              type="button"
              className="primary-button"
              aria-describedby={showWarning ? warningId : undefined}
              disabled={approveMutation.isPending}
              onClick={() => {
                setAttested(false);
                setApproveTarget(item);
              }}
            >
              Approuver
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                setRejectTarget({ kind: 'item', id: item.id, label: item.objectName });
                setRejectNote('');
                setNoteError(null);
              }}
            >
              Rejeter
            </button>
          </footer>
        )}
      </article>
    );
  }

  const approveManual = approveTarget ? requiresAttestation(approveTarget) : false;
  const groupPending = approveGroup ? approveGroup.items.filter(isPending) : [];
  const groupManual = groupPending.filter(requiresAttestation);
  const knownManual = groupManual.filter((item) => item.manualApply === true);
  const unknown = groupManual.filter((item) => item.manualApply !== true);
  const groupManualCount = groupManual.length;
  const groupAutoCount = groupPending.length - groupManualCount;

  return (
    <section className="page-grid p-4 mod-queue">
      <header className="panel-card mod-header">
        <div>
          <h2 id="mod-title" tabIndex={-1}>Suggestions à modérer</h2>
          <p>Comparez les deux versions avant de décider.</p>
        </div>
        <div className="mod-tools">
          <label htmlFor="mod-status">Statut
            <select
              id="mod-status"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="select-input"
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="ghost-button"
            disabled={!hydrated || query.isFetching}
            onClick={() => void query.refetch()}
          >
            {hydrated && query.isFetching ? 'Actualisation…' : 'Actualiser'}
          </button>
        </div>
        {/* Une file restreinte à une fiche doit le DIRE : sinon elle se lit comme la file
            entière, et son EmptyState comme « plus rien à modérer » pour toute l'organisation. */}
        {objectFilter && (
          <p className="mod-scope">
            File restreinte à une seule fiche. <a href="/moderation">Voir toute la file</a>
          </p>
        )}
      </header>

      {actionError && (
        <p role="alert" className="form-error">
          {actionError}
        </p>
      )}

      {actionNotice && (
        <p role="status" className="mod-notice">
          {actionNotice}
        </p>
      )}

      {loading ? (
        <p role="status">Chargement de la modération…</p>
      ) : query.isError ? (
        <EmptyState
          mode="error"
          title="Modération indisponible"
          description={(query.error as Error).message}
          action={{ label: 'Réessayer', onClick: () => query.refetch() }}
        />
      ) : items.length === 0 ? (
        <EmptyState
          mode="no-data"
          title="Aucune suggestion à modérer"
          description={
            objectFilter
              ? 'Rien à valider pour ce statut sur cette fiche. Les autres fiches peuvent avoir des suggestions en attente.'
              : 'Rien à valider pour ce statut. Les suggestions terrain en attente apparaîtront ici.'
          }
        />
      ) : (
        <div className="stack-list">
          {queue.map((entry) => {
            if (entry.kind === 'item') return renderCard(entry.item);
            const group = entry.group;
            const pendingCount = group.items.filter(isPending).length;
            return (
              <section key={group.id} className="panel-card mod-submission">
                <header className="mod-submission__head">
                  <span className="mod-meta">
                    <span className="mod-meta__subject">
                      <strong>{group.actorLabel ?? 'Partenaire'}</strong> · {group.objectName}
                    </span>
                    <span className="mod-meta__byline">
                      Envoi du {group.submittedAt} · {group.items.length} modification
                      {group.items.length > 1 ? 's' : ''}
                    </span>
                  </span>
                </header>
                {/* Le message du partenaire : c'est souvent lui qui explique la modification. */}
                {group.note && <p className="mod-submission__note">« {group.note} »</p>}
                <div className="stack-list">{group.items.map(renderCard)}</div>
                {/* Audit 3.8 : le geste groupé vient après le dernier changement, une fois tout lu. */}
                {pendingCount > 0 && (
                  <footer className="mod-submission__actions inline-actions">
                    <button
                      type="button"
                      className="primary-button"
                      disabled={approveGroupMutation.isPending}
                      onClick={() => {
                        setIncludeManual(false);
                        setApproveGroup(group);
                      }}
                    >
                      Tout approuver
                    </button>
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => {
                        setRejectTarget({
                          kind: 'submission',
                          id: group.id,
                          label: group.actorLabel ?? group.objectName,
                        });
                        setRejectNote('');
                        setNoteError(null);
                      }}
                    >
                      Tout rejeter
                    </button>
                  </footer>
                )}
              </section>
            );
          })}
        </div>
      )}

      {preview?.objectId && !query.isError && (
        <ModerationPreview
          key={preview.id}
          item={preview}
          objectId={preview.objectId}
          items={items}
          scoped={Boolean(objectFilter)}
          onDismiss={() => setPreviewId(null)}
        />
      )}

      {/* D6 : approbation confirmée — nomme la fiche et le champ, applique l'écriture
          structurée whitelistée (metadata.rpc) seulement après confirmation.
          D9 : sur une rubrique SANS writer, la confirmation devient une DÉCLARATION — case à
          cocher obligatoire, et bouton renommé pour que le geste ne se confonde pas avec
          l'approbation ordinaire. */}
      <ConfirmDialog
        open={approveTarget !== null}
        title="Approuver la suggestion"
        message={
          approveTarget ? (
            approveManual ? (
              <>
                <strong>{rubricLabel(approveTarget)}</strong> sur <strong>{approveTarget.objectName}</strong>.{' '}
                {approveTarget.manualApply === true
                  ? 'Approuver ne modifie pas la fiche. Vérifiez que la correction a été reportée dans l’éditeur avant de la certifier.'
                  : 'Report automatique non confirmé. Si vous ne pouvez pas vérifier la correction, laissez la suggestion en attente.'}
              </>
            ) : (
              <>
                La modification de <strong>{rubricLabel(approveTarget)}</strong> sur{' '}
                <strong>{approveTarget.objectName}</strong> sera appliquée à la fiche.
              </>
            )
          ) : (
            ''
          )
        }
        // Le libellé de la case reprend MOT POUR MOT celui du refus 22023 côté serveur
        // (« puis cochez « j'ai reporté ces modifications » ») : un agent qui prend ce refus
        // doit retrouver à l'écran exactement ce que le message lui désigne.
        attestation={
          approveManual
            ? {
                label: 'Je certifie que j’ai reporté ces modifications dans l’éditeur.',
                checked: attested,
                onChange: setAttested,
                required: true,
                hint: 'Ne certifiez que les corrections que vous avez vous-même enregistrées.',
              }
            : undefined
        }
        confirmLabel={approveManual ? 'Certifier et valider' : 'Approuver'}
        cancelLabel="Annuler"
        busy={approveMutation.isPending}
        onCancel={closeApprove}
        onConfirm={() => {
          if (!approveTarget) return;
          // Ceinture et bretelles : ConfirmDialog bloque déjà, mais l'attestation ne doit
          // jamais pouvoir partir à `true` sans le geste qui la signe.
          if (approveManual && !attested) return;
          approveMutation.mutate({ id: approveTarget.id, appliedManually: approveManual && attested });
        }}
      />

      {/* D9 — geste groupé, et c'est LUI le vrai danger : il certifie N rubriques d'un clic.
          Sa friction est donc alignée sur l'unitaire, pas allégée.
          • Dès qu'une rubrique manuelle est en jeu, la certification est OBLIGATOIRE — la
            version précédente ne l'exigeait que sur un envoi 100 % manuel, si bien qu'un envoi
            mixte se validait en deux clics pendant que le message POUSSAIT à cocher.
          • Les rubriques certifiées sont NOMMÉES : on ne signe pas un compteur, on signe une
            liste qu'on peut relire.
          • Le bouton devient « Certifier et valider », comme à l'unité.
          Le chemin « n'appliquer que l'automatique » reste ouvert : ligne par ligne, avec ses
          propres gardes. « Tout approuver » veut dire tout. */}
      <ConfirmDialog
        open={approveGroup !== null}
        title="Approuver l’envoi"
        message={
          approveGroup ? (
            <>
              Envoi de <strong>{approveGroup.actorLabel ?? 'ce partenaire'}</strong> sur{' '}
              <strong>{approveGroup.objectName}</strong> : {groupAutoCount} modification
              {groupAutoCount > 1 ? 's' : ''} applicable{groupAutoCount > 1 ? 's' : ''} automatiquement.
              {knownManual.length > 0 && (
                <> À reporter dans l’éditeur avant de certifier <strong>{knownManual.map(rubricLabel).join(', ')}</strong>. L’approbation seule ne modifie pas ces rubriques.</>
              )}
              {unknown.length > 0 && (
                <> Report automatique non confirmé pour <strong>{unknown.map(rubricLabel).join(', ')}</strong>. Vérifiez chaque correction avant de la certifier.</>
              )}
            </>
          ) : (
            ''
          )
        }
        attestation={
          groupManualCount > 0
            ? {
                label: `Je certifie que j’ai reporté ces modifications dans l’éditeur : ${groupManual.map(rubricLabel).join(', ')}.`,
                checked: includeManual,
                onChange: setIncludeManual,
                // OBLIGATOIRE dès qu'une rubrique manuelle est en jeu. Décochée, cette case
                // ferait sauter ces rubriques côté RPC — un « Tout approuver » qui n'approuve
                // pas tout, et que rien à l'écran ne distinguait d'un geste complet.
                required: true,
                hint:
                  groupAutoCount === 0
                    ? 'Sans cette certification, rien ne serait validé.'
                    : 'Pour n’appliquer que les rubriques automatiques, traitez-les ligne par ligne : « Tout approuver » vaut pour tout l’envoi.',
              }
            : undefined
        }
        confirmLabel={groupManualCount > 0 ? 'Certifier et valider' : 'Approuver'}
        cancelLabel="Annuler"
        busy={approveGroupMutation.isPending}
        onCancel={closeApproveGroup}
        onConfirm={() => {
          if (!approveGroup) return;
          // Ceinture et bretelles, comme à l'unité : l'attestation groupée ne doit jamais
          // pouvoir partir à `true` sans le geste qui la signe.
          if (groupManualCount > 0 && !includeManual) return;
          approveGroupMutation.mutate({ id: approveGroup.id, withManual: includeManual });
        }}
      />

      <Modal
        title={rejectTarget?.kind === 'submission' ? 'Refuser l’envoi' : 'Refuser la suggestion'}
        open={!!rejectTarget}
        onOpenChange={(next) => { if (!next) closeReject(); }}
        footer={
          <>
            <button type="button" className="ghost-button" onClick={closeReject}>
              Annuler
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={rejectMutation.isPending}
              onClick={submitReject}
            >
              Confirmer le refus
            </button>
          </>
        }
      >
        {rejectTarget && (
          <p>
            {rejectTarget.kind === 'submission' ? (
              <>
                Refuser <strong>toutes</strong> les modifications encore en attente de l’envoi de{' '}
                <strong>{rejectTarget.label}</strong>. Le motif est communiqué et tracé.
              </>
            ) : (
              <>
                Refuser la modification soumise sur <strong>{rejectTarget.label}</strong>. Le motif est communiqué et
                tracé.
              </>
            )}
          </p>
        )}
        <label htmlFor="mod-reject-note">Motif du refus</label>
        <textarea
          id="mod-reject-note"
          value={rejectNote}
          onChange={(event) => {
            setRejectNote(event.target.value);
            if (noteError) setNoteError(null);
          }}
          rows={3}
          className="text-input"
        />
        {noteError && (
          <p role="alert" className="form-error">
            {noteError}
          </p>
        )}
      </Modal>
    </section>
  );
}

export { ModerationPage };
