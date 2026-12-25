"use client";
import { crmQueryKeys } from '../../lib/crm-query-keys';


import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, ExternalLink, FileText, Trash2, Upload } from 'lucide-react';
import {
  listActorSupport,
  listObjectDocumentTypes,
  type ActorSupportDocument,
} from '../../services/crm';
import {
  deleteActorDocument,
  getActorDocumentUrl,
  promoteActorDocument,
  uploadActorDocument,
} from '../../services/actor-documents';
import { CRM_DOCUMENT_ACCEPT } from '../../services/document-accept';
import { useSupabaseAccessToken } from '../../hooks/useSupabaseAccessToken';
import { CRM_READ_ONLY_REASON, formatDocumentSize, formatShort } from './crm-view-utils';
import { CrmModal } from './CrmModal';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { strictErrorMessage } from '../../lib/strict-error-message';

interface LinkedObjectOption {
  objectId: string;
  objectName: string;
}

interface PromotionDraft {
  actorId: string;
  document: ActorSupportDocument;
  objectId: string;
  roleCode: string;
  title: string;
}

function errorMessage(error: unknown): string {
  return strictErrorMessage(error, 'Une erreur est survenue.');
}

/** Raison qui interdit le transfert, ou `null` si la saisie est valide. */
function getPromotionBlocker(draft: PromotionDraft, context: {
  actorId: string;
  canWrite: boolean;
  accessToken: string | null;
  objects: LinkedObjectOption[];
  documents: ActorSupportDocument[];
  types: { code: string }[];
  typesError: boolean;
  typesLoading: boolean;
}): string | null {
  if (!context.canWrite) return CRM_READ_ONLY_REASON;
  if (!context.accessToken) return 'Session expirée. Reconnectez-vous pour transférer ce document.';
  if (context.actorId !== draft.actorId
    || !context.documents.some((document) => document.documentId === draft.document.documentId && document.status === 'active')) {
    return 'Ce document n’est plus disponible pour le transfert. Fermez cette fenêtre et actualisez la liste.';
  }
  if (context.objects.length === 0) return 'Aucun établissement n’est rattaché à cet acteur.';
  if (!context.objects.some((object) => object.objectId === draft.objectId)) {
    return draft.objectId
      ? 'L’établissement choisi n’est plus disponible. Choisissez-en un autre.'
      : 'Choisissez un établissement pour continuer.';
  }
  if (context.typesLoading) return 'Chargement des types de document…';
  if (context.typesError || context.types.length === 0) return 'Le transfert nécessite un type de document disponible.';
  if (!context.types.some((type) => type.code === draft.roleCode)) return 'Choisissez un type de document disponible.';
  if (!draft.title.trim()) return 'Saisissez un titre pour continuer.';
  return null;
}

/** Zone d'ajout dédiée au rail droit de l'onglet Documents. */
export function CrmActorDocumentDropzone({
  actorId,
  canWrite,
}: {
  actorId: string;
  canWrite: boolean;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const accessToken = useSupabaseAccessToken();
  const [isDragging, setIsDragging] = useState(false);

  const refresh = () => queryClient.invalidateQueries({ queryKey: crmQueryKeys.actorSupport(actorId) });
  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!accessToken) throw new Error('Session expirée. Reconnectez-vous pour ajouter un document.');
      return uploadActorDocument({ actorId, file, accessToken });
    },
    onSuccess: () => {
      if (fileInputRef.current) fileInputRef.current.value = '';
      void refresh();
    },
  });

  const canUpload = canWrite && Boolean(accessToken) && !uploadMutation.isPending;
  const disabledReason = !canWrite
    ? CRM_READ_ONLY_REASON
    : !accessToken
      ? 'Session indisponible. Reconnectez-vous pour ajouter un document.'
      : undefined;

  function addFile(file: File | undefined) {
    if (file && canUpload) uploadMutation.mutate(file);
  }

  return (
    <section className="rcard crm-actor-docs-upload" aria-labelledby="crm-actor-documents-upload-title">
      <h4 id="crm-actor-documents-upload-title">Ajouter un document</h4>
      <button
        type="button"
        className={'crm-actor-docs-dropzone' + (isDragging ? ' is-dragging' : '')}
        disabled={!canUpload}
        title={disabledReason}
        onClick={() => fileInputRef.current?.click()}
        onDragEnter={(event) => {
          event.preventDefault();
          if (canUpload) setIsDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          event.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragging(false);
          addFile(event.dataTransfer.files?.[0]);
        }}
      >
        <Upload size={22} aria-hidden />
        <strong>{uploadMutation.isPending ? 'Ajout en cours…' : 'Déposez un fichier ici'}</strong>
        <span>ou cliquez pour le sélectionner</span>
        <small>JPG, PNG, WebP · 2 000 px max<br />PDF · 5 Mo max</small>
      </button>
      <input
        ref={fileInputRef}
        className="crm-actor-docs__file-input"
        type="file"
        accept={CRM_DOCUMENT_ACCEPT}
        aria-label="Sélectionner un document à ajouter"
        onChange={(event) => addFile(event.target.files?.[0])}
      />
      {uploadMutation.isError && (
        <div className="inline-alert" role="alert">{errorMessage(uploadMutation.error)}</div>
      )}
    </section>
  );
}

