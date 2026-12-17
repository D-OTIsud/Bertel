import { useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogPrimitiveDescription } from '../../../components/ui/dialog';
import type { Issue } from '../editor-validation';
import { groupIssuesBySection } from '../save-issues';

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
  onGoToSection: (num: string) => void;
  getCorrectionTarget?: (issue: Issue) => HTMLInputElement | null;
  reviewButton?: HTMLButtonElement | null;
}

/**
 * Explains, on a blocked save/publish attempt, which information in which section
 * blocks and why — grouped by section with a jump action — and lists non-blocking
 * alerts separately. Complements the always-on IssuesRail; does not replace it.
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
  getCorrectionTarget,
  reviewButton,
}: BlockersModalProps) {
  const correctionTarget = useRef<HTMLInputElement | null>(null);
  const escapeTarget = useRef<HTMLButtonElement | null>(null);
  const deferred = context === 'publish-deferred';
  const title = deferred ? 'Publication reportée' : context === 'publish' ? 'Publication impossible' : 'Enregistrement incomplet';
  const intro =
    deferred
      ? 'Une modification a été saisie pendant l’enregistrement. Elle est conservée. Relancez la publication pour enregistrer et publier la dernière version.'
      : context === 'publish'
      ? 'Corrigez les points suivants avant de publier la fiche.'
      : "Certaines sections n'ont pas pu être enregistrées.";
  const displayedErrors = deferred ? [] : saveErrors;
  const blockerGroups = groupIssuesBySection(deferred ? [] : requiredBlockers, sectionLabels);
  const warningGroups = groupIssuesBySection(deferred ? [] : warnings, sectionLabels);

  return (
    <Dialog open={open} onOpenChange={(next: boolean) => { if (!next) onClose(); }}>
      <DialogContent
        className="object-editor"
        onEscapeKeyDown={() => {
          // Capture the exact opener before the parent clears it on close.
          escapeTarget.current = context === 'publish' ? reviewButton ?? null : null;
        }}
        onCloseAutoFocus={(event) => {
          // Restore focus only after the dialog's focus trap releases.
          const field = correctionTarget.current;
          const button = escapeTarget.current;
          correctionTarget.current = null;
          escapeTarget.current = null;
          if (!field && button?.isConnected && button.matches(':enabled') &&
              !button.closest('[hidden], [inert], [aria-disabled="true"]')) {
            button.focus({ preventScroll: true });
            if (button.ownerDocument.activeElement === button) event.preventDefault();
            return;
          }
          if (!field?.isConnected || !field.matches(':enabled[aria-invalid="true"]')) return;
          field.focus({ preventScroll: true });
          if (field.ownerDocument.activeElement === field) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="blockers-modal__body">
          <DialogPrimitiveDescription asChild>
            <p className="blockers-modal__intro">{intro}</p>
          </DialogPrimitiveDescription>

          {displayedErrors.length > 0 && (
            <section className="blockers-group">
              <h3 className="blockers-group__head">Erreurs d'enregistrement</h3>
              {/* Chantier 2026-08-28 n°4, lot C — ce bloc était STATIQUE, sans bouton « Aller › »,
                  faute de numéro de section exploitable : `issue.section` y est un LIBELLÉ de
                  module. `issue.nums` fournit désormais la cible ; on saute à la première section
                  du module (plusieurs modules en couvrent légitimement plusieurs). Une erreur sans
                  numéro reste rendue en statique — lisible, simplement sans action. */}
              {displayedErrors.map((issue) => {
                const target = issue.nums?.[0];
                if (!target) {
                  return (
                    <div key={`${issue.section}-${issue.message}`} className="issue issue--static">
                      <span className="issue__dot req" />
                      <span className="issue__body">
                        <strong>{issue.section}</strong>
                        <small>{issue.message}</small>
                      </span>
                    </div>
                  );
                }
                return (
                  <button
                    type="button"
                    key={`${issue.section}-${issue.message}`}
                    className="issue"
                    onClick={() => onGoToSection(target)}
                  >
                    <span className="issue__dot req" />
                    <span className="issue__body">
                      <strong>{issue.section}</strong>
                      <small>{issue.message}</small>
                    </span>
                    <span className="issue__go">Aller ›</span>
                  </button>
                );
              })}
            </section>
          )}

          {blockerGroups.map((group) => (
            <section key={group.num} className="blockers-group">
              <h3 className="blockers-group__head">
                Section {group.num}{group.label ? ` — ${group.label}` : ''}
              </h3>
              {group.issues.map((issue, idx) => (
                <button
                  type="button"
                  key={`${group.num}-${issue.message}-${idx}`}
                  className="issue"
                  onClick={() => {
                    correctionTarget.current = context === 'publish' ? getCorrectionTarget?.(issue) ?? null : null;
                    onGoToSection(group.num);
                  }}
                >
                  <span className="issue__dot req" />
                  <span className="issue__body"><small>{issue.message}</small></span>
                  <span className="issue__go">Aller ›</span>
                </button>
              ))}
            </section>
          ))}

          {warningGroups.length > 0 && (
            <div className="blockers-modal__warn">
              <h3 className="blockers-modal__warn-head">Alertes non bloquantes</h3>
              {warningGroups.map((group) => (
                <section key={group.num} className="blockers-group">
                  <h4 className="blockers-group__head">
                    Section {group.num}{group.label ? ` — ${group.label}` : ''}
                  </h4>
                  {group.issues.map((issue, idx) => (
                    <button
                      type="button"
                      key={`${group.num}-${issue.message}-${idx}`}
                      className="issue"
                      onClick={() => onGoToSection(group.num)}
                    >
                      <span className="issue__dot warn" />
                      <span className="issue__body"><small>{issue.message}</small></span>
                      <span className="issue__go">Aller ›</span>
                    </button>
                  ))}
                </section>
              ))}
            </div>
          )}
        </div>
        <DialogFooter>
          <button type="button" className="btn primary" onClick={onClose}>Fermer</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
