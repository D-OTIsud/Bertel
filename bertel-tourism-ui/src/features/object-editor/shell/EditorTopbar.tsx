import { useId } from 'react';
import { ChevronLeft, Check, AlertTriangle, Loader2 } from 'lucide-react';
import type { EditorMode } from './EditorTopbar.types';
import { buildEditTopSaveLabel, hasKnownObjectUpdate } from './format-last-object-update';
import { ActionsMenu } from '../../../components/common/ActionsMenu';
import { EditorPresenceRoster } from '../widgets/EditorPresenceRoster';
import { publicationStatusLabel } from '../widgets/StatusChip';
import type { RosterEntry } from '../presence/editor-presence';

export type { EditorMode } from './EditorTopbar.types';

export type EditorActionFeedback = 'idle' | 'pending' | 'success' | 'error';

/** Single source of truth for the icon+label pair of a feedback state — never renders a spinner and a success icon at once. */
function feedbackContent(
  feedback: EditorActionFeedback,
  idleLabel: string,
  pendingLabel: string,
  successLabel: string,
  errorLabel: string,
) {
  switch (feedback) {
    case 'pending':
      return { label: pendingLabel, icon: <Loader2 size={13} className="motion-spin" aria-hidden data-icon="spinner" /> };
    case 'success':
      return { label: successLabel, icon: <Check size={13} className="motion-success" aria-hidden /> };
    case 'error':
      return { label: errorLabel, icon: <AlertTriangle size={13} aria-hidden /> };
    default:
      return { label: idleLabel, icon: null };
  }
}

interface EditorTopbarProps {
  objectName: string;
  archetypeCodeName: string;
  mode: EditorMode;
  dirtyCount: number;
  lastSavedAt?: string | null;
  lastUpdatedSource?: string | null;
  /** Statut de publication réel (draft, published, hidden, archived…) affiché dans la ligne d'état. */
  publicationStatus?: string | null;
  blockerCount?: number;
  warningCount?: number;
  publishing?: boolean;
  saving?: boolean;
  savingDraft?: boolean;
  publishDisabled?: boolean;
  /** P1.3 — contributor (no direct canonical write): the save action submits a moderation proposal. */
  contributorMode?: boolean;
  /** Visual feedback layer on top of `saving`/`savingDraft` — additive, defaults to 'idle' (no behavior change). */
  saveFeedback?: EditorActionFeedback;
  /** Visual feedback layer on top of `publishing` — additive, defaults to 'idle' (no behavior change). */
  publishFeedback?: EditorActionFeedback;
  statusMessage?: string | null;
  /** Live presence roster (everyone on the fiche) for the save-bar band. */
  roster?: RosterEntry[];
  onModeChange: (mode: EditorMode) => void;
  onPreview: () => void;
  /** The editor supplies the accessible name of the actual return destination. */
  returnLabel?: string;
  onCancel: () => void;
  onPublish: () => void;
  /** Fiche publiée et droit de publication : « Dépublier » passe dans le menu « … ». */
  onUnpublish?: () => void;
  onSaveDraft?: () => void;
  onShowBlockers?: (button: HTMLButtonElement) => void;
  /** Action annoncée par la puce d'état, seul accès au bilan. */
  reviewLabel?: 'Ouvrir le bilan' | 'Retour au bilan';
}

/**
 * En-tête de l'éditeur, en trois zones :
 * - titre + retour (la flèche est le seul « quitter » : l'ancien « Annuler » la doublait sans rien annuler) ;
 * - outils : mode Rapide/Complet, Aperçu, ligne d'état de publication (statut réel + blocages, ouvre la modale) ;
 * - validation (`.edit-top__commit`) : état local + Publier (secondaire) + Enregistrer / Proposer (principal).
 * Sous 760 px, la zone de validation devient une barre basse dans le flux (hauteur réservée, jamais
 * par-dessus les derniers champs ni le clavier) — voir object-editor.css.
 */
