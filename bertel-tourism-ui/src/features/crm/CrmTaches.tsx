"use client";
import { crmQueryKeys } from '../../lib/crm-query-keys';


// Tâches et relances (§61, rectif PO point 1) — tableau KANBAN 3 colonnes sur les
// statuts RÉELS (todo / in_progress / done). La proximité d'échéance (ex-groupes
// late/today) est portée par un badge coloré DANS chaque carte (dueBadgeClassOf).
// Chaque tâche est rattachée à un établissement (contexte) cliquable → vue
// établissement, et optionnellement à un acteur cliquable → fiche acteur.
// Écritures via api.save_crm_task ; gating page-wide write_crm_notes (no-write-trap).

import { useId, useMemo, useRef, useState } from 'react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, GripVertical, Link2, Paperclip, Pencil, Plus, ShieldCheck } from 'lucide-react';
import {
  listCrmAssignees,
  listCrmDirectory,
  listCrmTasks,
  saveCrmInteraction,
  saveCrmTask,
} from '../../services/crm';
import { useSessionStore } from '../../store/session-store';
import type { CrmTask, CrmTaskStatus } from '../../types/domain';
import { AgAv } from './crm-primitives';
import { CrmModal } from './CrmModal';
import { CrmTaskModal } from './CrmTaskModal';
import { SkeletonBlock } from '../../components/common/SkeletonBlock';
import { calendarDaysLate, CRM_READ_ONLY_REASON, dueBadgeClassOf, formatShort } from './crm-view-utils';
import {
  ALL_ASSIGNEES,
  defaultTaskDateRange,
  describeTaskPeriod,
  isRangeInverted,
  isTaskAssignedTo,
  isTaskInDateRange,
  TASK_DATE_BASIS_LABELS,
  taskDateKey,
  taskDueDateKey,
  type TaskDateBasis,
  type TaskDateRange,
} from './crm-task-filters';

// §66 — une interaction « clôturable » : ni traitée, ni clôturée, ni annulée. Jeu partagé
// bilingue (crm-status.ts) : le prompt reste juste avant ET après la bascule de vocabulaire.
import { CLOSED_INTERACTION_STATUSES } from './crm-status';

// 3 colonnes = les 3 statuts actifs du cycle de vie (canceled/blocked restent signalés
// par le chip, jamais masqués en silence). cls pilote la couleur du dot + du liseré.
const KANBAN_COLUMNS: Array<{ key: CrmTaskStatus; label: string; cls: string }> = [
  { key: 'todo', label: 'À faire', cls: 'todo' },
  { key: 'in_progress', label: 'En cours', cls: 'doing' },
  { key: 'done', label: 'Terminées', cls: 'done' },
];

/** Nombre d'avatars rendus avant de replier le reste derrière un « +N ». */
const MAX_VISIBLE_AVATARS = 3;

