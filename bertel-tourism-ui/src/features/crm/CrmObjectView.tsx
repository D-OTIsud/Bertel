"use client";
import { crmQueryKeys } from '../../lib/crm-query-keys';


// Vue ÉTABLISSEMENT / OBJET (§61, design v2 + rectif PO point 3) — le CONTEXTE de la
// relation. Montre les acteurs liés (avec leur rôle, actor_object_role) et tout
// l'historique CRM de l'objet, tous acteurs confondus (le QUI par carte).
// « Nouvelle interaction » ouvre le modal partagé avec contexte FIXÉ (cet objet) et
// acteur optionnel parmi les acteurs liés. Données réelles : api.list_object_crm ;
// le nom/type de l'objet est résolu depuis l'annuaire (le RPC objet ne porte pas ces
// champs). Gating page-wide write_crm_notes (no-write-trap).
// Gate `canWrite` fourni par l'hôte (page-wide `write_crm_notes` sur /crm ; per-objet
// `user_can_write_crm` dans le tiroir éditeur).

import { useEditorReturnTarget } from '../object-editor/editor-origin';
import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ExternalLink, Plus } from 'lucide-react';
import {
  deleteCrmInteraction,
  listCrmDirectory,
  listDemandTopics,
  listObjectCrm,
  loadAwaitingSince,
  saveCrmInteraction,
} from '../../services/crm';
import { CrmTimeline, Pav, TypeTag, type CrmTimelineCardItem } from './crm-primitives';
import type { AnyCrmInteractionStatus } from './crm-status';
import { CrmInteractionModal } from './CrmInteractionModal';
import { CrmTaskFromInteractionModal } from './CrmTaskModal';
import { SkeletonBlock } from '../../components/common/SkeletonBlock';
import { CRM_READ_ONLY_REASON } from './crm-view-utils';

