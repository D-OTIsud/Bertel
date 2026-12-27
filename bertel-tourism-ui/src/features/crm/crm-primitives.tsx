"use client";

// Primitives partagées du module CRM acteur-centré (§61, design v2).
// Présentation pure : aucun accès service ici — les vues passent les données.
// Pav = avatar (acteur ou objet) teinté ; TypeTag = pastille type d'objet ;
// CtxTag = tag de contexte objet d'une interaction (« Général » si null) ;
// Timeline/TlCard = flux d'interactions groupé par mois (forme tl du design).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CornerDownRight, ListChecks, Mail, MapPin, Pencil, Phone, StickyNote, Trash2 } from 'lucide-react';
import type { CrmInteractionReply } from '../../types/domain';
import { resolveTypeLabel } from '../../utils/labels';
import {
  CRM_SENTIMENT_OPTIONS,
  formatShort,
  initialsOf,
  interactionAuthorOf,
  interactionTypeLabelOf,
  monthLabelOf,
  moodToneOf,
  pavTintOf,
  readableAuthor,
  tlIcoClassOf,
} from './crm-view-utils';
import {
  interactionStatusLabel,
  interactionStatusTone,
  isKnownInteractionStatus,
  isOpenInteractionStatus,
} from './crm-status';
import type { AnyCrmInteractionStatus } from './crm-status';
import { CrmStatusModal } from './CrmStatusModal';
import { TlMoreActions } from './TlMoreActions';
import { strictErrorMessage } from '../../lib/strict-error-message';
import { PortalMessageDocuments } from '../portal/PortalMessageDocuments';

/**
 * Callbacks d'écriture du fil (§65/§66) — fournis par les consommateurs qui ont la query +
 * la permission. `onReply` consigne une réponse sous la racine puis invalide la query ;
 * `onChangeStatus` change le statut de la demande racine. Absents ⇒ carte en lecture seule
 * (pas de contrôle rendu). `canWrite=false` ⇒ contrôles RENDUS mais désactivés avec raison
 * (no-write-trap) — on ne masque PAS l'affordance, on l'explique.
 */
export interface CrmThreadActions {
  canWrite?: boolean;
  readOnlyReason?: string;
  onReply?: (rootId: string, body: string, sentimentCode?: string) => Promise<void> | void;
  /**
   * Change le statut de la demande racine. Contrat à SIX états (cycle de vie §6.1) ;
   * tant que la base parle l'ancien vocabulaire, les appelants passent les statuts legacy
   * (traité ou planifié).
   */
  onChangeStatus?: (rootId: string, status: AnyCrmInteractionStatus) => Promise<void> | void;
  /**
   * Date du dernier passage en « attente prestataire », chargée à l'ouverture du sélecteur.
   * Rend la DATE et non les événements, pour que ce module ne dépende ni de services/crm ni
   * d'un QueryClient — il doit rester rendable nu. Absent ⇒ l'encart d'attente le dit au
   * lieu d'inventer un compte de jours.
   */
  loadAwaitingSince?: (rootId: string) => Promise<string | null>;
  /**
   * Édition d'un commentaire (§66, PO « l'auteur peut modifier… comme le super admin ») —
   * `id` est l'interaction RACINE *ou* une réponse ; `body`/`sentimentCode` sont l'écriture
   * PARTIELLE (UPDATE arm de save_crm_interaction). `sentimentCode` null = on n'écrit pas le
   * sentiment (le composant passe la valeur courante ou null s'il n'y en a pas). Absent ⇒
   * pas de contrôle « Modifier » rendu (lecture seule du fil).
   */
  onEditInteraction?: (id: string, body: string, sentimentCode: string | null) => Promise<void> | void;
  /**
   * Suppression d'un commentaire (§66, PO « …ou l'effacer ») — `id` racine *ou* réponse.
   * ATTENTION : supprimer une RACINE cascade ses réponses (FK ON DELETE CASCADE) — la
   * confirmation l'avertit. Absent ⇒ pas de contrôle « Supprimer » rendu.
   */
  onDeleteInteraction?: (id: string) => Promise<void> | void;
  /**
   * Crée une tâche RATTACHÉE à cette demande. L'hôte reçoit la carte entière et monte
   * lui-même le modal — cette primitive reste sans accès service (cf. en-tête du fichier).
   *
   * La tâche héritera de l'établissement de l'interaction : `api.save_crm_task` REFUSE
   * (22023) un `related_interaction_id` dont l'objet diffère de celui de la tâche. Une
   * carte sans `objectId` (interaction « Générale ») ne peut donc pas en porter — l'hôte
   * DÉSACTIVE alors le bouton avec une raison, il ne le masque pas (doctrine no-write-trap
   * du module : on explique l'affordance, on ne la fait pas disparaître).
   */
  onCreateTask?: (item: CrmTimelineCardItem) => void;
  /** Raison affichée quand « Créer une tâche » est désactivé pour une raison PROPRE à la carte. */
  createTaskDisabledReason?: string;
}

