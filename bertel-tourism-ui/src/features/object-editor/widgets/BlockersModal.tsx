import { useRef } from 'react';
import { ChevronRight, CircleAlert } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogPrimitiveDescription } from '../../../components/ui/dialog';
import { COMMERCIAL_NAME_REQUIRED, type Issue } from '../editor-validation';
import './BlockersModal.css';

interface BlockersModalProps {
  open: boolean;
  onClose: () => void;
  /** Drives the title/intro: a blocked publish vs a failed/partial save. */
  context: 'publish' | 'save' | 'publish-deferred';
  /** Required-field publication blockers (section = num). */
  requiredBlockers: Issue[];
  /** Save/permission/RPC errors (section = module label). */
  saveErrors: Issue[];
  /** Non-blocking warnings (section = num). */
  warnings: Issue[];
  /** num → human section label. */
  sectionLabels: Record<string, string>;
  /** Returns what to focus once the dialog has released the keyboard. */
  onGoToSection: (section: string) => (() => void) | undefined;
  objectName?: string;
  /** Called when a blocker is chosen; the returned task runs once the dialog has closed. */
  onCorrect?: (issue: Issue) => (() => void) | null;
  /** Explicit publication from the review; never triggered automatically. */
  onPublish?: () => void;
  publishDisabled?: boolean;
  /** La fiche est déjà publiée : le bilan liste ce qui reste à corriger. */
  published?: boolean;
  reviewButton?: HTMLButtonElement | null;
}

function actionLabel(issue: Issue): string {
  switch (issue.field) {
    case 'name':
      return issue.message === COMMERCIAL_NAME_REQUIRED ? 'Nom commercial manquant' : 'Nom de l’itinéraire manquant';
    case 'commune': return 'Commune manquante';
    case 'description': return 'Descriptif manquant';
    case 'chapo': return 'Accroche manquante';
    default: return issue.message;
  }
}

const points = (count: number) => `${count} point${count > 1 ? 's' : ''}`;

/**
 * Publication review (and failed/partial save report): one action per blocking
 * point, optional advice folded apart. Complements the always-on IssuesRail.
 */
export function BlockersModal({
  open,
  onClose,
  context,
  requiredBlockers,
  saveErrors,
  warnings,
  sectionLabels,
  onGoToSection,
  objectName,
  onCorrect,
  onPublish,
  publishDisabled,
  published = false,
  reviewButton,
}: BlockersModalProps) {
  const correction = useRef<(() => void) | null>(null);
  const returnTarget = useRef<HTMLButtonElement | null>(null);
  const deferred = context === 'publish-deferred';
  const review = context === 'publish';
  const blockers = deferred ? [] : requiredBlockers;
  const displayedErrors = deferred ? [] : saveErrors;
  const tips = deferred ? [] : warnings;
  const count = blockers.length;
  const title = deferred
    ? 'Publication reportée'
    : !review ? 'Enregistrement incomplet' : count ? `${points(count)} ${published ? 'à corriger' : 'avant publication'}` : 'Aucun point bloquant';
  const intro = deferred
    ? 'Une modification a été saisie pendant l’enregistrement. Elle est conservée. Relancez la publication pour enregistrer et publier la dernière version.'
    : !review
      ? "Certaines sections n'ont pas pu être enregistrées."
      : count ? 'Sélectionnez un champ pour le corriger.' : published ? 'La fiche est publiée.' : 'La publication reste à lancer avec le bouton « Publier ».';
  const where = (issue: Issue) =>
    sectionLabels[issue.section] || `Rubrique ${issue.section}`;

  return (
    <Dialog open={open} onOpenChange={(next: boolean) => {
      if (next) return;
      // Capture the exact opener before the parent clears it on close.
      returnTarget.current = review ? reviewButton ?? null : null;
      onClose();
    }}>
      <DialogContent
        className="object-editor blockers-modal"
        onCloseAutoFocus={(event) => {
          // Restore focus only after the dialog's focus trap releases.
          const task = correction.current;
          const button = returnTarget.current;
          correction.current = null;
          returnTarget.current = null;
          if (task) {
            event.preventDefault();
            task();
            return;
          }
          if (button?.isConnected && button.matches(':enabled') &&
              !button.closest('[hidden], [inert], [aria-disabled="true"]')) {
            button.focus({ preventScroll: true });
            if (button.ownerDocument.activeElement === button) event.preventDefault();
          }
        }}
      >
        <DialogHeader className="blockers-modal__header">
          {objectName && <p className="blockers-modal__name">{objectName}</p>}
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="blockers-modal__body">
          <DialogPrimitiveDescription asChild>
            <p className="blockers-modal__intro">{intro}</p>
          </DialogPrimitiveDescription>

          {displayedErrors.length > 0 && (
            <section className="blockers-group">
              <h3 className="blockers-group__head">Erreurs d'enregistrement</h3>
              {/* `issue.section` is a module LABEL here; `nums` gives the jump target.
                  An error without one stays readable, without an action. */}
              <div className="blockers-list">
                {displayedErrors.map((issue) => {
                  const target = issue.nums?.[0];
                  const content = (
                    <>
                      <span className="issue__dot req" />
                      <span className="issue__body">
                        <strong>{issue.section}</strong>
                        <small>{issue.message}</small>
                      </span>
                    </>
                  );
                  return target ? (
                    <button type="button" key={`${issue.section}-${issue.message}`} className="issue blockers-action"
                      onClick={() => { correction.current = onGoToSection(target) ?? null; }}>
                      {content}
                      <span className="issue__go">Aller ›</span>
                    </button>
                  ) : (
                    <div key={`${issue.section}-${issue.message}`} className="issue issue--static blockers-action">
                      {content}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {count > 0 && (
            <div className="blockers-list">
              {blockers.map((issue) => (
                <button
                  type="button"
                  key={`${issue.section}-${issue.message}`}
                  className="issue blockers-action"
                  data-blocker={issue.field ?? 'section'}
                  onClick={() => {
                    const task = onCorrect?.(issue);
                    const reveal = onGoToSection(issue.section);
                    correction.current = task ?? reveal ?? null;
                  }}
                >
                  <span className="blockers-action__icon" aria-hidden="true"><CircleAlert size={20} /></span>
                  <span className="issue__body">
                    <strong>{actionLabel(issue)}</strong>
                    <small>{where(issue)}</small>
                  </span>
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          {tips.length > 0 && (
            <details className="blockers-tips">
              <summary>{tips.length} conseil{tips.length > 1 ? 's' : ''} facultatif{tips.length > 1 ? 's' : ''}</summary>
              {tips.map((issue) => (
                <button type="button" key={`${issue.section}-${issue.message}`} className="issue blockers-action"
                  onClick={() => { correction.current = onGoToSection(issue.section) ?? null; }}>
                  <span className="issue__dot warn" />
                  <span className="issue__body">
                    <strong>{issue.message}</strong>
                    <small>{where(issue)}</small>
                  </span>
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              ))}
            </details>
          )}
        </div>
        <DialogFooter className="blockers-modal__footer">
          {review && !published ? (
            <>
              <span id="blockers-modal-count">{count ? `${points(count)} à corriger` : 'Prête à publier'}</span>
              <button type="button" className="btn primary" aria-describedby="blockers-modal-count"
                disabled={count > 0 || publishDisabled || !onPublish} onClick={onPublish}>
                Publier
              </button>
            </>
          ) : (
            <button type="button" className="btn primary" onClick={onClose}>Fermer</button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
