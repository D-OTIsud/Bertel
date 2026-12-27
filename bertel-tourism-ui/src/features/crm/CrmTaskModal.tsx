"use client";
import { crmQueryKeys } from '../../lib/crm-query-keys';


// Modal « Nouvelle tâche » (§61 rectif PO point 3 + assignation PO point 4) — deux points
// d'entrée. L'établissement se choisit dans un SearchSelect (picker maison : combobox +
// recherche), qui ne propose que des options valides ⇒ résolution par objectId, plus de
// saisie libre nom → id. Le prop `picker` ne gouverne plus que l'état initial :
// - fiche acteur (picker='select') : établissement REQUIS parmi les établissements de
//   l'acteur (la tâche est ancrée objet) ; la tâche est rattachée à l'acteur (actorId).
//   Si l'acteur n'a QU'UN établissement, il est pré-sélectionné (PO point 3).
// - onglet Tâches (picker='datalist') : annuaire complet, sans rattachement acteur et SANS
//   pré-sélection (le choix reste explicite parmi tout l'annuaire).
// Les DEUX entrées portent un sélecteur « Attribuer à » — 16w : sélection MULTIPLE, défaut =
// utilisateur courant ; les ids choisis partent en `assigneeIds` (chacun validé serveur comme
// membre de l'ORG ; un ensemble vide est refusé côté serveur ET côté bouton).
// Toujours ouvert sous gating write_crm_notes (boutons d'ouverture désactivés sinon).

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ExternalLink, Trash2, Upload } from 'lucide-react';
import { listCrmAssignees, saveCrmTask } from '../../services/crm';
import { deleteTaskDocument, getTaskDocumentUrl, uploadTaskDocument } from '../../services/task-documents';
import { CRM_DOCUMENT_ACCEPT } from '../../services/document-accept';
import { useSupabaseAccessToken } from '../../hooks/useSupabaseAccessToken';
import { useSessionStore } from '../../store/session-store';
import { formatDocumentSize, toDateInputValue } from './crm-view-utils';
import { dateInputOffset } from './crm-date-input';
import type { CrmTimelineCardItem } from './crm-primitives';
import { SearchMultiSelect, SearchSelect } from '../../components/ui/pickers';
import type { CrmTask } from '../../types/domain';
import { EditorModal } from '../object-editor/primitives/EditorModal';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import './crm-editor-modal.css';

/**
 * Création d'une tâche DEPUIS une demande (carte du fil). Enveloppe `CrmTaskModal` avec le
 * verrou d'établissement et le lien d'interaction déjà posés — les trois surfaces qui
 * rendent un fil (fiche acteur, vue établissement, timeline) la montent à l'identique, ce
 * qui évite trois copies du même câblage et donc trois occasions de diverger.
 *
 * Ne rend RIEN si l'interaction n'a pas d'établissement : le serveur refuserait le lien
 * (22023). Ce cas est déjà annoncé côté carte par un bouton désactivé avec sa raison, il
 * n'est donc pas silencieux.
 */