export function CrmTaches({
  canWrite,
  onOpenObject,
  onOpenActor,
}: {
  canWrite: boolean;
  onOpenObject: (objectId: string) => void;
  onOpenActor: (actorId: string) => void;
}) {
  // 18a — la puce « Vérification de fiche » quitte le CRM pour /moderation : c'est une vraie
  // navigation, pas un panneau du module. Le `nav` du CRM est persisté (CrmPage) ; seuls les
  // filtres LOCAUX de ce kanban (personne, période) sont perdus au retour — arbitrage assumé,
  // le geste « je vais vérifier cette fiche » est un aller simple.
  const router = useRouter();
  const queryClient = useQueryClient();
  const currentUserId = useSessionStore((state) => state.userId);
  const tasksQuery = useQuery({ queryKey: crmQueryKeys.tasks, queryFn: listCrmTasks });
  // Annuaire (cache partagé, NON filtré) — fournit la datalist établissements du formulaire.
  const directoryQuery = useQuery({ queryKey: crmQueryKeys.directory(), queryFn: () => listCrmDirectory() });
  // Personnes assignables — alimente le filtre par personne (cache partagé avec les modals).
  const assigneesQuery = useQuery({ queryKey: crmQueryKeys.assignees, queryFn: listCrmAssignees });

  // 16w — défaut « mes tâches » : on filtre sur l'UUID de session, jamais sur un nom
  // affiché (deux personnes peuvent être homonymes, et un nom change). Sans identité de
  // session on retombe sur « toutes les personnes » plutôt que sur un tableau vide.
  const [assigneeFilter, setAssigneeFilter] = useState<string>(() => currentUserId ?? ALL_ASSIGNEES);
  // 16w — fenêtre glissante -15/+15 jours, calculée UNE FOIS au montage (l'initialiseur
  // paresseux ne se rejoue pas) : la recalculer à chaque rendu ferait glisser les bornes.
  const [dateRange, setDateRange] = useState<TaskDateRange>(() => defaultTaskDateRange());
  // Sur quelle date la période porte. Défaut 'due' = comportement historique préservé.
  // Existe parce qu'en production AUCUNE tâche « à faire »/« en cours » n'a d'échéance :
  // la période ne faisait donc bouger que « Terminées » (cf. crm-task-filters.ts).
  const [dateBasis, setDateBasis] = useState<TaskDateBasis>('due');
  // Les tâches sans date restent visibles par défaut : elles ne concernent pas le
  // filtre de date, et les masquer ferait disparaître du travail réel en silence.
  // L'échappement est COMPTÉ et affiché plus bas — une case à cocher qu'on ne remarque pas
  // ne suffit pas à expliquer pourquoi le filtre semble sans effet.
  const [includeUndated, setIncludeUndated] = useState(true);
  // Vue temporaire qui isole les retards hors période : elle ne modifie AUCUN filtre, donc
  // « Revenir à la période » la restaure telle quelle. Toucher à un filtre en sort.
  const [showLate, setShowLate] = useState(false);
  const basisSelectRef = useRef<HTMLSelectElement>(null);
  const personSelectRef = useRef<HTMLSelectElement>(null);
  // « Nouvelle tâche » se fait dans le modal partagé (rectif PO point 3) — résolution
  // datalist conservée, erreurs visibles dans le modal.
  const compact = useMediaQuery('(max-width: 640px)');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const filtersTrigger = useRef<HTMLButtonElement>(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  // Task 3 — édition (crayon de carte) : le même modal partagé, en mode `task`. On garde
  // l'ID plutôt que l'objet tâche : après invalidation, `editTask` (dérivé plus bas) reçoit
  // la tâche FRAÎCHE (pièces jointes à jour en Task 9) sans réinitialiser la saisie en cours
  // (les useState du modal ne rejouent pas leur initialiseur au changement de props).
  const [editTaskId, setEditTaskId] = useState<string | null>(null);
  // DnD (PO point 5) : colonne actuellement survolée par une carte (surbrillance de dépôt).
  const [dropCol, setDropCol] = useState<CrmTaskStatus | null>(null);
  // Statut de la carte en cours de glissement (sa colonne source) — sert à MATÉRIALISER les
  // zones de dépôt valides : toutes les colonnes ≠ source affichent un placeholder « Déposer ici ».
  const [draggingStatus, setDraggingStatus] = useState<CrmTaskStatus | null>(null);
  // Id de la carte saisie — pour l'estomper (opacity 0.4) pendant le glisser (PO).
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // §66 — prompt de clôture : quand un move met une tâche LIÉE à une interaction encore
  // ouverte en « Terminées », on PROPOSE (jamais automatiquement) de clôturer l'interaction.
  const [closePrompt, setClosePrompt] = useState<{ interactionId: string; subject: string } | null>(null);

  // Déplacement kanban — persiste le statut réel via save_crm_task (jamais optimiste muet).
  // Utilisé à la fois par les boutons Avancer/Reprendre (clavier) ET le drag & drop (souris).
  const moveMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: CrmTaskStatus }) => saveCrmTask({ id, status }),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.tasks });
      // §66 — clôture suggérée : le move est persisté quoi qu'il arrive ; si la tâche passe en
      // « done » ET qu'elle est liée à une interaction encore OUVERTE, on ouvre le prompt
      // (DnD drop ET bouton « Avancer » passent tous deux par cette mutation).
      if (variables.status !== 'done') return;
      const moved = tasks.find((task) => task.id === variables.id);
      if (
        moved?.relatedInteractionId &&
        !CLOSED_INTERACTION_STATUSES.has(moved.relatedInteractionStatus ?? '')
      ) {
        setClosePrompt({
          interactionId: moved.relatedInteractionId,
          subject: moved.relatedInteractionSubject ?? 'Interaction liée',
        });
      }
    },
  });

  // §66 — « Oui, clôturer » : marque l'interaction liée comme traitée (le serveur pose
  // resolved_at). Invalide le kanban + toutes les vues d'interaction. Erreur visible dans le prompt.
  const closeInteractionMutation = useMutation({
    mutationFn: (interactionId: string) => saveCrmInteraction({ id: interactionId, status: 'resolved' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.tasks });
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.actors });
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.objects });
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.timelines });
      setClosePrompt(null);
    },
  });

  // Dépôt d'une carte dans une colonne : si le statut cible diffère, on persiste (sinon no-op).
  function handleDropOnColumn(targetStatus: CrmTaskStatus, event: React.DragEvent) {
    event.preventDefault();
    setDropCol(null);
    setDraggingStatus(null);
    setDraggingId(null);
    const id = event.dataTransfer.getData('text/plain');
    if (!id) return;
    const task = tasks.find((candidate) => candidate.id === id);
    if (!task || task.status === targetStatus) return; // même colonne ⇒ rien à écrire
    moveMutation.mutate({ id, status: targetStatus });
  }

  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  // canceled/blocked hors colonnes : signalés par un chip, jamais masqués en silence.
  // Le chip suit la personne filtrée (pas la période) : il ne lui attribue pas les lignes d'autrui.
  const hiddenCount = tasks.filter(
    (task) => (task.status === 'canceled' || task.status === 'blocked') && isTaskAssignedTo(task, assigneeFilter),
  ).length;
  // L'id et non l'objet : après invalidation, le modal reçoit la tâche FRAÎCHE (documents
  // à jour en Task 9) sans réinitialiser la saisie en cours (les useState ne rejouent pas).
  const editTask = editTaskId ? tasks.find((task) => task.id === editTaskId) ?? null : null;

  // Options du filtre : les assignables ∪ les personnes réellement portées par une tâche
  // visible. L'union est nécessaire — une tâche assignée à quelqu'un qui a quitté la liste
  // des assignables resterait sinon inatteignable par le filtre. Clé = UUID.
  // 17c l'a rendue PORTEUSE et non plus seulement prudente : `list_crm_assignees` ne rend
  // désormais que les personnes capables d'agir dans le CRM, donc une tâche confiée avant la
  // restriction (ou à quelqu'un qui a perdu ses droits) DÉPEND de cette union pour rester
  // visible. Gardé par un test dédié.
  const assigneeOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const assignee of assigneesQuery.data ?? []) byId.set(assignee.userId, assignee.displayName);
    for (const task of tasks) {
      for (const assignee of task.assignees) {
        if (!byId.has(assignee.userId)) byId.set(assignee.userId, assignee.displayName);
      }
    }
    return [...byId.entries()]
      .map(([userId, displayName]) => ({ userId, displayName }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'fr'));
  }, [assigneesQuery.data, tasks]);

  const rangeInverted = isRangeInverted(dateRange);

  const periodTasks = useMemo(
    () =>
      tasks.filter((task) => {
        if (task.status === 'canceled' || task.status === 'blocked') return false;
        if (!isTaskAssignedTo(task, assigneeFilter)) return false;
        if (!isTaskInDateRange(task, dateRange, includeUndated, dateBasis)) return false;
        return true;
      }),
    [tasks, assigneeFilter, dateRange, includeUndated, dateBasis],
  );

  // Tâches OUVERTES de la même personne que la période laisse hors écran. Le retard suit la
  // même règle que le badge des cartes ; sans échéance, jamais de retard. Une échéance
  // illisible rend le total inconnu : on ne l'annonce ni nul ni complet.
  // Volontairement sans useMemo : « en retard » dépend du jour courant. Le même `now` sert au
  // total et aux badges des cartes, pour qu'un écran resté ouvert la nuit ne les désaccorde pas.
  const now = new Date();
  const openOutside = tasks.filter(
    (task) =>
      (task.status === 'todo' || task.status === 'in_progress') &&
      isTaskAssignedTo(task, assigneeFilter) &&
      !isTaskInDateRange(task, dateRange, includeUndated, dateBasis),
  );
  const outside = {
    late: openOutside.filter((task) => dueBadgeClassOf(task.dueAt, task.status, now) === 'late'),
    unknown: openOutside.some((task) => Boolean(task.dueAt) && taskDueDateKey(task.dueAt) === null),
  };

  // Un retard ouvert ne disparaît pas avec les dates : il s'ajoute à la période, à sa place.
  const shownIds = new Set([...periodTasks, ...outside.late].map((task) => task.id));
  const visibleTasks = showLate ? outside.late : tasks.filter((task) => shownIds.has(task.id));

  // Combien de tâches AFFICHÉES échappent à la période faute de date sur la base choisie.
  // Calculé sur `periodTasks` : les retards ajoutés ont leur propre bandeau. Il tombe
  // naturellement à 0 quand la case est décochée.
  const undatedShown = useMemo(
    () => (showLate ? 0 : periodTasks.filter((task) => taskDateKey(task, dateBasis) === null).length),
    [periodTasks, dateBasis, showLate],
  );

  // Objets distincts de l'annuaire → datalist du formulaire + résolution nom → id.
  const directoryObjects = useMemo(() => {
    const byId = new Map<string, { objectId: string; objectName: string }>();
    for (const entry of directoryQuery.data ?? []) {
      for (const object of entry.objects) {
        if (!byId.has(object.objectId)) byId.set(object.objectId, { objectId: object.objectId, objectName: object.objectName });
      }
    }
    return [...byId.values()].sort((a, b) => a.objectName.localeCompare(b.objectName));
  }, [directoryQuery.data]);

  if (tasksQuery.isPending) {
    return (
      <div role="status" aria-busy="true" aria-label="Chargement des tâches" className="crm-loading-skeleton crm-loading-skeleton--kanban">
        {['A faire', 'En cours', 'Fait'].map((column) => (
          <div key={column} className="crm-loading-skeleton__column" aria-hidden="true">
            <SkeletonBlock className="h-4 w-1/2 rounded-shellSm" />
            <SkeletonBlock className="h-16 w-full rounded-shellMd" />
            <SkeletonBlock className="h-16 w-full rounded-shellMd" />
          </div>
        ))}
      </div>
    );
  }
  if (tasksQuery.isError) {
    return <div className="inline-alert">Échec du chargement des tâches : {(tasksQuery.error as Error).message}</div>;
  }

  const remaining = visibleTasks.filter((task) => task.status !== 'done').length;

  // Total des tâches ouvertes que la personne a le droit de lire : le chiffre de l'onglet.
  const openTotal = tasks.filter((task) => task.status === 'todo' || task.status === 'in_progress').length;
  const filtersHide = !showLate && remaining < openTotal;
  const personName =
    assigneeFilter === ALL_ASSIGNEES
      ? 'toutes les personnes'
      : assigneeFilter === currentUserId
        ? 'moi'
        : assigneeOptions.find((option) => option.userId === assigneeFilter)?.displayName ?? 'une personne';

  /** Sur téléphone, un filtre replié ne peut pas recevoir le clavier : le bouton le reçoit. */
  function focusFilter(ref: React.RefObject<HTMLSelectElement | null>) {
    (compact && !filtersOpen ? filtersTrigger : ref).current?.focus();
  }

  function showAll() {
    setAssigneeFilter(ALL_ASSIGNEES);
    setDateRange({ from: '', to: '' });
    setIncludeUndated(true);
    setShowLate(false);
    // Le résumé et son bouton disparaissent : le focus clavier revient au premier filtre.
    focusFilter(personSelectRef);
  }

  const lateCount = outside.late.length;
  const plural = lateCount > 1 ? 's' : '';
  // En base Création, « période » seul se lirait comme une période de retard : on la nomme.
  const periodName = dateBasis === 'created' ? 'période de création' : 'période';
  const lateTitle = outside.unknown
    ? `Retards hors ${periodName} : total indisponible`
    : lateCount === 0
      ? `Aucun retard hors ${periodName} à afficher`
      : `${lateCount} retard${plural} hors ${periodName}`;
  // En vue retards avec une échéance illisible, `remaining` n'est pas un total (même à 0).
  const remainingLabel = !(showLate && outside.unknown)
    ? `${remaining} à traiter`
    : remaining > 0
      ? `${remaining} identifié${remaining > 1 ? 's' : ''} · total indisponible`
      : 'Total indisponible';

  function toggleLateView() {
    // Au retour sans retard connu, le bouton disparaît : le focus clavier ne doit pas se perdre.
    if (showLate && lateCount === 0) focusFilter(basisSelectRef);
    setShowLate(!showLate);
  }

  function renderTicket(task: CrmTask) {
    const dueCls = dueBadgeClassOf(task.dueAt, task.status, now);
    const lateDays = dueCls === 'late' && task.dueAt ? calendarDaysLate(task.dueAt, now) : 0;
    // 16w — la pile d'avatars est décorative : l'information accessible est la LISTE
    // COMPLÈTE des noms, portée par un texte lisible aux lecteurs d'écran (le « +N » ne dit
    // pas qui manque). Les avatars restent aria-hidden côté AgAv.
    const assigneeNames = task.assignees.map((assignee) => assignee.displayName);
    const assigneeLabel =
      assigneeNames.length === 0 ? 'Personne assignée' : `Assignée à ${assigneeNames.join(', ')}`;
    const shown = task.assignees.slice(0, MAX_VISIBLE_AVATARS);
    const overflow = task.assignees.length - shown.length;
    return (
      <div
        key={task.id}
        className={
          'ticket' +
          (task.status === 'done' ? ' is-done' : '') +
          (draggingId === task.id ? ' ticket--dragging' : '')
        }
        // DnD (PO point 5) : carte déplaçable seulement avec permission (le drop persiste).
        // Les boutons Avancer/Reprendre restent l'alternative clavier (le DnD est souris-only).
        draggable={canWrite || undefined}
        onDragStart={(event) => {
          if (!canWrite) return;
          event.dataTransfer.setData('text/plain', task.id);
          event.dataTransfer.effectAllowed = 'move';
          setDraggingStatus(task.status); // matérialise les zones de dépôt voisines
          setDraggingId(task.id); // estompe la carte saisie
        }}
        // Drag abandonné hors d'une colonne : on efface la surbrillance + les zones (pas d'état figé).
        onDragEnd={() => {
          setDropCol(null);
          setDraggingStatus(null);
          setDraggingId(null);
        }}
      >
        <div className="ticket__title">
          {/* Poignée : signale que la carte est déplaçable (DnD souris ; clavier = Avancer/Reprendre). */}
          {canWrite && <GripVertical className="ticket__grip" size={14} aria-hidden />}
          <span className="ticket__titletext">{task.title}</span>
          {task.description && <small>{task.description}</small>}
        </div>
        <div className="ticket__meta">
          <button type="button" className="presta" onClick={() => onOpenObject(task.objectId)}>
            {task.objectName}
          </button>
          {task.actorId && task.actorName && (
            <button type="button" className="ticket__actor" onClick={() => onOpenActor(task.actorId as string)}>
              {task.actorName}
            </button>
          )}
          {/* §66 — badge interaction liée : cliquable → fiche acteur (ou vue établissement si
              pas d'acteur). stopPropagation : ne déclenche ni le DnD ni la nav de la carte. */}
          {task.relatedInteractionId && (
            <button
              type="button"
              className="ticket__linked"
              title={`Interaction liée : ${task.relatedInteractionSubject ?? 'voir le fil'}`}
              onClick={(event) => {
                event.stopPropagation();
                if (task.actorId) onOpenActor(task.actorId);
                else onOpenObject(task.objectId);
              }}
            >
              <Link2 size={11} aria-hidden /> {task.relatedInteractionSubject ?? 'Interaction liée'}
            </button>
          )}
          {/* 18a — la SEULE marque qui distingue, dans le kanban, un envoi du portail acteur
              d'une tâche CRM ordinaire (`crm_task` n'a pas de colonne `kind`). Sans elle,
              l'agent ouvre le crayon, ne voit rien à faire, et la fiche du partenaire reste
              bloquée — une seule vérification ouverte à la fois par fiche.
              `stopPropagation` : ne déclenche ni le DnD ni la nav de la carte.
              Jamais gatée par `canWrite` : lire une vérification n'est pas l'écrire, et la
              page de modération porte déjà son propre contrôle de droits. */}
          {task.extra?.kind === 'fiche_verification' && (
            <button
              type="button"
              className="pill-mini"
              title="Envoi du portail acteur — ouvrir la vérification"
              aria-label={`Ouvrir la vérification de fiche « ${task.objectName} »`}
              onClick={(event) => {
                event.stopPropagation();
                router.push(`/moderation?object=${encodeURIComponent(task.objectId)}`);
              }}
            >
              <ShieldCheck size={11} aria-hidden /> Vérification de fiche
            </button>
          )}
          {/* Task 9 — badge trombone : même modal que le crayon (édition), même gating
              d'écriture. Le compteur reste le libellé (title) quel que soit `canWrite` — la
              raison de lecture seule est déjà annoncée globalement dans la barre d'outils. */}
          {task.documents.length > 0 && (
            <button
              type="button"
              className="pill-mini"
              title={`${task.documents.length} pièce(s) jointe(s)`}
              aria-label={`${task.documents.length} pièce(s) jointe(s) — modifier « ${task.title} »`}
              disabled={!canWrite}
              onClick={() => setEditTaskId(task.id)}
            >
              <Paperclip size={11} aria-hidden /> {task.documents.length}
            </button>
          )}
        </div>
        {/* 16w — le créateur est une information SÉPARÉE des assignés. Créateur inconnu =
            on le dit ; on ne devine jamais un nom depuis la liste des assignés. */}
        <div className="ticket__author">Créée par {task.createdByName ?? 'Créateur inconnu'}</div>
        <div className="ticket__foot">
          <span className={'due ' + dueCls} title={lateDays ? `Échéance le ${formatShort(task.dueAt)}` : undefined}>
            {lateDays ? (
              <>
                <Bell size={11} aria-hidden />
                <span>{`En retard de ${lateDays} jour${lateDays > 1 ? 's' : ''}`}</span>
                <span className="sr-only">{`(échéance le ${formatShort(task.dueAt)})`}</span>
              </>
            ) : task.dueAt ? formatShort(task.dueAt) : '—'}
          </span>
          <span className="ticket__who ticket__who--stack" title={assigneeLabel}>
            {shown.length === 0 ? (
              <AgAv name={null} />
            ) : (
              shown.map((assignee) => <AgAv key={assignee.userId} name={assignee.displayName} />)
            )}
            {overflow > 0 && (
              <span className="ticket__who-more" aria-hidden>
                +{overflow}
              </span>
            )}
            <span className="sr-only">{assigneeLabel}</span>
          </span>
          <span className="ticket__actions">
            {/* Task 3 — édition de la tâche (titre/description/échéance/assignés), AVANT les
                boutons de statut : ce n'est pas un déplacement de colonne. */}
            <button
              type="button"
              className="crm-btn sm"
              aria-label={`Modifier « ${task.title} »`}
              disabled={!canWrite}
              title={canWrite ? undefined : CRM_READ_ONLY_REASON}
              onClick={() => setEditTaskId(task.id)}
            >
              <Pencil size={12} aria-hidden />
            </button>
            {task.status === 'in_progress' && (
              <button
                type="button"
                className="crm-btn sm"
                aria-label={`Reprendre « ${task.title} »`}
                disabled={!canWrite || moveMutation.isPending}
                title={canWrite ? undefined : CRM_READ_ONLY_REASON}
                onClick={() => moveMutation.mutate({ id: task.id, status: 'todo' })}
              >
                Reprendre
              </button>
            )}
            {task.status === 'done' ? (
              <button
                type="button"
                className="crm-btn sm"
                aria-label={`Rouvrir « ${task.title} »`}
                disabled={!canWrite || moveMutation.isPending}
                title={canWrite ? undefined : CRM_READ_ONLY_REASON}
                onClick={() => moveMutation.mutate({ id: task.id, status: 'todo' })}
              >
                Rouvrir
              </button>
            ) : (
              <button
                type="button"
                className="crm-btn sm primary"
                aria-label={`Avancer « ${task.title} »`}
                disabled={!canWrite || moveMutation.isPending}
                title={canWrite ? undefined : CRM_READ_ONLY_REASON}
                onClick={() => moveMutation.mutate({ id: task.id, status: task.status === 'todo' ? 'in_progress' : 'done' })}
              >
                Avancer
              </button>
            )}
          </span>
        </div>
      </div>
    );
  }

  // Nombre de réglages qui s'écartent de l'état d'ouverture de l'écran.
  const defaultRange = defaultTaskDateRange();
  const changedFilters = [
    assigneeFilter !== (currentUserId ?? ALL_ASSIGNEES),
    dateBasis !== 'due',
    dateRange.from !== defaultRange.from || dateRange.to !== defaultRange.to,
    !includeUndated,
  ].filter(Boolean).length;
  const closeFilters = () => {
    setFiltersOpen(false);
    filtersTrigger.current?.focus();
  };

  const filterControls = (
    <>
      {/* Filtre par personne — valeur = UUID, jamais un nom affiché. */}
      <label className="crm-filter">
        <span className="crm-filter__label">Personne</span>
        <select
          ref={personSelectRef}
          className="crm-select"
          aria-label="Filtrer par personne"
          value={assigneeFilter}
          onChange={(event) => {
            setAssigneeFilter(event.target.value);
            setShowLate(false);
          }}
        >
          <option value={ALL_ASSIGNEES}>Toutes les personnes</option>
          {assigneeOptions.map((assignee) => (
            <option key={assignee.userId} value={assignee.userId}>
              {assignee.userId === currentUserId ? `${assignee.displayName} (moi)` : assignee.displayName}
            </option>
          ))}
        </select>
      </label>

      {/* Base de la période : elle gouverne le SENS de Du/Au, donc elle se lit avant eux.
          Nommée « La période porte sur » et non « Échéance » : le modal de création porte
          déjà un champ nommé « Échéance », et deux contrôles homonymes rendraient toute
          requête par libellé ambiguë. */}
      <label className="crm-filter">
        <span className="crm-filter__label">La période porte sur</span>
        <select
          ref={basisSelectRef}
          className="crm-select"
          aria-label="La période porte sur"
          value={dateBasis}
          onChange={(event) => {
            setDateBasis(event.target.value as TaskDateBasis);
            setShowLate(false);
          }}
        >
          <option value="due">{TASK_DATE_BASIS_LABELS.due.option}</option>
          <option value="created">{TASK_DATE_BASIS_LABELS.created.option}</option>
        </select>
      </label>

      {/* Fenêtre de dates, bornes INCLUSES. Les libellés suivent la base : figés, ils
          mentiraient dès la bascule sur Création. */}
      <label className="crm-filter">
        <span className="crm-filter__label">Du</span>
        <input
          type="date"
          className="crm-input-date"
          aria-label={TASK_DATE_BASIS_LABELS[dateBasis].from}
          value={dateRange.from}
          onChange={(event) => {
            setDateRange((range) => ({ ...range, from: event.target.value }));
            setShowLate(false);
          }}
        />
      </label>
      <label className="crm-filter">
        <span className="crm-filter__label">Au</span>
        <input
          type="date"
          className="crm-input-date"
          aria-label={TASK_DATE_BASIS_LABELS[dateBasis].to}
          value={dateRange.to}
          onChange={(event) => {
            setDateRange((range) => ({ ...range, to: event.target.value }));
            setShowLate(false);
          }}
        />
      </label>
      <label className="crm-filter crm-filter--check">
        <input
          type="checkbox"
          checked={includeUndated}
          onChange={(event) => {
            setIncludeUndated(event.target.checked);
            setShowLate(false);
          }}
        />
        {TASK_DATE_BASIS_LABELS[dateBasis].undated}
      </label>
      <button
        type="button"
        className="crm-btn sm"
        onClick={() => {
          setDateRange(defaultTaskDateRange());
          setIncludeUndated(true);
          setDateBasis('due');
          setShowLate(false);
        }}
      >
        Réinitialiser
      </button>
    </>
  );

  return (
    <div className="crm-body">
      <div className="crm-toolbar crm-toolbar--tasks">
        {compact ? (
          <button type="button" ref={filtersTrigger} className="crm-btn"
            aria-controls={filtersId} aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}>
            Filtres{changedFilters > 0 && ` (${changedFilters})`}
          </button>
        ) : filterControls}

        <div className="crm-toolbar__right">
          {!canWrite && <span>{CRM_READ_ONLY_REASON}</span>}
          {hiddenCount > 0 && <span className="pill-mini">{hiddenCount} annulée(s)/bloquée(s)</span>}
          {/* Échappement RENDU VISIBLE : sans lui, une période sans effet apparent sur une
              colonne se lit comme un filtre cassé, alors que ces tâches n'ont simplement
              aucune date sur la base choisie. C'est le cas de TOUTES les tâches « à faire »
              en production au 2026-08-28. */}
          {undatedShown > 0 && (
            <span className="pill-mini" title="Ces tâches n’ont pas de date sur la base choisie : elles traversent la période. Décochez « Inclure sans… » pour les masquer.">
              {undatedShown} sans date, hors période
            </span>
          )}
          <span>{remainingLabel}</span>
          <button
            type="button"
            className="crm-btn primary"
            disabled={!canWrite}
            title={canWrite ? undefined : CRM_READ_ONLY_REASON}
            onClick={() => setTaskModalOpen(true)}
          >
            <Plus size={12} aria-hidden /> Nouvelle tâche
          </button>
        </div>
      </div>

      {compact && (
        <div id={filtersId} hidden={!filtersOpen} className="crm-tasks-filters"
          onKeyDown={(event) => {
            if (event.key === 'Escape') closeFilters();
          }}>
          {filterControls}
          <button type="button" className="crm-btn" onClick={closeFilters}>Voir les résultats</button>
        </div>
      )}

      {/* Plage inversée : on le DIT et on n'applique pas la plage (le tableau ne se vide pas
          pendant que l'utilisateur saisit sa seconde borne). */}
      {rangeInverted && (
        <div className="inline-alert" role="alert">
          La date de début est postérieure à la date de fin : la plage n’est pas appliquée.
        </div>
      )}

      {filtersHide && (
        <section className="crm-filter-summary" aria-label="Filtres actifs">
          <div className="crm-late-signal__text" role="status">
            <strong>
              {remaining} tâche{remaining > 1 ? 's' : ''} à traiter affichée{remaining > 1 ? 's' : ''} sur {openTotal}
            </strong>
            <span>
              Filtres : {personName} · {describeTaskPeriod(dateRange, dateBasis)}
              {!includeUndated && ` · sans ${dateBasis === 'created' ? 'date de création' : 'échéance'} masquées`}
            </span>
          </div>
          <button type="button" className="crm-btn" onClick={showAll}>
            Tout afficher
          </button>
        </section>
      )}

      {(showLate || lateCount > 0 || outside.unknown) && (
        <section className="crm-late-signal" aria-label="Retards hors période">
          <div className="crm-late-signal__text" role="status">
            <strong>{lateTitle}</strong>
            {outside.unknown && (
              <span>
                Au moins une échéance est illisible.
                {lateCount > 0 && ` ${lateCount} retard${plural} identifié${plural}.`}
              </span>
            )}
            <span>
              {showLate ? 'Vue temporaire des retards, filtres conservés. ' : lateCount > 1 ? 'Affichés avec la période. ' : lateCount === 1 ? 'Affiché avec la période. ' : ''}
              {describeTaskPeriod(dateRange, dateBasis)}.
              {dateBasis === 'created' && ' Le retard se calcule sur l’échéance dépassée à ce jour, pas sur la création.'}
            </span>
          </div>
          {(showLate || lateCount > 0) && (
            <button type="button" className="crm-btn" onClick={toggleLateView}>
              {showLate
                ? `Revenir à la ${periodName}`
                : outside.unknown
                  ? `Voir seulement les retards identifiés (${lateCount})`
                  : lateCount > 1
                    ? `Voir seulement les ${lateCount} retards hors ${periodName}`
                    : `Voir seulement le retard hors ${periodName}`}
            </button>
          )}
        </section>
      )}

      {moveMutation.isError && (
        <div className="inline-alert">Échec de la mise à jour : {(moveMutation.error as Error).message}</div>
      )}

      <div className="board">
        {KANBAN_COLUMNS.map((column) => {
          const list = visibleTasks.filter((task) => task.status === column.key);
          // Zone de dépôt valide = une carte est saisie ET cette colonne n'est pas sa source.
          const isTarget = draggingStatus !== null && draggingStatus !== column.key;
          return (
            <section
              key={column.key}
              className={
                'bcol bcol--' + column.cls +
                (dropCol === column.key ? ' bcol--drop' : '') +
                (isTarget ? ' bcol--target' : '')
              }
              aria-label={column.label}
              onDragOver={(event) => {
                if (!canWrite) return;
                event.preventDefault(); // autorise le drop
                event.dataTransfer.dropEffect = 'move';
                if (dropCol !== column.key) setDropCol(column.key);
              }}
              onDragLeave={(event) => {
                // Ne retirer la surbrillance que si on quitte réellement la colonne (pas un enfant).
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropCol(null);
              }}
              onDrop={(event) => handleDropOnColumn(column.key, event)}
            >
              <div className="bcol__head">
                <span className="dot" aria-hidden></span>
                {column.label}
                <span className="n">{list.length}</span>
              </div>
              <div className="bcol__list">
                {/* Pendant un glissement, les colonnes cibles matérialisent une zone « Déposer ici ». */}
                {isTarget && <div className="bcol__dropzone" aria-hidden>Déposer ici</div>}
                {list.map(renderTicket)}
                {list.length === 0 && !isTarget && (
                  <div className="bcol__empty">
                    {tasks.some((task) => task.status === column.key) ? 'Aucune avec ces filtres' : 'Aucune tâche.'}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <div className="crm-foot-hint">
        Chaque tâche est rattachée à un établissement, et optionnellement à un acteur (créée depuis sa fiche).
      </div>

      {taskModalOpen && canWrite && (
        <CrmTaskModal
          picker="datalist"
          objectOptions={directoryObjects}
          onClose={() => setTaskModalOpen(false)}
          onSaved={() => void queryClient.invalidateQueries({ queryKey: crmQueryKeys.tasks })}
        />
      )}

      {/* Task 3 — même modal partagé, en mode édition (`task`). `objectOptions=[]` : le champ
          établissement est verrouillé, pas de picker à alimenter. */}
      {editTask && canWrite && (
        <CrmTaskModal
          task={editTask}
          picker="datalist"
          objectOptions={[]}
          onClose={() => setEditTaskId(null)}
          onSaved={() => void queryClient.invalidateQueries({ queryKey: crmQueryKeys.tasks })}
        />
      )}

      {/* §66 — prompt de clôture de l'interaction liée (proposé, jamais automatique). Le move
          de la tâche est déjà persisté ; ici on ne décide QUE de la clôture de l'interaction. */}
      {closePrompt && (
        <CrmModal
          title="Clôturer l’interaction liée ?"
          onClose={() => setClosePrompt(null)}
          footer={
            <>
              <button type="button" className="crm-btn" onClick={() => setClosePrompt(null)}>
                Non
              </button>
              <button
                type="button"
                className="crm-btn primary"
                disabled={closeInteractionMutation.isPending}
                onClick={() => closeInteractionMutation.mutate(closePrompt.interactionId)}
              >
                Oui, clôturer
              </button>
            </>
          }
        >
          <p className="crm-prompt-text">
            La tâche est liée à l’interaction «&nbsp;{closePrompt.subject}&nbsp;». La marquer aussi comme traitée ?
          </p>
          {closeInteractionMutation.isError && (
            <div className="inline-alert" role="alert">
              Échec de la clôture : {(closeInteractionMutation.error as Error).message}
            </div>
          )}
        </CrmModal>
      )}
    </div>
  );
}