/**
 * Avatar carré arrondi teinté (acteur via actor_id, objet via object_type).
 * Portrait acteur (PO point 4) : quand `photoUrl` est fourni, on rend la photo (object-fit
 * cover, même rayon/taille que la tuile d'initiales) ; sinon on garde les initiales teintées.
 * Repli (revue) : une photo cassée/404 (le GC des orphelins storage est différé ⇒ ça arrivera)
 * retombe sur les initiales via `onError` — jamais de tuile vide. L'état d'erreur est remis à
 * zéro quand `photoUrl` change pour qu'un acteur cassé ne « colle » pas au suivant.
 */
export function Pav({ name, tintKey, lg, photoUrl }: { name: string; tintKey: string; lg?: boolean; photoUrl?: string | null }) {
  const tint = pavTintOf(tintKey);
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => setImgFailed(false), [photoUrl]);
  if (photoUrl && !imgFailed) {
    return (
      <span className={'pav pav--photo' + (lg ? ' lg' : '')} aria-hidden>
        {/* alt vide : décoratif (le nom est rendu à côté) ; cover = jamais déformé. */}
        <img src={photoUrl} alt="" onError={() => setImgFailed(true)} />
      </span>
    );
  }
  return (
    <span className={'pav' + (lg ? ' lg' : '')} style={{ background: tint.bg, color: tint.fg }} aria-hidden>
      {initialsOf(name)}
    </span>
  );
}

/** Pastille type d'objet (libellé FR « Hôtel », « Restaurant »…), teintée par type. */
export function TypeTag({ objectType }: { objectType: string }) {
  if (!objectType) return null;
  const tint = pavTintOf(objectType);
  return (
    <span className="type-tag" style={{ background: tint.bg, color: tint.fg }} title={objectType}>
      {resolveTypeLabel(objectType)}
    </span>
  );
}

/** Tag de contexte objet d'une interaction — « Général » quand object_id est null. */
export function CtxTag({
  objectId,
  objectName,
  objectType,
  onOpen,
}: {
  objectId: string | null;
  objectName: string | null;
  objectType?: string | null;
  onOpen?: (objectId: string) => void;
}) {
  if (!objectId || !objectName) {
    return <span className="ctx-tag none">Général</span>;
  }
  const tint = pavTintOf(objectType || objectName);
  const clickable = Boolean(onOpen);
  return (
    <button
      type="button"
      className="ctx-tag"
      style={{ background: tint.bg, color: tint.fg }}
      title={clickable ? 'Ouvrir la vue établissement' : undefined}
      disabled={!clickable}
      onClick={(event) => {
        event.stopPropagation();
        onOpen?.(objectId);
      }}
    >
      <i style={{ background: tint.fg }} aria-hidden></i>
      {objectName}
    </button>
  );
}

/**
 * Pastille humeur — ton 6 couleurs dérivé du code sentiment (peps PO point 1), libellé =
 * sentimentName réel. Pas de pastille quand l'interaction n'a NI code NI libellé sentiment
 * (ne pas afficher un « neutre » fantôme sur les notes sans sentiment).
 */
export function Mood({ sentimentCode, sentimentName }: { sentimentCode: string | null; sentimentName: string | null }) {
  if (!sentimentCode && !sentimentName) return null;
  const tone = moodToneOf(sentimentCode);
  return <span className={'mood mood--' + tone}>{sentimentName ?? tone}</span>;
}

/** Avatar agent (owner) — initiales teintées par nom. */
export function AgAv({ name, md }: { name: string | null; md?: boolean }) {
  if (!name) {
    return (
      <span className={'agav' + (md ? ' md' : '')} style={{ background: 'var(--ink-4)' }} aria-hidden>
        —
      </span>
    );
  }
  const tint = pavTintOf(name);
  return (
    <span className={'agav' + (md ? ' md' : '')} style={{ background: tint.fg }} title={name} aria-hidden>
      {initialsOf(name)}
    </span>
  );
}

/** Les 4 accents KPI cyclés (peps PO point 1) — barre + valeur colorées, surface calme. */
export type KpiAccent = 'teal' | 'orange' | 'blue' | 'plum';

/**
 * Carte indicateur (bandeau KPI / stats fiche). `accent` colore la barre de gauche et la
 * valeur ; non fourni = teal (compat).
 */
export function Kpi({
  label,
  value,
  hint,
  accent = 'teal',
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  accent?: KpiAccent;
}) {
  return (
    <div className={'crm-kpi crm-kpi--' + accent}>
      <span className="crm-kpi__label">{label}</span>
      <span className="crm-kpi__value">{value}</span>
      {hint ? <span className="crm-kpi__hint">{hint}</span> : null}
    </div>
  );
}