export function CrmObjectView({
  objectId,
  backLabel,
  canWrite,
  onBack,
  onOpenActor,
  onOpenEditor,
  hideOpenEditor = false,
}: {
  objectId: string;
  backLabel: string;
  canWrite: boolean;
  onBack: () => void;
  onOpenActor: (actorId: string) => void;
  onOpenEditor?: () => void;
  /** Masque le lien « Ouvrir dans l'éditeur » — circulaire quand l'hôte EST déjà l'éditeur. */
  hideOpenEditor?: boolean;
}) {
  const queryClient = useQueryClient();
  const objectQuery = useQuery({ queryKey: crmQueryKeys.object(objectId), queryFn: () => listObjectCrm(objectId) });
  // Cache partagé avec l'annuaire — sert uniquement à résoudre nom + type de l'objet.
  const directoryQuery = useQuery({ queryKey: crmQueryKeys.directory(), queryFn: () => listCrmDirectory() });
  const topicsQuery = useQuery({ queryKey: crmQueryKeys.demandTopics, queryFn: listDemandTopics });
  const [composerOpen, setComposerOpen] = useState(false);
  // Demande depuis laquelle une tâche est en cours de création. Le modal est monté par la
  // VUE, jamais par la carte : crm-primitives est une primitive de présentation SANS accès
  // service (cf. son en-tête), et sa suite de tests n'a ni provider ni mock de service.
  const [taskFromInteraction, setTaskFromInteraction] = useState<CrmTimelineCardItem | null>(null);

  const resolved = useMemo(() => {
    for (const entry of directoryQuery.data ?? []) {
      const match = entry.objects.find((object) => object.objectId === objectId);
      if (match) return { name: match.objectName, type: match.objectType };
    }
    return null;
  }, [directoryQuery.data, objectId]);

  const objectName = resolved?.name ?? objectId;
  const objectType = resolved?.type ?? '';

  const snapshot = objectQuery.data;
  // Rectif PO v5 point 5 : la carte de l'historique objet ouvre la fiche acteur. list_object_crm
  // porte désormais actor_id par interaction ⇒ on l'utilise DIRECTEMENT (plus de résolution
  // fragile par nom). actorId null ⇒ carte non cliquable (dégradation silencieuse, jamais de
  // faux lien — une interaction peut être ancrée au seul objet, sans acteur).
  const timelineItems = useMemo<CrmTimelineCardItem[]>(
    () =>
      (snapshot?.interactions ?? []).map((item) => ({
        id: item.id,
        interactionType: item.interactionType,
        subject: item.subject,
        body: item.body,
        occurredAt: item.occurredAt,
        topicName: item.topicName,
        sentimentCode: item.sentimentCode,
        sentimentName: item.sentimentName,
        // Le contexte objet est celui de la VUE. Il était posé à null en dur — raccourci
        // d'affichage devenu inutile (`showContext={false}` empêche déjà le rendu du
        // CtxTag) mais qui rendait la donnée fausse : toute action ayant besoin de
        // l'établissement de la carte (« Créer une tâche ») s'y désactivait en silence,
        // précisément sur la surface où l'établissement est le mieux connu.
        objectId,
        objectName,
        ownerName: item.ownerName,
        actorName: item.actorName,
        actorId: item.actorId,
        // §65/§66 — fil de discussion + fix « par Système » + statut de la demande.
        interlocutorEmail: item.interlocutorEmail,
        source: item.source,
        // list_object_crm porte désormais `status` ⇒ on le propage (était hard-codé null, d'où la
        // chip « En attente / Traitée » jamais rendue dans la vue objet, §66).
        status: item.status,
        resolvedAt: item.resolvedAt,
        replies: item.replies,
      })),
    [snapshot],
  );

  // Fil de discussion (§65/§66) : répondre + basculer le statut depuis l'historique de l'objet.
  // Refetch list_object_crm après écriture confirmée (même pattern que « Nouvelle interaction »).
  const refetchObject = () => queryClient.invalidateQueries({ queryKey: crmQueryKeys.object(objectId) });
  const handleReply = async (rootId: string, body: string, sentimentCode?: string) => {
    await saveCrmInteraction({ parentInteractionId: rootId, body, ...(sentimentCode ? { sentimentCode } : {}) });
    await refetchObject();
  };
  const handleChangeStatus = async (rootId: string, status: AnyCrmInteractionStatus) => {
    await saveCrmInteraction({ id: rootId, status });
    await refetchObject();
  };
  // Édition / suppression d'un commentaire (§66) — racine OU réponse. Édition PARTIELLE
  // (body/sentiment) ; supprimer une racine cascade ses réponses (FK ON DELETE CASCADE).
  const handleEditInteraction = async (id: string, body: string, sentimentCode: string | null) => {
    await saveCrmInteraction({ id, body, sentimentCode });
    await refetchObject();
  };
  const handleDeleteInteraction = async (id: string) => {
    await deleteCrmInteraction(id);
    await refetchObject();
  };

  const heading = useRef<HTMLDivElement>(null);
  const localChanges = useEditorReturnTarget(objectId, heading, !hideOpenEditor && Boolean(snapshot));

  if (objectQuery.isLoading) {
    return (
      <div role="status" aria-busy="true" aria-label="Chargement de la fiche" className="crm-loading-skeleton">
        <SkeletonBlock className="h-8 w-1/2 rounded-shellSm" />
        <SkeletonBlock className="h-32 w-full rounded-shellLg" />
        <SkeletonBlock className="h-32 w-full rounded-shellLg" />
      </div>
    );
  }
  if (objectQuery.isError || !snapshot) {
    return (
      <div className="crm-body">
        <button type="button" className="crm-back" onClick={onBack}>
          <ChevronLeft size={12} aria-hidden /> {backLabel}
        </button>
        <div className="inline-alert">
          Échec du chargement : {(objectQuery.error as Error | null)?.message ?? 'données indisponibles'}
        </div>
      </div>
    );
  }

  const actors = snapshot.actors;

  return (
    <div className="crm-body">
      <button type="button" className="crm-back" onClick={onBack}>
        <ChevronLeft size={12} aria-hidden /> {backLabel}
      </button>

      <div className="crm-hero">
        <Pav name={objectName} tintKey={objectType || objectName} lg />
        <div className="crm-hero__main">
          <div ref={heading} className="crm-hero__name" role="heading" aria-level={2} tabIndex={-1}>
            {objectName}
            <TypeTag objectType={objectType} />
          </div>
          <div className="crm-hero__meta">
            <span>vue CRM de l&apos;établissement — tous acteurs confondus</span>
          </div>
          <div className="crm-hero__pills">
            {localChanges && <span className="pill-mini" role="status">Modifications non enregistrées</span>}
            <span className="pill-mini">
              {actors.length} acteur{actors.length > 1 ? 's' : ''} lié{actors.length > 1 ? 's' : ''}
            </span>
            <span className="pill-mini">
              {snapshot.interactions.length} interaction{snapshot.interactions.length > 1 ? 's' : ''}
            </span>
          </div>
        </div>
        <div className="crm-hero__actions">
          {!hideOpenEditor && (
            <Link className="crm-btn" href={`/objects/${objectId}/edit`} onNavigate={onOpenEditor}>
              <ExternalLink size={13} aria-hidden /> Ouvrir dans l&apos;éditeur
            </Link>
          )}
          <button
            type="button"
            className="crm-btn primary"
            disabled={!canWrite}
            title={canWrite ? undefined : CRM_READ_ONLY_REASON}
            onClick={() => setComposerOpen(true)}
          >
            <Plus size={13} aria-hidden /> Nouvelle interaction
          </button>
        </div>
      </div>

      <div className="crm-fgrid">
        <div className="crm-panel">
          <div className="crm-panel__head">
            <h3>Historique CRM de l&apos;établissement</h3>
          </div>
          <div className="crm-panel__body">
            <CrmTimeline
              items={timelineItems}
              showActor
              showContext={false}
              onOpenActor={onOpenActor}
              emptyLabel="Aucune interaction enregistrée pour cet établissement."
              canWrite={canWrite}
              readOnlyReason={CRM_READ_ONLY_REASON}
              onReply={handleReply}
              onChangeStatus={handleChangeStatus}
              loadAwaitingSince={loadAwaitingSince}
              onEditInteraction={handleEditInteraction}
              onDeleteInteraction={handleDeleteInteraction}
              onCreateTask={setTaskFromInteraction}
            />
          </div>
        </div>

        <div className="crm-rail">
          <div className="rcard" role="group" aria-label="Acteurs liés">
            <h4>Acteurs liés</h4>
            {actors.map((actor) => (
              <button key={actor.actorId} type="button" className="rel-row" onClick={() => onOpenActor(actor.actorId)}>
                <Pav name={actor.displayName} tintKey={actor.actorId} photoUrl={actor.photoUrl} />
                <span className="who">
                  <strong>{actor.displayName}</strong>
                  <small>{actor.roleName ?? '—'}</small>
                </span>
                {actor.isPrimary && <span className="pill-mini principal">principal</span>}
                <span className="crm-row__go" aria-hidden>
                  <ChevronRight size={12} />
                </span>
              </button>
            ))}
            {actors.length === 0 && <p className="crm-rail__empty">Aucun acteur lié à cet établissement.</p>}
            <p className="crm-rail__note">
              L&apos;établissement est le contexte de la relation — les interactions appartiennent aux acteurs.
            </p>
          </div>
        </div>
      </div>

      {composerOpen && canWrite && (
        <CrmInteractionModal
          fixedContext={{ objectId, objectName }}
          actorOptions={actors.map((actor) => ({ actorId: actor.actorId, displayName: actor.displayName }))}
          topics={topicsQuery.data ?? []}
          onClose={() => setComposerOpen(false)}
          onSaved={() => void queryClient.invalidateQueries({ queryKey: crmQueryKeys.object(objectId) })}
        />
      )}

      {taskFromInteraction && canWrite && (
        <CrmTaskFromInteractionModal
          interaction={taskFromInteraction}
          onClose={() => setTaskFromInteraction(null)}
          // Une tâche n'est pas une interaction : cette vue ne l'affiche pas, on n'invalide
          // donc PAS son propre snapshot — seulement le kanban.
          onSaved={() => void queryClient.invalidateQueries({ queryKey: crmQueryKeys.tasks })}
        />
      )}
    </div>
  );
}