/**
 * Bibliothèque privée d'un acteur en accompagnement. Un fichier reste indépendant de tout
 * établissement jusqu'à son transfert explicite vers object_document.
 */
export function CrmActorDocuments({
  actorId,
  canWrite,
  objects,
}: {
  actorId: string;
  canWrite: boolean;
  objects: LinkedObjectOption[];
}) {
  const queryClient = useQueryClient();
  const accessToken = useSupabaseAccessToken();
  const [promotion, setPromotion] = useState<PromotionDraft | null>(null);
  const [step, setStep] = useState<'choose' | 'review'>('choose');
  const [editingTitle, setEditingTitle] = useState(false);
  const [finalError, setFinalError] = useState<string | null>(null);
  const promotionInFlight = useRef(false);
  const pendingFocus = useRef<'title' | 'review' | 'choose' | null>(null);
  const retryRequested = useRef(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const chooseRef = useRef<HTMLDivElement>(null);
  const destinationRef = useRef<HTMLInputElement>(null);
  const typeRef = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const fieldId = useId();
  const statusId = `${fieldId}-status`;
  const [openingDocumentId, setOpeningDocumentId] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [deletion, setDeletion] = useState<{
    actorId: string; documentId: string; title: string;
  } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteInFlight = useRef(false);
  const documentsRef = useRef<HTMLElement>(null);
  const deleteFocus = useRef<{ opener: HTMLButtonElement; actorId: string; host: HTMLElement | null } | null>(null);

  const supportQuery = useQuery({
    queryKey: crmQueryKeys.actorSupport(actorId),
    queryFn: () => listActorSupport(actorId),
  });
  const documentTypesQuery = useQuery({
    queryKey: crmQueryKeys.objectDocumentTypes,
    queryFn: listObjectDocumentTypes,
  });

  const deleteMutation = useMutation({
    mutationFn: async (input: { actorId: string; documentId: string; accessToken: string }) => {
      await deleteActorDocument(input);
    },
    onSuccess: (_result, input) => {
      setDeletion((current) => current?.actorId === input.actorId && current.documentId === input.documentId ? null : current);
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.actorSupport(input.actorId) });
    },
    onError: (error) => setDeleteError(errorMessage(error)),
    onSettled: () => { deleteInFlight.current = false; },
  });

  const promoteMutation = useMutation({
    mutationFn: async (draft: PromotionDraft & { accessToken: string }) => {
      await promoteActorDocument({
        actorId: draft.actorId,
        documentId: draft.document.documentId,
        objectId: draft.objectId,
        roleCode: draft.roleCode,
        title: draft.title.trim(),
        accessToken: draft.accessToken,
      });
    },
    onSuccess: (_result, draft) => {
      setPromotion(null);
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.actorSupport(draft.actorId) });
    },
    onSettled: () => { promotionInFlight.current = false; },
  });

  async function openDocument(documentId: string) {
    if (!accessToken) {
      setOpenError('Session expirée. Reconnectez-vous pour consulter ce document.');
      return;
    }
    setOpenError(null);
    setOpeningDocumentId(documentId);
    try {
      const url = await getActorDocumentUrl({ actorId, documentId, accessToken });
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (error) {
      setOpenError(errorMessage(error));
    } finally {
      setOpeningDocumentId(null);
    }
  }

  const documents = supportQuery.data?.documents ?? [];
  // Read the latest owner, session and query at the final click, never the snapshot
  // that opened the confirmation. Mutation variables then keep that owner stable.
  const deleteContext = useRef({ actorId, accessToken, canWrite, documents });
  deleteContext.current = { actorId, accessToken, canWrite, documents };
  function confirmDeletion() {
    if (!deletion || deleteInFlight.current) return;
    const current = deleteContext.current;
    if (current.actorId !== deletion.actorId || !current.documents.some((document) => document.documentId === deletion.documentId && document.status === 'active')) {
      setDeleteError('Ce document n’est plus disponible pour la suppression. Fermez cette confirmation et actualisez la liste.');
      return;
    }
    if (!current.canWrite) { setDeleteError(CRM_READ_ONLY_REASON); return; }
    if (!current.accessToken) { setDeleteError('Session expirée. Reconnectez-vous pour supprimer ce document.'); return; }
    deleteInFlight.current = true;
    setDeleteError(null);
    deleteMutation.mutate({ actorId: deletion.actorId, documentId: deletion.documentId, accessToken: current.accessToken });
  }

  // The house Modal restores focus after its exit animation. If a refreshed row
  // disappears later, recover again without stealing focus from another action.
  useEffect(() => {
    if (deletion || !deleteFocus.current) return;
    const focus = deleteFocus.current;
    const timer = window.setTimeout(() => {
      const active = document.activeElement;
      const parentRecovered = active instanceof HTMLElement && active.matches('[role="dialog"]')
        && documentsRef.current && active.contains(documentsRef.current);
      if (active !== document.body && active !== focus.opener && active !== focus.host && !parentRecovered) return;
      if (focus.actorId === actorId && focus.opener.isConnected && !focus.opener.disabled) focus.opener.focus();
      else {
        const target = documentsRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])');
        (target ?? documentsRef.current)?.focus();
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [deletion, documents, actorId, canWrite, accessToken]);
  const documentTypes = documentTypesQuery.data ?? [];
  // La saisie survit aux rafraîchissements : on revalide donc chaque choix contre les listes courantes.
  const destination = objects.find((object) => object.objectId === promotion?.objectId);
  const promotionType = documentTypesQuery.isError
    ? undefined
    : documentTypes.find((type) => type.code === promotion?.roleCode);
  const promotionBlocker = promotion
    ? getPromotionBlocker(promotion, {
      actorId, canWrite, accessToken, objects, documents, types: documentTypes,
      typesError: documentTypesQuery.isError, typesLoading: documentTypesQuery.isLoading,
    })
    : null;
  const mutationError = deleteError ?? promoteMutation.error;

  // Le type par défaut n'est fixé qu'une fois : un choix disparu n'est jamais remplacé.
  const firstTypeCode = documentTypesQuery.isError ? undefined : documentTypes[0]?.code;
  useEffect(() => {
    if (!firstTypeCode) return;
    setPromotion((current) => current && !current.roleCode ? { ...current, roleCode: firstTypeCode } : current);
  }, [firstTypeCode, promotion?.roleCode]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target === 'title') titleRef.current?.focus();
    else if (target === 'review') reviewRef.current?.focus();
    else (destinationRef.current ?? chooseRef.current?.querySelector<HTMLElement>('input, button'))?.focus();
  }, [step, editingTitle]);

  // Après « Réessayer », replacer le focus sur le choix retrouvé (ou de nouveau sur le bouton).
  useEffect(() => {
    if (!retryRequested.current || documentTypesQuery.isFetching) return;
    retryRequested.current = false;
    const active = document.activeElement;
    if (active !== document.body && active !== retryRef.current && !active?.matches('[role="dialog"]')) return;
    (typeRef.current ?? retryRef.current)?.focus();
  }, [documentTypesQuery.isFetching, documentTypesQuery.dataUpdatedAt, documentTypesQuery.errorUpdatedAt]);

  function openPromotion(source: ActorSupportDocument) {
    promoteMutation.reset();
    setStep('choose');
    setEditingTitle(false);
    setFinalError(null);
    pendingFocus.current = null;
    retryRequested.current = false;
    setPromotion({
      actorId,
      document: source,
      objectId: objects.length === 1 ? objects[0].objectId : '',
      roleCode: source.intendedRoleCode ?? firstTypeCode ?? '',
      title: source.title,
    });
  }

  function closePromotion() {
    if (!promotionInFlight.current) setPromotion(null);
  }

  function retryTypes() {
    if (documentTypesQuery.isFetching) return;
    retryRequested.current = true;
    void documentTypesQuery.refetch();
  }

  function reviewPromotion() {
    if (!promotion || promotionBlocker) return;
    setFinalError(null);
    pendingFocus.current = 'review';
    setStep('review');
  }

  function backToChoices() {
    if (promotionInFlight.current) return;
    promoteMutation.reset();
    setFinalError(null);
    pendingFocus.current = 'choose';
    setStep('choose');
  }

  function confirmPromotion(event: MouseEvent<HTMLButtonElement>) {
    // Le second clic d'un double-clic sur « Vérifier » ne vaut pas confirmation.
    if (event.detail > 1 || step !== 'review' || !promotion || promotionInFlight.current) return;
    // Lire le cache au moment du clic : il peut précéder le prochain rendu.
    const support = queryClient.getQueryData<{ documents: ActorSupportDocument[] }>(crmQueryKeys.actorSupport(actorId));
    const types = queryClient.getQueryState<Awaited<ReturnType<typeof listObjectDocumentTypes>>>(crmQueryKeys.objectDocumentTypes);
    const blocker = getPromotionBlocker(promotion, {
      actorId, canWrite, accessToken, objects,
      documents: support?.documents ?? [],
      types: types?.data ?? [],
      typesError: types?.status === 'error',
      typesLoading: types?.status === 'pending',
    });
    if (blocker || !accessToken) {
      setFinalError(blocker);
      return;
    }
    promotionInFlight.current = true;
    setFinalError(null);
    promoteMutation.mutate({ ...promotion, accessToken });
  }

  return (
    <>
      <section ref={documentsRef} tabIndex={-1} className="crm-panel crm-actor-docs" aria-labelledby="crm-actor-documents-title">
        <div className="crm-panel__head">
          <FileText size={15} aria-hidden />
          <h3 id="crm-actor-documents-title">Documents d&apos;accompagnement</h3>
          <span className="crm-actor-docs__count">{documents.length}</span>
        </div>
        <div className="crm-panel__body crm-actor-docs__body">
          <p className="crm-actor-docs__intro">
            Espace privé pour réunir les pièces du projet avant la création ou le rattachement à un établissement.
          </p>
          {supportQuery.isLoading && <p className="crm-rail__empty">Chargement des documents…</p>}
          {supportQuery.isError && <div className="inline-alert">{errorMessage(supportQuery.error)}</div>}
          {!supportQuery.isLoading && !supportQuery.isError && documents.length === 0 && (
            <div className="crm-actor-docs__empty">
              <FileText size={22} aria-hidden />
              <span>Aucun document pour le moment.</span>
            </div>
          )}
          {documents.length > 0 && (
            <ul className="crm-actor-docs__list">
              {documents.map((document) => (
                <li key={document.documentId} className="crm-actor-docs__row">
                  <FileText size={17} aria-hidden className="crm-actor-docs__icon" />
                  <div className="crm-actor-docs__meta">
                    <strong>{document.title}</strong>
                    <small>
                      {[
                        document.intendedRoleName,
                        // `api.list_actor_support` émet `coalesce(size_bytes, 0)` : sur CETTE
                        // route, 0 est LA SENTINELLE d'une taille absente autant qu'un fichier
                        // réellement vide, et rien côté client ne les sépare. On OMET donc le
                        // segment plutôt que d'afficher « 0 o », qui affirmerait une taille
                        // qu'on n'a pas — le mensonge même que `formatDocumentSize` refuse de
                        // faire pour `null`. Rétablir la distinction ici suppose de faire
                        // cesser le `coalesce` côté SQL (hors périmètre).
                        document.sizeBytes === 0 ? '' : formatDocumentSize(document.sizeBytes),
                        document.createdAt ? formatShort(document.createdAt) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </div>
                  {document.status === 'promoted' && <span className="pill-mini principal">Transféré</span>}
                  <div className="crm-actor-docs__actions">
                    <button
                      type="button"
                      className="crm-btn sm"
                      disabled={openingDocumentId === document.documentId}
                      onClick={() => void openDocument(document.documentId)}
                    >
                      <ExternalLink size={11} aria-hidden /> Ouvrir
                    </button>
                    {document.status === 'active' && (
                      <>
                        <button
                          type="button"
                          className="crm-btn sm"
                          disabled={!canWrite || objects.length === 0}
                          title={objects.length === 0 ? 'Rattachez d’abord un établissement pour transférer ce document.' : undefined}
                          onClick={() => openPromotion(document)}
                        >
                          <ArrowRight size={11} aria-hidden /> Transférer
                        </button>
                        <button
                          type="button"
                          className="crm-btn sm crm-btn--danger-ghost"
                          disabled={!canWrite || deleteMutation.isPending}
                          aria-label={`Supprimer ${document.title}`}
                          onClick={(event) => {
                            deleteFocus.current = { opener: event.currentTarget, actorId,
                              host: event.currentTarget.closest<HTMLElement>('[role="dialog"][data-state="open"]:not(.crm-modal):not(.app-modal)') };
                            setDeleteError(null);
                            setDeletion({ actorId, documentId: document.documentId, title: document.title });
                          }}
                        >
                          <Trash2 size={11} aria-hidden />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {canWrite && objects.length === 0 && documents.some((document) => document.status === 'active') && (
            <p className="crm-rail__note">Rattachez d’abord un établissement pour transférer un document.</p>
          )}
          {(openError || mutationError) && (
            <div className="inline-alert" role="alert">{openError ?? deleteError ?? errorMessage(mutationError)}</div>
          )}
        </div>
      </section>

      {/* Portal events also bubble through custom CRM modals: keep their Escape
          handler from closing the parent while the confirmation owns the key. */}
      <div onKeyDown={(event) => { if (deletion) event.stopPropagation(); }}>
        <ConfirmDialog
          open={Boolean(deletion)}
          appearance={deleteFocus.current?.host ? 'editor' : 'default'}
          title="Supprimer le document"
          message={<>
            Supprimer « {deletion?.title} » ? Le fichier sera définitivement effacé.
            {deleteError && <span className="inline-alert" role="alert">{deleteError}</span>}
          </>}
          confirmLabel="Supprimer"
          tone="danger"
          busy={deleteMutation.isPending}
          onCancel={() => { if (!deleteInFlight.current) setDeletion(null); }}
          onConfirm={confirmDeletion}
        />
      </div>

      {promotion && (
        <CrmModal
          title={step === 'review' ? 'Vérifiez la destination' : 'Transférer un document'}
          onClose={closePromotion}
          footer={step === 'choose' ? (
            <>
              <button key="cancel" type="button" className="crm-btn crm-transfer__secondary" onClick={closePromotion}>
                Annuler
              </button>
              <button
                key="verify"
                type="button"
                className="crm-btn primary crm-transfer__main"
                disabled={Boolean(promotionBlocker)}
                aria-describedby={statusId}
                onClick={reviewPromotion}
              >
                Vérifier
              </button>
            </>
          ) : (
            <>
              <button key="back" type="button" className="crm-btn crm-transfer__secondary" disabled={promoteMutation.isPending} onClick={backToChoices}>
                Retour
              </button>
              <button
                key="transfer"
                type="button"
                className="crm-btn primary crm-transfer__main"
                disabled={!promoteMutation.isPending && Boolean(promotionBlocker)}
                aria-disabled={promoteMutation.isPending || undefined}
                aria-describedby={statusId}
                onClick={confirmPromotion}
              >
                {promoteMutation.isPending ? 'Transfert…' : 'Transférer'}
              </button>
            </>
          )}
        >
          {step === 'choose' ? (
            <div ref={chooseRef} className="crm-transfer">
              <div className="crm-transfer__card">
                <p className="crm-transfer__file">
                  <FileText size={18} aria-hidden />
                  <strong>{promotion.document.title}</strong>
                </p>
                {editingTitle ? (
                  <label className="crm-field">
                    Titre
                    <input
                      ref={titleRef}
                      aria-label="Titre du document transféré"
                      value={promotion.title}
                      onChange={(event) => setPromotion({ ...promotion, title: event.target.value })}
                    />
                  </label>
                ) : (
                  <button
                    type="button"
                    className="crm-transfer__link"
                    onClick={() => { pendingFocus.current = 'title'; setEditingTitle(true); }}
                  >
                    Modifier le titre
                  </button>
                )}
              </div>

              <fieldset className="crm-transfer__group">
                <legend>Établissement destinataire</legend>
                {objects.map((object) => (
                  <label key={object.objectId} className="crm-transfer__destination">
                    <input
                      ref={promotion.objectId === object.objectId ? destinationRef : undefined}
                      type="radio"
                      name={`${fieldId}-destination`}
                      value={object.objectId}
                      checked={promotion.objectId === object.objectId}
                      onChange={() => setPromotion({ ...promotion, objectId: object.objectId })}
                    />
                    <span>{object.objectName}</span>
                  </label>
                ))}
              </fieldset>

              {documentTypesQuery.isError || (!documentTypesQuery.isLoading && documentTypes.length === 0) ? (
                <div className="crm-transfer__group">
                  <p className="crm-transfer__heading">Type de document</p>
                  <div className="inline-alert" role="alert">
                    {documentTypesQuery.isError
                      ? 'Impossible de charger les types de document. Votre saisie est conservée.'
                      : 'Aucun type de document disponible.'}
                  </div>
                  <button
                    ref={retryRef}
                    type="button"
                    className="crm-transfer__link"
                    aria-disabled={documentTypesQuery.isFetching || undefined}
                    onClick={retryTypes}
                  >
                    {documentTypesQuery.isFetching ? 'Nouvel essai…' : 'Réessayer'}
                  </button>
                </div>
              ) : documentTypesQuery.isLoading ? null : documentTypes.length <= 3 ? (
                <fieldset className="crm-transfer__group">
                  <legend>Type de document</legend>
                  <div className="crm-transfer__types">
                    {documentTypes.map((type, index) => (
                      <label key={type.code} className="crm-transfer__type">
                        <input
                          ref={(promotionType ? promotionType.code === type.code : index === 0) ? typeRef : undefined}
                          type="radio"
                          name={`${fieldId}-type`}
                          value={type.code}
                          checked={promotion.roleCode === type.code}
                          onChange={() => setPromotion({ ...promotion, roleCode: type.code })}
                        />
                        {promotion.roleCode === type.code && <Check size={16} aria-hidden />}
                        <span>{type.name}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <label className="crm-transfer__group">
                  <span className="crm-transfer__heading">Type de document</span>
                  <select
                    ref={typeRef}
                    className="crm-select"
                    value={promotionType?.code ?? ''}
                    onChange={(event) => setPromotion({ ...promotion, roleCode: event.target.value })}
                  >
                    {!promotionType && <option value="" disabled>Choisir un type</option>}
                    {documentTypes.map((type) => <option key={type.code} value={type.code}>{type.name}</option>)}
                  </select>
                </label>
              )}

              <p id={statusId} className="crm-transfer__status" role="status">{promotionBlocker}</p>
            </div>
          ) : (
            <div className="crm-transfer">
              <div ref={reviewRef} tabIndex={-1} className="crm-transfer__card" role="group" aria-label="Récapitulatif du transfert">
                <dl className="crm-transfer__recap">
                  <dt>Document d’origine</dt>
                  <dd>{promotion.document.title}</dd>
                  {promotion.title.trim() !== promotion.document.title && (
                    <>
                      <dt>Titre après transfert</dt>
                      <dd>{promotion.title.trim()}</dd>
                    </>
                  )}
                  <dt>Établissement destinataire</dt>
                  <dd>{destination?.objectName ?? 'Indisponible'}</dd>
                  <dt>Type de document</dt>
                  <dd>{promotionType?.name ?? 'Indisponible'}</dd>
                </dl>
              </div>
              <p className="crm-transfer__status">
                Le document sera déplacé dans la bibliothèque de l&apos;établissement et restera visible dans l&apos;historique de l&apos;acteur, sans dupliquer le fichier stocké.
              </p>
              <p id={statusId} className="crm-transfer__status" role="status">{promotionBlocker ?? finalError}</p>
              {promoteMutation.isError && <div className="inline-alert" role="alert">{errorMessage(promoteMutation.error)}</div>}
            </div>
          )}
        </CrmModal>
      )}
    </>
  );
}