/** Segmented control (filtre agent des tâches). */
export function Seg({ items, value, onChange }: { items: string[]; value: string; onChange: (item: string) => void }) {
  return (
    <div className="seg" role="group">
      {items.map((item) => (
        <button
          key={item}
          type="button"
          className={value === item ? 'is-on' : ''}
          aria-pressed={value === item}
          onClick={() => onChange(item)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

/** Forme normalisée d'une carte timeline — couvre timeline org, fiche acteur et vue objet. */
export interface CrmTimelineCardItem {
  id: string;
  interactionType: string;
  subject: string;
  body: string | null;
  occurredAt: string | null;
  topicName: string | null;
  sentimentCode: string | null;
  sentimentName: string | null;
  objectId: string | null;
  objectName: string | null;
  objectType?: string | null;
  ownerName: string | null;
  actorName?: string | null;
  /** Acteur de l'interaction (rectif PO v5 point 5) — clic carte → fiche acteur. */
  actorId?: string | null;
  /** Interlocuteur connu (§65/§66) — alimente interactionAuthorOf (fix « par Système »). */
  interlocutorEmail?: string | null;
  /** Source (import_*…) — alimente interactionAuthorOf. */
  source?: string | null;
  /** Statut de la demande, cycle de vie §6.1 : new, in_progress, awaiting_provider,
   *  resolved, closed, canceled. Les libellés viennent du registre crm-status.ts. */
  status?: string | null;
  /** Timestamp de résolution (§65/§66) — affiché sur la chip « Traitée ». */
  resolvedAt?: string | null;
  /** Fil de discussion (§65/§66) — réponses NICHÉES sous la carte ; [] = rien rendu. */
  replies?: CrmInteractionReply[];
}

const TL_ICONS = {
  call: Phone,
  mail: Mail,
  field: MapPin,
  sys: StickyNote,
} as const;

/**
 * Composer de réponse inline (§65/§66) — un textarea + sentiment optionnel + Envoyer / Annuler,
 * rendu sous la carte racine. stopPropagation sur tous les contrôles : cliquer dedans ne
 * navigue PAS vers l'acteur (la carte est cliquable). Double-submit gardé (busy) ; erreur
 * inline, saisie conservée ; fermeture/vidage au succès.
 */
function TlReplyComposer({
  rootId,
  onReply,
  onClose,
}: {
  rootId: string;
  onReply: (rootId: string, body: string, sentimentCode?: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [body, setBody] = useState('');
  const [sentimentCode, setSentimentCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSend = body.trim().length > 0 && !busy;
  // A11y (§66) : le composer n'est monté QUE lorsque « Répondre » l'ouvre (rendu conditionnel
  // dans TlCard) ⇒ ce focus-au-montage ne vole jamais le focus aux cartes inactives ; il met
  // simplement le curseur dans le champ de réponse dès l'ouverture.
  const areaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  async function send() {
    if (!canSend) return;
    setBusy(true);
    setError(null);
    try {
      await onReply(rootId, body.trim(), sentimentCode || undefined);
      setBody('');
      setSentimentCode('');
      onClose();
    } catch (caught) {
      setError(strictErrorMessage(caught, "Échec de l'envoi de la réponse."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tl-reply-composer" onClick={(event) => event.stopPropagation()}>
      <textarea
        ref={areaRef}
        className="tl-reply-composer__area"
        rows={3}
        placeholder="Votre réponse…"
        aria-label="Réponse"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onClick={(event) => event.stopPropagation()}
      />
      <div className="tl-reply-composer__row">
        <select
          className="crm-select"
          aria-label="Sentiment de la réponse"
          value={sentimentCode}
          onChange={(event) => setSentimentCode(event.target.value)}
          onClick={(event) => event.stopPropagation()}
        >
          <option value="">— Sentiment —</option>
          {CRM_SENTIMENT_OPTIONS.map((sentiment) => (
            <option key={sentiment.code} value={sentiment.code}>
              {sentiment.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="crm-btn primary sm"
          disabled={!canSend}
          onClick={(event) => {
            event.stopPropagation();
            void send();
          }}
        >
          Envoyer
        </button>
        <button
          type="button"
          className="crm-btn sm"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
        >
          Annuler
        </button>
      </div>
      {error ? (
        <div className="inline-alert" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Éditeur inline d'un commentaire (§66) — textarea préremplie avec le corps courant + select
 * sentiment prérempli + Enregistrer / Annuler. Sert AUSSI BIEN une racine qu'une réponse (le
 * back save_crm_interaction écrit en partiel : seules les clés passées sont touchées). Appelle
 * `onSave(body, sentimentCode|null)` — sentimentCode null = ne pas écrire le sentiment (valeur
 * vide non choisie). `Enregistrer` désactivé tant que le corps est vide ou pendant l'envoi
 * (anti double-submit) ; erreur inline, saisie conservée ; fermeture au succès. stopPropagation
 * sur tous les contrôles (le commentaire peut être dans une carte cliquable).
 */
function TlCommentEditor({
  initialBody,
  initialSentimentCode,
  onSave,
  onClose,
}: {
  initialBody: string;
  initialSentimentCode: string | null;
  onSave: (body: string, sentimentCode: string | null) => Promise<void> | void;
  onClose: () => void;
}) {
  const [body, setBody] = useState(initialBody);
  const [sentimentCode, setSentimentCode] = useState(initialSentimentCode ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSave = body.trim().length > 0 && !busy;
  const areaRef = useRef<HTMLTextAreaElement>(null);
  // Focus au montage (l'éditeur n'est monté qu'à l'ouverture ⇒ ne vole jamais le focus inactif).
  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      // sentimentCode '' → null : « pas de sentiment » plutôt qu'une chaîne vide écrite.
      await onSave(body.trim(), sentimentCode || null);
      onClose();
    } catch (caught) {
      setError(strictErrorMessage(caught, "Échec de l'enregistrement."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tl-comment-editor" onClick={(event) => event.stopPropagation()}>
      <textarea
        ref={areaRef}
        className="tl-comment-editor__area"
        rows={3}
        aria-label="Modifier le commentaire"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onClick={(event) => event.stopPropagation()}
      />
      <div className="tl-comment-editor__row">
        <select
          className="crm-select"
          aria-label="Sentiment du commentaire"
          value={sentimentCode}
          onChange={(event) => setSentimentCode(event.target.value)}
          onClick={(event) => event.stopPropagation()}
        >
          <option value="">— Sentiment —</option>
          {CRM_SENTIMENT_OPTIONS.map((sentiment) => (
            <option key={sentiment.code} value={sentiment.code}>
              {sentiment.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="crm-btn primary sm"
          disabled={!canSave}
          onClick={(event) => {
            event.stopPropagation();
            void save();
          }}
        >
          Enregistrer
        </button>
        <button
          type="button"
          className="crm-btn sm"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
        >
          Annuler
        </button>
      </div>
      {error ? (
        <div className="inline-alert" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Confirmation de suppression inline (§66) — « Supprimer [cette demande et ses N réponse(s)] ? »
 * + Oui / Non. `replyCount > 0` (racine avec un fil) avertit de la CASCADE (FK ON DELETE CASCADE).
 * Oui appelle `onConfirm()` ; double-submit gardé ; erreur inline ; stopPropagation.
 */
function TlDeleteConfirm({
  replyCount,
  onConfirm,
  onCancel,
}: {
  replyCount: number;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Le menu qui l'a ouverte vient de se refermer : le focus va sur le choix sûr.
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  const prompt =
    replyCount > 0
      ? `Supprimer cette demande et ses ${replyCount} réponse${replyCount > 1 ? 's' : ''} ?`
      : 'Supprimer ce commentaire ?';

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (caught) {
      setError(strictErrorMessage(caught, 'Échec de la suppression.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tl-delete-confirm" onClick={(event) => event.stopPropagation()}>
      <span className="tl-delete-confirm__prompt">{prompt}</span>
      <button
        type="button"
        className="crm-btn danger sm"
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation();
          void confirm();
        }}
      >
        Oui
      </button>
      <button
        ref={cancelRef}
        type="button"
        className="crm-btn sm"
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation();
          onCancel();
        }}
      >
        Non
      </button>
      {error ? (
        <span className="inline-alert" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Boutons « Modifier » + « Supprimer » d'un commentaire (§66) — gatés `canWrite` (rendus
 * désactivés AVEC raison, no-write-trap), stopPropagation (peuvent vivre dans une carte
 * cliquable). Servent racine ET réponse ; l'ouverture de l'éditeur / de la confirmation est
 * pilotée par le parent (état isolé par id de commentaire).
 */
function TlEditDeleteButtons({
  canWrite,
  readOnlyReason,
  hasEdit,
  hasDelete,
  onEdit,
  onDelete,
}: {
  canWrite?: boolean;
  readOnlyReason?: string;
  hasEdit: boolean;
  hasDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const gateTitle = canWrite === false ? readOnlyReason : undefined;
  return (
    <>
      {hasEdit ? (
        <button
          type="button"
          className="crm-btn sm"
          disabled={canWrite === false}
          title={gateTitle}
          onClick={(event) => {
            event.stopPropagation();
            onEdit();
          }}
        >
          <Pencil size={11} aria-hidden /> Modifier
        </button>
      ) : null}
      {hasDelete ? (
        <button
          type="button"
          className="crm-btn sm crm-btn--danger-ghost"
          disabled={canWrite === false}
          title={gateTitle}
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
        >
          <Trash2 size={11} aria-hidden /> Supprimer
        </button>
      ) : null}
    </>
  );
}

/**
 * Boutons d'actions d'une RACINE (§65/§66 + §66 édition) — « Répondre » + « Statut : … »
 * (ouvre le sélecteur à six états) PUIS « Modifier » + « Supprimer ». Tous gatés,
 * stopPropagation, hors role=button.
 * L'ouverture de l'éditeur / de la confirmation de suppression est portée par le parent (TlCard)
 * pour l'isolation d'état par commentaire.
 */
function TlThreadActions({
  rootId,
  item,
  status,
  actions,
  onOpenComposer,
  onOpenEditor,
  onOpenDelete,
}: {
  rootId: string;
  /** La carte entière — `onCreateTask` la reçoit (objectId/objectName/actorId/subject). */
  item: CrmTimelineCardItem;
  /** Statut EFFECTIF de la demande racine (voir sa dérivation dans TlCard). */
  status: string | null;
  actions: CrmThreadActions;
  onOpenComposer: () => void;
  /** Ouvre l'éditeur inline de CE commentaire racine (état dans TlCard). Absent ⇒ pas de « Modifier ». */
  onOpenEditor?: () => void;
  /** Ouvre la confirmation de suppression de CE commentaire racine. Absent ⇒ pas de « Supprimer ». */
  onOpenDelete?: () => void;
}) {
  const [statusOpen, setStatusOpen] = useState(false);
  const [awaitingSince, setAwaitingSince] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const { canWrite, readOnlyReason, onReply, onChangeStatus, onCreateTask, createTaskDisabledReason, loadAwaitingSince } = actions;
  const gateTitle = canWrite === false ? readOnlyReason : undefined;
  // Une interaction SANS établissement ne peut pas porter de tâche : le serveur refuse le
  // lien (22023, cohérence d'objet). Le bouton reste RENDU mais désactivé avec sa raison —
  // le masquer laisserait l'utilisateur chercher une action qui n'apparaît jamais.
  const noContextReason = item.objectId ? undefined : 'Cette demande n’est rattachée à aucun établissement : une tâche ne peut pas y être liée.';
  const createTaskReason = gateTitle ?? noContextReason ?? createTaskDisabledReason;
  // « Traiter » tant que la demande est ouverte ou hors registre : jamais un statut deviné
  // (régression 0f036b6). Seul un statut FERMÉ connu change de verbe.
  const statusVerb = isKnownInteractionStatus(status) && !isOpenInteractionStatus(status) ? 'Changer le statut' : 'Traiter';

  // Le journal n'est lu QUE pour une demande réellement en attente, et seulement à
  // l'ouverture : c'est le seul état où la date sert à quelque chose. Un échec de lecture ne
  // doit PAS empêcher de changer le statut — l'encart dégrade, le sélecteur reste ouvrable.
  async function openStatus() {
    setResolveError(null);
    setAwaitingSince(null);
    setStatusOpen(true);
    if (status === 'awaiting_provider' && loadAwaitingSince) {
      try {
        setAwaitingSince(await loadAwaitingSince(rootId));
      } catch {
        setAwaitingSince(null);
      }
    }
  }

  return (
    <div className="tl-actions" onClick={(event) => event.stopPropagation()}>
      {onReply ? (
        <button
          type="button"
          className="crm-btn sm"
          disabled={canWrite === false}
          title={gateTitle}
          onClick={(event) => {
            event.stopPropagation();
            onOpenComposer();
          }}
        >
          <CornerDownRight size={11} aria-hidden /> Répondre
        </button>
      ) : null}
      {onChangeStatus ? (
        <button
          type="button"
          className="crm-btn sm"
          disabled={canWrite === false}
          title={gateTitle}
          aria-label={`${statusVerb} (statut : ${interactionStatusLabel(status) ?? 'non reconnu'})`}
          onClick={(event) => {
            event.stopPropagation();
            void openStatus();
          }}
        >
          <Check size={11} aria-hidden /> {statusVerb}
        </button>
      ) : null}
      {onCreateTask || onOpenEditor || onOpenDelete ? (
        <TlMoreActions label="Plus d’actions pour cette demande">
          {onCreateTask ? (
            <button
              type="button"
              className="crm-btn sm"
              disabled={Boolean(createTaskReason)}
              title={createTaskReason}
              onClick={(event) => {
                event.stopPropagation();
                onCreateTask(item);
              }}
            >
              <ListChecks size={11} aria-hidden /> Créer une tâche
            </button>
          ) : null}
          {/* Édition / suppression du commentaire racine (§66) — « comme le super admin ». */}
          <TlEditDeleteButtons
            canWrite={canWrite}
            readOnlyReason={readOnlyReason}
            hasEdit={Boolean(onOpenEditor)}
            hasDelete={Boolean(onOpenDelete)}
            onEdit={() => onOpenEditor?.()}
            onDelete={() => onOpenDelete?.()}
          />
          {/* La raison du grisé se lit aussi au toucher, pas seulement au survol. */}
          {onCreateTask && createTaskReason ? <p className="tl-more__reason">{createTaskReason}</p> : null}
        </TlMoreActions>
      ) : null}
      {statusOpen && onChangeStatus ? (
        <CrmStatusModal
          rootId={rootId}
          status={status}
          canWrite={canWrite}
          readOnlyReason={readOnlyReason}
          awaitingSince={awaitingSince}
          onChangeStatus={onChangeStatus}
          onClose={() => setStatusOpen(false)}
        />
      ) : null}
      {resolveError ? (
        <span className="inline-alert" role="alert">
          {resolveError}
        </span>
      ) : null}
    </div>
  );
}

function TlCard({
  item,
  showActor,
  showContext,
  onOpenObject,
  onOpenActor,
  actions,
}: {
  item: CrmTimelineCardItem;
  showActor?: boolean;
  showContext?: boolean;
  onOpenObject?: (objectId: string) => void;
  /** Rectif PO v5 point 5 : clic sur la carte → fiche acteur (timeline org + vue objet). */
  onOpenActor?: (actorId: string) => void;
  /** Écriture du fil (§65/§66) — réponse + bascule de statut, gatées. Absent ⇒ lecture seule. */
  actions?: CrmThreadActions;
}) {
  const icoClass = tlIcoClassOf(item.interactionType);
  const Icon = TL_ICONS[icoClass];
  // Titre = le SUJET (rectif PO v5 point 4) : le sujet normalisé (topicName) prime, puis le
  // subject brut (les lignes importées sans sujet retombent sur « Note interne »), puis le
  // libellé du type en dernier recours. Le type n'est PLUS le titre — il devient une petite
  // pastille secondaire.
  const title = item.topicName || item.subject || interactionTypeLabelOf(item.interactionType);
  // Peps PO point 1 : la COULEUR de la ligne vient du SENTIMENT (le type pilote le glyphe).
  // Liseré gauche de la carte + anneau de l'icône teintés par le ton — la timeline varie
  // ligne à ligne même quand chaque interaction est une « note ».
  const tone = moodToneOf(item.sentimentCode);
  // Carte cliquable → fiche acteur (rectif PO v5 point 5) quand un callback + un actorId sont
  // fournis. La fiche acteur ne passe PAS onOpenActor (on y est déjà) ⇒ pas d'auto-lien.
  const actorId = item.actorId;
  const clickable = Boolean(onOpenActor && actorId);
  const openActor = () => {
    if (onOpenActor && actorId) onOpenActor(actorId);
  };
  // Auteur affiché du pied (fix « par Système ») : agent ayant consigné, à défaut interlocuteur,
  // à défaut étiquette de source d'import, à défaut seulement « Système ».
  const author = interactionAuthorOf({
    ownerName: item.ownerName,
    interlocutorEmail: item.interlocutorEmail ?? null,
    source: item.source ?? null,
  });
  // Statut de la demande (§65/§66) — chip discrète, libellé et ton via le registre crm-status.ts.
  const status = item.status ?? null;
  const replies = item.replies ?? [];
  // Statut EFFECTIF pour le sélecteur : la vue objet ne porte pas toujours `status` mais
  // peut porter `resolvedAt`. Sans ce repli, le sélecteur s'ouvrirait sans état courant sur
  // ces cartes-là. On ne devine RIEN dans l'autre sens : un statut inconnu du registre reste
  // tel quel et n'est jamais assimilé à « traitée » (régression 0f036b6).
  const effectiveStatus = status ?? (item.resolvedAt ? 'resolved' : null);
  // Composer de réponse inline : ouvert par carte (state local). Les actions du fil ne sont
  // rendues que si un consommateur passe des callbacks (onReply/onChangeStatus).
  const [composerOpen, setComposerOpen] = useState(false);
  // `onCreateTask` compte comme une action de fil : sans lui ici, une carte dont ce serait
  // la SEULE action ne rendrait aucune barre d'actions — silencieusement.
  const hasThreadActions = Boolean(actions && (actions.onReply || actions.onChangeStatus || actions.onCreateTask));
  // Édition / suppression d'un commentaire (§66) — un SEUL éditeur et une SEULE confirmation
  // ouverts à la fois DANS cette carte, identifiés par l'id (racine OU réponse). L'isolation
  // inter-cartes est naturelle (état local à chaque TlCard) ; l'id distingue racine vs réponse.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const onEditInteraction = actions?.onEditInteraction;
  const onDeleteInteraction = actions?.onDeleteInteraction;
  const canEdit = Boolean(onEditInteraction);
  const canDelete = Boolean(onDeleteInteraction);
  const canWrite = actions?.canWrite;
  const readOnlyReason = actions?.readOnlyReason;
  // Quand l'éditeur de CE commentaire est ouvert, on masque son corps en lecture (remplacé par
  // l'éditeur, rendu hors region role=button pour l'invariant a11y). Idem pour une réponse.
  const editingRoot = editingId === item.id;
  const deletingRoot = deletingId === item.id;
  // Les contrôles édition/suppression vivent dans la zone d'actions (hors role=button) ⇒ on rend
  // cette zone dès qu'une de ces affordances OU une action de fil existe.
  const hasActionsRow = hasThreadActions || canEdit || canDelete;
  const saveEdit = (id: string) => (body: string, sentimentCode: string | null) => onEditInteraction!(id, body, sentimentCode);
  // A11y (§66, revue) : la carte est un conteneur NEUTRE. Seule la région de navigation
  // (.tl-card__nav) porte role="button" quand la carte est cliquable — et elle n'englobe QUE
  // le contenu affiché (titre/meta/corps/réponses/pied). Les contrôles interactifs du fil
  // (TlThreadActions, TlReplyComposer) sont rendus en FRÈRES de cette région, hors du
  // role=button : un <button>/<textarea> imbriqué dans un role="button" est invalide (sémantique
  // clavier/ARIA). On sépare donc « zone navigable » et « zone d'actions ».
  return (
    <div className="tl-item">
      <span className={'tl-item__ico ' + icoClass + ' tone--' + tone} aria-hidden>
        <Icon size={14} />
      </span>
      <div className={'tl-card tone--' + tone + (clickable ? ' is-clickable' : '')}>
        <div
          className="tl-card__nav"
          role={clickable ? 'button' : undefined}
          tabIndex={clickable ? 0 : undefined}
          title={clickable ? "Ouvrir la fiche de l'acteur" : undefined}
          onClick={clickable ? openActor : undefined}
          onKeyDown={
            clickable
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openActor();
                  }
                }
              : undefined
          }
        >
          <div className="tl-card__top">
            <strong>{title}</strong>
            {/* Type = pastille secondaire (plus le titre, rectif PO v5 point 4). */}
            {title.trim().toLowerCase() !== interactionTypeLabelOf(item.interactionType).toLowerCase() ? (
              <span className="pill-mini">{interactionTypeLabelOf(item.interactionType)}</span>
            ) : null}
            <Mood sentimentCode={item.sentimentCode} sentimentName={item.sentimentName} />
            {/* Statut de la demande — registre bilingue crm-status.ts : les 6 statuts du
                cycle de vie ET les 2 legacy rendent une chip ; un code inconnu ne rend rien
                (jamais un libellé inventé). Le title date la résolution sur un statut fermé. */}
            {status && !interactionStatusLabel(status) ? <span className="tl-status tl-status--open">Statut non reconnu</span> : null}
            {status && interactionStatusLabel(status) ? (
              <span
                className={'tl-status tl-status--' + interactionStatusTone(status)}
                title={
                  !isOpenInteractionStatus(status) && item.resolvedAt
                    ? `Traitée le ${formatShort(item.resolvedAt)}`
                    : undefined
                }
              >
                {interactionStatusLabel(status)}
              </span>
            ) : null}
            <span className="tl-card__when">{formatShort(item.occurredAt)}</span>
          </div>
          {/* Corps de la racine — masqué pendant l'édition (l'éditeur le remplace, rendu hors
              region role=button en frère de .tl-card__nav pour l'invariant a11y §66). */}
          {item.body && !editingRoot ? <p className="tl-card__sum">{item.body}</p> : null}

          <div className="tl-card__foot">
            {/* WHO : acteur de l'interaction (affichage). */}
            {showActor && item.actorName ? <span className="tl-card__actor">{item.actorName}</span> : null}
            {/* RÉFÉRENT : auteur réel (fix « par Système ») — agent, interlocuteur ou source d'import. */}
            <span className="tl-card__owner" title={readableAuthor(author) !== author ? author : undefined}>
              par {readableAuthor(author)}
            </span>
            {showContext !== false && (
              <span style={{ marginLeft: 'auto' }}>
                <CtxTag
                  objectId={item.objectId}
                  objectName={item.objectName}
                  objectType={item.objectType}
                  onOpen={onOpenObject}
                />
              </span>
            )}
          </div>
        </div>

        {/* Éditeur inline de la RACINE (§66) — FRÈRE de .tl-card__nav, hors role=button (a11y).
            Prérempli avec le corps + le sentiment courants ; remplace visuellement le corps. */}
        {item.source === 'portal' ? <PortalMessageDocuments interactionId={item.id} /> : null}
        {editingRoot && onEditInteraction ? (
          <TlCommentEditor
            initialBody={item.body ?? ''}
            initialSentimentCode={item.sentimentCode}
            onSave={saveEdit(item.id)}
            onClose={() => setEditingId(null)}
          />
        ) : null}

        {/* Fil de discussion (§65/§66) : réponses NICHÉES sous le corps. Rendu hors de la région
            navigable (§66) car chaque réponse porte désormais ses propres contrôles Modifier /
            Supprimer (interactifs) — interdits sous un role=button. L'affichage reste le même. */}
        {replies.length > 0 ? (
          <div className="tl-replies" onClick={(event) => event.stopPropagation()}>
            {replies.map((reply) => {
              const replyAuthor = interactionAuthorOf({
                ownerName: reply.ownerName,
                interlocutorEmail: reply.interlocutorEmail,
                source: reply.source,
              });
              const editingReply = editingId === reply.id;
              const deletingReply = deletingId === reply.id;
              return (
                <div key={reply.id} className="tl-reply">
                  <div className="tl-reply__head">
                    <span className="tl-reply__author" title={readableAuthor(replyAuthor) !== replyAuthor ? replyAuthor : undefined}>
                      {readableAuthor(replyAuthor)}
                    </span>
                    <span className="tl-reply__when">· {formatShort(reply.occurredAt)}</span>
                    <Mood sentimentCode={reply.sentimentCode} sentimentName={reply.sentimentName} />
                  </div>
                  {/* Corps de la réponse — masqué pendant son édition. */}
                  {reply.body && !editingReply ? <p className="tl-reply__body">{reply.body}</p> : null}
                  {editingReply && onEditInteraction ? (
                    <TlCommentEditor
                      initialBody={reply.body ?? ''}
                      initialSentimentCode={reply.sentimentCode}
                      onSave={saveEdit(reply.id)}
                      onClose={() => setEditingId(null)}
                    />
                  ) : null}
                  {deletingReply && onDeleteInteraction ? (
                    // Une réponse n'a pas de fil ⇒ pas d'avertissement de cascade (replyCount 0).
                    <TlDeleteConfirm
                      replyCount={0}
                      onConfirm={async () => {
                        await onDeleteInteraction(reply.id);
                        setDeletingId(null);
                      }}
                      onCancel={() => setDeletingId(null)}
                    />
                  ) : null}
                  {/* Édition / suppression de la réponse (§66) — compact, gaté, stopPropagation. */}
                  {(canEdit || canDelete) && !editingReply && !deletingReply ? (
                    <div className="tl-reply__actions">
                      <TlMoreActions label={`Plus d’actions pour la réponse de ${readableAuthor(replyAuthor)} du ${formatShort(reply.occurredAt)}`}>
                        <TlEditDeleteButtons
                          canWrite={canWrite}
                          readOnlyReason={readOnlyReason}
                          hasEdit={canEdit}
                          hasDelete={canDelete}
                          onEdit={() => {
                            setDeletingId(null);
                            setEditingId(reply.id);
                          }}
                          onDelete={() => {
                            setEditingId(null);
                            setDeletingId(reply.id);
                          }}
                        />
                      </TlMoreActions>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {/* Contrôles interactifs du fil — FRÈRES de .tl-card__nav, HORS du role=button (§66) :
            boutons Répondre / Statut + Modifier / Supprimer + composer inline.
            Plus de stopPropagation requis pour éviter la nav (ils sont hors de la zone cliquable). */}
        {hasActionsRow && actions ? (
          <TlThreadActions
            rootId={item.id}
            item={item}
            status={effectiveStatus}
            actions={actions}
            onOpenComposer={() => setComposerOpen(true)}
            onOpenEditor={
              canEdit
                ? () => {
                    setDeletingId(null);
                    setEditingId(item.id);
                  }
                : undefined
            }
            onOpenDelete={
              canDelete
                ? () => {
                    setEditingId(null);
                    setDeletingId(item.id);
                  }
                : undefined
            }
          />
        ) : null}
        {/* Confirmation de suppression de la RACINE (§66) — avertit de la cascade des réponses. */}
        {deletingRoot && onDeleteInteraction ? (
          <TlDeleteConfirm
            replyCount={replies.length}
            onConfirm={async () => {
              await onDeleteInteraction(item.id);
              setDeletingId(null);
            }}
            onCancel={() => setDeletingId(null)}
          />
        ) : null}
        {composerOpen && actions?.onReply ? (
          <TlReplyComposer rootId={item.id} onReply={actions.onReply} onClose={() => setComposerOpen(false)} />
        ) : null}
      </div>
    </div>
  );
}

/** Timeline groupée par mois (tl-month) — les items arrivent triés du plus récent au plus ancien. */
export function CrmTimeline({
  items,
  showActor,
  showContext,
  onOpenObject,
  onOpenActor,
  emptyLabel,
  canWrite,
  readOnlyReason,
  onReply,
  onChangeStatus,
  onEditInteraction,
  onDeleteInteraction,
  onCreateTask,
  createTaskDisabledReason,
}: {
  items: CrmTimelineCardItem[];
  showActor?: boolean;
  showContext?: boolean;
  onOpenObject?: (objectId: string) => void;
  /** Rectif PO v5 point 5 : carte cliquable → fiche acteur (non passé sur la fiche acteur). */
  onOpenActor?: (actorId: string) => void;
  emptyLabel?: string;
} & CrmThreadActions) {
  // Les callbacks d'écriture du fil (§65/§66 + §66 édition) sont passés à chaque carte racine.
  // Absents ⇒ chaque carte reste en lecture seule (aucun contrôle Répondre / Marquer traitée /
  // Modifier / Supprimer rendu). Édition/suppression couvrent racine ET réponses (même callback).
  // `onCreateTask` figure dans la GARDE autant que dans le littéral : ne l'ajouter qu'au
  // littéral marcherait par accident aujourd'hui (les trois hôtes passent aussi `onReply`)
  // et casserait au premier hôte qui ne passerait que cette action-là.
  const threadActions: CrmThreadActions | undefined =
    onReply || onChangeStatus || onEditInteraction || onDeleteInteraction || onCreateTask
      ? { canWrite, readOnlyReason, onReply, onChangeStatus, onEditInteraction, onDeleteInteraction, onCreateTask, createTaskDisabledReason }
      : undefined;
  let lastMonth: string | null = null;
  return (
    <div className="tl">
      {items.map((item) => {
        const month = monthLabelOf(item.occurredAt);
        const head = month !== lastMonth ? <div className="tl-month">{month}</div> : null;
        lastMonth = month;
        return (
          <div key={item.id}>
            {head}
            <TlCard
              item={item}
              showActor={showActor}
              showContext={showContext}
              onOpenObject={onOpenObject}
              onOpenActor={onOpenActor}
              actions={threadActions}
            />
          </div>
        );
      })}
      {items.length === 0 && <p className="tl-empty">{emptyLabel ?? 'Aucune interaction dans ce contexte.'}</p>}
    </div>
  );
}