export function CrmTaskFromInteractionModal({
  interaction,
  actorId,
  onClose,
  onSaved,
}: {
  interaction: CrmTimelineCardItem;
  /** Force l'acteur (la fiche acteur le connaît par sa route ; ses cartes ne le portent pas). */
  actorId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  if (!interaction.objectId) return null;
  const fixedObject = {
    objectId: interaction.objectId,
    objectName: interaction.objectName ?? interaction.objectId,
  };
  const resolvedActorId = actorId ?? interaction.actorId ?? undefined;
  return (
    <CrmTaskModal
      picker="select"
      // `fixedObject` verrouille l'affichage ; `objectOptions` fait résoudre `resolvedObject`
      // (sans quoi « Créer » resterait grisé sans explication).
      fixedObject={fixedObject}
      objectOptions={[fixedObject]}
      relatedInteractionId={interaction.id}
      {...(resolvedActorId ? { actorId: resolvedActorId } : {})}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

export function CrmTaskModal({
  task,
  actorId,
  objectOptions,
  picker,
  fixedObject,
  defaultObjectId,
  relatedInteractionId,
  onClose,
  onSaved,
}: {
  /**
   * Mode ÉDITION : tâche existante pré-remplie, établissement verrouillé (le serveur
   * accepterait un déplacement mais on ne l'offre pas), soumission par `saveCrmTask({id,…})`
   * — la description est TOUJOURS envoyée (`''` = effacement, NULLIF serveur). La Task 9
   * y accrochera la section pièces jointes.
   */
  task?: CrmTask;
  /** Fiche acteur : rattache la tâche à l'acteur (save_crm_task.actor_id). */
  actorId?: string;
  objectOptions: Array<{ objectId: string; objectName: string }>;
  picker: 'select' | 'datalist';
  /** Fiche ouverte depuis un établissement : il est proposé d'office, sans être imposé. */
  defaultObjectId?: string;
  /**
   * Établissement IMPOSÉ (création depuis une demande) : rendu en lecture seule au lieu du
   * picker. Le verrou est ÉNONCÉ, pas subi — passer une seule option verrouillerait de fait
   * aujourd'hui (pré-sélection + pas de ligne « Aucun »), mais un futur `allowClear` ou une
   * seconde option rouvrirait le refus serveur 22023 sans que rien ne le signale.
   * L'hôte doit AUSSI le passer dans `objectOptions`, sinon `resolvedObject` reste nul et
   * le bouton « Créer » est mort sans explication.
   */
  fixedObject?: { objectId: string; objectName: string };
  /**
   * Interaction de suivi à lier (§66). `api.save_crm_task` valide que son `object_id` est
   * celui de la tâche — d'où `fixedObject`, qui rend ce refus impossible côté UI.
   */
  relatedInteractionId?: string;
  onClose: () => void;
  /** Appelé APRÈS écriture confirmée — la vue invalide ses queries. */
  onSaved: () => void;
}) {
  const currentUserId = useSessionStore((state) => state.userId);
  const assigneesQuery = useQuery({ queryKey: crmQueryKeys.assignees, queryFn: listCrmAssignees });
  const assignees = assigneesQuery.data ?? [];

  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [detailsOpen, setDetailsOpen] = useState(Boolean(task?.description));
  // Auto-sélection PO point 3 : en mode select avec UN SEUL établissement, on le pré-coche
  // (le champ est requis ⇒ formulaire plus proche du submit). Sinon vide (choix explicite).
  // En édition, l'établissement vient de la tâche elle-même (verrouillé, cf. rendu plus bas).
  const [objectId, setObjectId] = useState(() => {
    if (task) return task.objectId;
    if (fixedObject) return fixedObject.objectId;
    if (objectOptions.some((object) => object.objectId === defaultObjectId)) return defaultObjectId ?? '';
    return picker === 'select' && objectOptions.length === 1 ? objectOptions[0].objectId : '';
  });
  // Pré-remplissage de l'échéance DANS LE FUSEAU D'AFFICHAGE DE LA CARTE, jamais en UTC.
  // `dueAt.slice(0, 10)` prenait la date UTC de l'horodatage alors que la carte kanban la rend
  // en heure locale (`formatShort`) : à UTC+4, une `due_at` entre 20:00Z et 24:00Z faisait
  // afficher J+1 par la carte et J par le modal — et enregistrer PERSISTAIT l'écart.
  const [dueAt, setDueAt] = useState(() => toDateInputValue(task?.dueAt));
  // 16w — `null` = « l'utilisateur n'a encore rien choisi », distinct de `[]` = « il a tout
  // décoché ». La sélection effective est DÉRIVÉE : le défaut s'applique donc même si la
  // liste des assignables arrive APRÈS l'ouverture du modal (aucune sélection perdue), et
  // le moindre geste de l'utilisateur l'emporte définitivement.
  // En édition, les assignés actuels de la tâche jouent le rôle du « déjà choisi » : pas de
  // défaut à calculer, ils sont connus dès le départ.
  const [pickedAssignees, setPickedAssignees] = useState<string[] | null>(
    task ? task.assignees.map((assignee) => assignee.userId) : null,
  );

  // Les deux modes (fiche acteur / onglet Tâches) résolvent désormais par objectId : le
  // SearchSelect ne rend que des options valides (plus de saisie libre nom → id fragile).
  const resolvedObject = objectOptions.find((object) => object.objectId === objectId) ?? null;

  const defaultAssignees = useMemo(() => {
    if (assignees.length === 0) return [];
    if (currentUserId && assignees.some((a) => a.userId === currentUserId)) return [currentUserId];
    return [assignees[0].userId];
  }, [assignees, currentUserId]);
  const selectedAssignees = pickedAssignees ?? defaultAssignees;

  const createMutation = useMutation({
    mutationFn: () => {
      if (task) {
        // Édition : update PARTIEL par id. `objectId` n'est jamais envoyé — l'établissement
        // est verrouillé côté UI, et l'omettre de fait interdit tout déplacement, même si le
        // serveur l'accepterait. La description est TOUJOURS envoyée : '' = effacement
        // explicite (le serveur la convertit en NULL via NULLIF), contrairement à la
        // création où la clé absente signifie « ne rien écrire ».
        return saveCrmTask({
          id: task.id,
          title: title.trim(),
          description: description.trim(),
          dueAt: dueAt || null,
          assigneeIds: selectedAssignees,
        });
      }
      if (!resolvedObject) return Promise.reject(new Error('Établissement non résolu'));
      return saveCrmTask({
        objectId: resolvedObject.objectId,
        ...(actorId ? { actorId } : {}),
        // Clé ABSENTE quand il n'y a pas de lien : le RPC lit `payload ? 'related_interaction_id'`,
        // une clé présente à '' vaudrait un détachement explicite.
        ...(relatedInteractionId ? { relatedInteractionId } : {}),
        // Clé ABSENTE quand vide à la création : ne rien écrire ≠ écrire un effacement.
        ...(description.trim() ? { description: description.trim() } : {}),
        title: title.trim(),
        dueAt: dueAt || null,
        assigneeIds: selectedAssignees,
      });
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  // Task 9 — pièces jointes (mode ÉDITION uniquement, cf. rendu plus bas). Les trois
  // mutations appellent `onSaved()` (invalide `crm-tasks`, la liste `task.documents` se
  // rafraîchit) mais NE FERMENT PAS le modal : contrairement à `createMutation`, l'utilisateur
  // doit pouvoir enchaîner plusieurs ajouts/suppressions sans rouvrir la fenêtre. `task!`/
  // `accessToken!` : ces mutations ne sont déclenchables que par des boutons désactivés tant
  // que `task`/`accessToken` sont absents (cf. rendu), jamais appelées hors de ce cas.
  const accessToken = useSupabaseAccessToken();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Bannière d'erreur = état local UNIQUE, plutôt que dérivée en cascade des trois
  // `mutation.error` (upload ?? delete ?? open). Raison : `error` d'une `useMutation`
  // react-query v5 n'est remise à zéro QUE quand cette même mutation est rejouée — une
  // cascade de `??` peut donc afficher l'échec d'une mutation A alors qu'une mutation B,
  // postérieure, vient de RÉUSSIR (A n'a jamais été rejouée, son `error` traîne). Avec un
  // état local effacé au DÉBUT de chaque action (`onMutate`, avant même de savoir si elle
  // va réussir) et renseigné seulement à l'échec (`onError`), chaque mutation porte sa
  // propre règle sans avoir besoin de connaître ses sœurs. C'est délibérément préféré à
  // « reset() des deux autres mutations à chaque déclenchement » : ce second schéma est
  // symétrique en O(n²) entre mutations (ajouter une 4e action document imposerait de
  // penser à la reset-er ET à la faire reset-er par les trois existantes) — un oubli
  // reproduirait exactement ce bug sans qu'aucun test unitaire isolé par mutation ne
  // l'attrape. L'état local, lui, reste correct par construction quel que soit le nombre
  // de mutations futures.
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [deletion, setDeletion] = useState<{ taskId: string; documentId: string; title: string } | null>(null);
  const deleteInFlight = useRef(false);
  const documentsRef = useRef<HTMLElement>(null);
  const deleteFocus = useRef<{ opener: HTMLButtonElement; taskId: string; host: HTMLElement | null } | null>(null);

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadTaskDocument({ taskId: task!.id, file, accessToken: accessToken! }),
    onMutate: () => setDocumentError(null),
    onSuccess: () => onSaved(),
    onError: (error) => setDocumentError((error as Error).message),
  });
  const deleteMutation = useMutation({
    mutationFn: (input: { taskId: string; documentId: string; accessToken: string }) => deleteTaskDocument(input),
    onMutate: () => setDocumentError(null),
    onSuccess: (_result, input) => {
      setDeletion((current) => current?.taskId === input.taskId && current.documentId === input.documentId ? null : current);
      onSaved();
    },
    onError: (error) => setDocumentError((error as Error).message),
    onSettled: () => { deleteInFlight.current = false; },
  });
  const openMutation = useMutation({
    mutationFn: (documentId: string) => getTaskDocumentUrl({ taskId: task!.id, documentId, accessToken: accessToken! }),
    onMutate: () => setDocumentError(null),
    onSuccess: (url) => window.open(url, '_blank', 'noopener'),
    onError: (error) => setDocumentError((error as Error).message),
  });
  const documentPending = uploadMutation.isPending || deleteMutation.isPending || openMutation.isPending;
  const deleteContext = useRef({ task, accessToken, documentPending });
  deleteContext.current = { task, accessToken, documentPending };
  function confirmDeletion() {
    if (!deletion || deleteInFlight.current) return;
    const current = deleteContext.current;
    if (current.task?.id !== deletion.taskId || !current.task.documents.some((document) => document.id === deletion.documentId)) {
      setDocumentError('Ce document n’est plus disponible pour la suppression. Fermez cette confirmation et actualisez la liste.');
      return;
    }
    if (!current.accessToken) { setDocumentError('Session expirée. Reconnectez-vous pour supprimer ce document.'); return; }
    if (current.documentPending) return;
    deleteInFlight.current = true;
    deleteMutation.mutate({ taskId: deletion.taskId, documentId: deletion.documentId, accessToken: current.accessToken });
  }
  useEffect(() => {
    if (deletion || !deleteFocus.current) return;
    const focus = deleteFocus.current;
    const timer = window.setTimeout(() => {
      const active = document.activeElement;
      // Radix restores the opener first; refreshed props may subsequently remove
      // it. Keep focus in the attachment section in that case (or after token loss).
      if (active !== document.body && active !== focus.opener && active !== focus.host) return;
      if (focus.taskId === task?.id && focus.opener.isConnected && !focus.opener.disabled) focus.opener.focus();
      else (documentsRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])') ?? documentsRef.current)?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [deletion, task, accessToken, documentPending]);

  // Au moins une personne : la garde est ici ET côté serveur (22023). On ne soumet jamais
  // un tableau vide « pour voir ». `resolvedObject` n'est requis qu'à la CRÉATION — en
  // édition `objectOptions` est vide (établissement verrouillé), donc `resolvedObject` est
  // toujours nul et exiger sa présence rendrait « Enregistrer » mort sans explication.
  const canSubmit =
    Boolean(title.trim()) &&
    (Boolean(task) || Boolean(resolvedObject)) &&
    selectedAssignees.length > 0 &&
    !createMutation.isPending;
  const assigneesMissing = selectedAssignees.length === 0;

  const resolvedObjectName = task?.objectName ?? fixedObject?.objectName ?? resolvedObject?.objectName ?? 'Établissement à choisir';
  const dueDateLabel = dueAt ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(`${dueAt}T12:00:00`)) : 'Sans échéance';
  const selectedAssigneeNames = assignees.filter((assignee) => selectedAssignees.includes(assignee.userId)).map((assignee) => assignee.displayName);
  const footerNote = task
    ? canSubmit ? 'Modifications prêtes à enregistrer.' : 'Ajoutez un titre et assignez au moins une personne.'
    : !title.trim() ? 'Ajoutez un titre à la tâche.' : !resolvedObject ? 'Choisissez un établissement.' : assigneesMissing ? 'Choisissez au moins une personne.' : 'Prêt à créer.';
  const preview = (
    <>
      <h3>{task ? 'Dans la liste des tâches' : 'Aperçu de la tâche'}</h3>
      <div className="crm-edit-preview">
        <div className="crm-edit-preview__task">
          <span className="crm-edit-preview__checkbox" aria-hidden />
          <div>
            <strong>{title.trim() || 'Nouvelle tâche'}</strong>
            <p>{resolvedObjectName}</p>
          </div>
        </div>
        {description.trim() && <p>{description.trim()}</p>}
        <span className="crm-edit-preview__tag">{dueDateLabel}</span>
        {selectedAssigneeNames.length > 0 && <p>{selectedAssigneeNames.join(' · ')}</p>}
      </div>
      <h3>Avant d’enregistrer</h3>
      <ul className="ed-record-modal__checks">
        <li data-complete={Boolean(title.trim())}><span aria-hidden>{title.trim() ? '✓' : '○'}</span> Tâche</li>
        <li data-complete={Boolean(task || resolvedObject)}><span aria-hidden>{task || resolvedObject ? '✓' : '○'}</span> Établissement</li>
        <li data-complete={selectedAssignees.length > 0}><span aria-hidden>{selectedAssignees.length > 0 ? '✓' : '○'}</span> Personne(s) <span>{selectedAssignees.length || ''}</span></li>
      </ul>
      {relatedInteractionId && <p className="crm-edit-note">Cette tâche sera liée à l’interaction déjà enregistrée.</p>}
    </>
  );

  return (
    <EditorModal
      open
      className="crm-app ed-record-modal--crm-task"
      title={task ? 'Modifier la tâche' : relatedInteractionId ? 'Nouvelle tâche liée à la demande' : 'Nouvelle tâche'}
      eyebrow="Relation professionnels"
      onClose={onClose}
      onSave={() => createMutation.mutate()}
      saveLabel={task ? 'Enregistrer' : 'Créer la tâche'}
      saveDisabled={!canSubmit}
      size="xl"
      aside={preview}
      footerNote={footerNote}
    >
      <label className="crm-field crm-edit-title">
        Que faut-il faire ?
        <input aria-label="Titre de la tâche" placeholder="ex. Rappeler pour les tarifs 2027" value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <details className="crm-edit-details" open={detailsOpen} onToggle={(event) => setDetailsOpen(event.currentTarget.open)}>
        <summary>{detailsOpen ? 'Masquer les détails' : '+ Ajouter des détails'}</summary>
        <label className="crm-field">
          Description
          <textarea aria-label="Description de la tâche" placeholder="Décrire la tâche (facultatif)" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
        </label>
      </details>
      <label className="crm-field">
        Établissement
        {task || fixedObject ? (
          <span className="crm-field__static">{task ? task.objectName : fixedObject!.objectName}</span>
        ) : (
          <SearchSelect aria-label="Établissement" value={objectId} options={objectOptions.map((object) => ({ code: object.objectId, label: object.objectName }))} onChange={setObjectId} placeholder="— Rechercher un établissement —" searchPlaceholder="Rechercher un établissement…" />
        )}
      </label>
      <section className="ed-modal__section crm-edit-section">
        <h3>Pour quand ?</h3>
        <div className="crm-edit-quick-dates" role="group" aria-label="Échéance rapide">
          {[
            { label: 'Aujourd’hui', value: dateInputOffset(0) },
            { label: 'Demain', value: dateInputOffset(1) },
            { label: 'Dans 1 semaine', value: dateInputOffset(7) },
            { label: 'Sans échéance', value: '' },
          ].map((option) => <button key={option.label} type="button" aria-pressed={dueAt === option.value} className={dueAt === option.value ? 'is-active' : ''} onClick={() => setDueAt(option.value)}>{option.label}</button>)}
          <label className="crm-edit-date">Choisir une date…<input aria-label="Échéance" type="date" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label>
        </div>
      </section>
      <section className="ed-modal__section crm-edit-section">
        <h3>Qui s’en occupe ? <small>· une ou plusieurs personnes</small></h3>
        <SearchMultiSelect aria-label="Attribuer à" values={selectedAssignees} options={assignees.map((assignee) => ({ code: assignee.userId, label: assignee.displayName }))} onChange={setPickedAssignees} placeholder="— Choisir une ou plusieurs personnes —" searchPlaceholder="Rechercher une personne…" emptyLabel={assigneesQuery.isLoading ? 'Chargement des personnes…' : assigneesQuery.isError ? 'Impossible de charger les personnes.' : 'Aucune personne assignable'} />
        {assigneesMissing && !assigneesQuery.isLoading && <p className="crm-field__hint">Choisissez au moins une personne.</p>}
      </section>
      {task ? (
        <details className="crm-edit-details crm-edit-documents">
          <summary>Pièces jointes · {task.documents.length}</summary>
          <section ref={documentsRef} tabIndex={-1} aria-label="Pièces jointes de la tâche" className="crm-field">
            <ul className="crm-doc-list">
              {task.documents.map((doc) => (
                <li key={doc.id} className="crm-doc-list__row">
                  <span className="crm-doc-list__title">{doc.title}</span><span className="crm-doc-list__size">{formatDocumentSize(doc.sizeBytes)}</span>
                  <button type="button" className="crm-btn sm" aria-label={`Ouvrir « ${doc.title} »`} disabled={!accessToken || documentPending} onClick={() => openMutation.mutate(doc.id)}><ExternalLink size={11} aria-hidden /> Ouvrir</button>
                  <button type="button" className="crm-btn sm crm-btn--danger-ghost" aria-label={`Supprimer « ${doc.title} »`} disabled={!accessToken || documentPending} onClick={(event) => {
                    deleteFocus.current = { opener: event.currentTarget, taskId: task.id,
                      host: event.currentTarget.closest<HTMLElement>('[role="dialog"][data-state="open"]') };
                    setDocumentError(null);
                    setDeletion({ taskId: task.id, documentId: doc.id, title: doc.title });
                  }}><Trash2 size={11} aria-hidden /> Supprimer</button>
                </li>
              ))}
              {task.documents.length === 0 && <li className="crm-field__hint">Aucune pièce jointe.</li>}
            </ul>
            <input ref={fileInputRef} type="file" aria-label="Ajouter un document" accept={CRM_DOCUMENT_ACCEPT} style={{ display: 'none' }} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) uploadMutation.mutate(file); }} />
            <button type="button" className="crm-btn sm" disabled={!accessToken || documentPending} onClick={() => fileInputRef.current?.click()}><Upload size={11} aria-hidden /> Ajouter un document</button>
            {documentError && <div className="inline-alert" role="alert">{documentError}</div>}
          </section>
        </details>
      ) : (
        <p className="crm-edit-note">Enregistrez la tâche pour joindre des documents.</p>
      )}
      {createMutation.isError && <div className="inline-alert" role="alert">{task ? 'Échec de l’enregistrement' : 'Échec de la création'} : {(createMutation.error as Error).message}</div>}
      <div onKeyDown={(event) => { if (deletion) event.stopPropagation(); }}>
        <ConfirmDialog
          open={Boolean(deletion)}
          appearance="editor"
          title="Supprimer le document"
          message={<>
            Supprimer « {deletion?.title} » ? Le fichier sera définitivement effacé.
            {documentError && <span className="inline-alert" role="alert">{documentError}</span>}
          </>}
          confirmLabel="Supprimer"
          tone="danger"
          busy={deleteMutation.isPending}
          onCancel={() => { if (!deleteInFlight.current) setDeletion(null); }}
          onConfirm={confirmDeletion}
        />
      </div>
    </EditorModal>
  );
}