export function EditorTopbar({
  objectName,
  archetypeCodeName,
  mode,
  dirtyCount,
  lastSavedAt,
  lastUpdatedSource,
  publicationStatus = null,
  blockerCount = 0,
  warningCount = 0,
  publishing = false,
  saving = false,
  savingDraft = false,
  publishDisabled = false,
  contributorMode = false,
  saveFeedback = 'idle',
  publishFeedback = 'idle',
  statusMessage = null,
  roster = [],
  onModeChange,
  onPreview,
  returnLabel = "Retour à l'Explorer",
  onCancel,
  onPublish,
  onUnpublish,
  onSaveDraft,
  onShowBlockers,
  reviewLabel = 'Ouvrir le bilan',
}: EditorTopbarProps) {
  const uid = useId();
  const saveStateId = `edit-top-save-${uid}`;
  const pubStateId = `edit-top-pub-${uid}`;
  const saveLabel = buildEditTopSaveLabel({ statusMessage, dirtyCount, lastSavedAt });
  const knownDate = hasKnownObjectUpdate(lastSavedAt);
  const clean = dirtyCount === 0 && !statusMessage;
  const saveTitle =
    knownDate && lastUpdatedSource
      ? `Dernière mise à jour enregistrée (${lastUpdatedSource})`
      : knownDate
        ? 'Dernière mise à jour enregistrée en base'
        : undefined;
  const saveClass = [
    'edit-top__save',
    dirtyCount > 0 && !statusMessage ? 'is-dirty' : '',
    statusMessage ? 'is-message' : '',
    clean && !knownDate ? 'is-neutral' : '',
  ].filter(Boolean).join(' ');

  const busy = savingDraft || saving || publishing;
  const statusText = publicationStatus ? publicationStatusLabel(publicationStatus) : null;
  const published = publicationStatus === 'published';
  const hasBlockers = blockerCount > 0;
  const blockerWord = `${blockerCount} blocage${blockerCount > 1 ? 's' : ''}`;
  const warningWord = `${warningCount} conseil${warningCount > 1 ? 's' : ''}`;

  const validationContent = (
    <>
      <span className={`edit-top__validation-dot ${hasBlockers ? 'req' : warningCount > 0 ? 'warn' : 'ok'}`} aria-hidden="true" />
      {statusText && (
        <>
          <span className="edit-top__pubstatus">{statusText}</span>{' '}
          <span className="edit-top__sep" aria-hidden="true">·</span>{' '}
        </>
      )}
      {hasBlockers ? (
        <span>
          {blockerWord}
          <span className="edit-top__long">{published ? ' à corriger' : ' avant publication'}</span>
        </span>
      ) : warningCount > 0 ? (
        <span>{warningWord}</span>
      ) : (
        <span>Aucun blocage</span>
      )}
    </>
  );
  const validationClass = `edit-top__validation${hasBlockers ? ' has-blockers' : warningCount > 0 ? ' has-warnings' : ''}`;

  return (
    <div className="edit-top">
      <div className="edit-top__left">
        <button
          type="button"
          className="icbtn edit-top__back"
          aria-label={returnLabel}
          title={returnLabel}
          onClick={onCancel}
        >
          <ChevronLeft width={16} height={16} aria-hidden="true" />
        </button>
        <div className="edit-top__heading">
          <div className="edit-top__crumbs">
            <strong>{archetypeCodeName}</strong> <span className="sep">›</span>
            {objectName} <span className="sep">›</span>
            <strong style={{ color: 'var(--accent-deep)' }}>Modifier</strong>
          </div>
          <h1 className="edit-top__title">{objectName}</h1>
        </div>
      </div>
      <div className="edit-top__right">
        <EditorPresenceRoster roster={roster} />
        <div className="mode-tog" role="group" aria-label="Mode d'édition">
          <button
            type="button"
            className={mode === 'rapide' ? 'is-on' : ''}
            aria-pressed={mode === 'rapide'}
            onClick={() => onModeChange('rapide')}
          >
            Rapide
          </button>
          <button
            type="button"
            className={mode === 'complet' ? 'is-on' : ''}
            aria-pressed={mode === 'complet'}
            onClick={() => onModeChange('complet')}
          >
            Complet
          </button>
        </div>
        <button type="button" className="btn sm edit-top__preview" onClick={onPreview}>
          <span>Aperçu<span className="edit-top__long"> fiche</span></span>
        </button>
        {/* Ligne d'état de publication : statut réel + blocages ; annoncée (polite) quand elle change. */}
        <div className="edit-top__state" role="status" aria-live="polite">
          {onShowBlockers ? (
            <button
              type="button"
              className={validationClass}
              onClick={(event) => onShowBlockers(event.currentTarget)}
            >
              {/* La description de « Publier » se limite à l'état, sans l'action de la puce. */}
              <span id={pubStateId} style={{ display: 'contents' }}>{validationContent}</span>
              {' '}<span className="sr-only">— {reviewLabel}</span>
              {' '}<span className="edit-top__chev" aria-hidden="true">›</span>
            </button>
          ) : (
            <span id={pubStateId} className={validationClass}>{validationContent}</span>
          )}
        </div>
      </div>
      <div className="edit-top__commit">
        <span id={saveStateId} className={saveClass} title={saveTitle} role="status" aria-live="polite">
          {clean && knownDate && <span className="pulse" aria-hidden />}
          {saveLabel}
        </span>
        <div className="edit-top__commit-actions">
          {published ? (
            onUnpublish && (
              <ActionsMenu label="Plus d’actions" triggerClassName="btn edit-top__more" panelClassName="edit-top__menu">
                <button type="button" className="btn" disabled={publishDisabled || busy} onClick={onUnpublish}>
                  Dépublier…
                </button>
              </ActionsMenu>
            )
          ) : (
            /* 6.1 : « Publier » reste un acte secondaire distinct ; actif malgré les blocages (il ouvre la modale). */
            <button
              type="button"
              className="btn edit-top__publish"
              disabled={publishDisabled || busy}
              aria-busy={publishing || publishFeedback === 'pending' || undefined}
              aria-describedby={pubStateId}
              onClick={onPublish}
            >
              {(() => {
                const { label, icon } = feedbackContent(
                  publishFeedback,
                  publishing ? 'Publication…' : 'Publier',
                  'Publication…',
                  'Publié',
                  'Échec — réessayer',
                );
                return icon ? <>{icon} {label}</> : label;
              })()}
            </button>
          )}
          {/* …et « Enregistrer » (ou « Proposer une modification » en contributeur) reste l'action principale. */}
          {onSaveDraft && (
            <button
              type="button"
              className="btn primary edit-top__save-btn"
              disabled={busy || dirtyCount === 0}
              aria-busy={savingDraft || saveFeedback === 'pending' || undefined}
              aria-describedby={saveStateId}
              onClick={onSaveDraft}
            >
              {(() => {
                const idleLabel = contributorMode ? 'Proposer une modification' : 'Enregistrer';
                const pendingLabel = contributorMode ? 'Soumission…' : 'Enregistrement…';
                const { label, icon } = feedbackContent(
                  saveFeedback,
                  savingDraft ? pendingLabel : idleLabel,
                  pendingLabel,
                  contributorMode ? 'Proposition envoyée' : 'Enregistré',
                  'Échec — réessayer',
                );
                return icon ? <>{icon} {label}</> : label;
              })()}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
