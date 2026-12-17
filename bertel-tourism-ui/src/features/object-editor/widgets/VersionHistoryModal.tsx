import { useLayoutEffect, useRef, useState } from 'react';
import { Description as DialogDescription } from '@radix-ui/react-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../../components/ui/dialog';
import {
  computeVersionDiff,
  formatChangeType,
  getObjectVersionSnapshot,
  type ObjectVersionDiffField,
  type ObjectVersionRow,
} from '../../../services/object-versions';

interface VersionHistoryModalProps {
  open: boolean;
  onClose: () => void;
  objectId: string;
  versions: ObjectVersionRow[];
  isLoading: boolean;
  canRestore: boolean;
  restoreDisabledReason?: string;
  /** versionNumber being restored (spinner/disable), or null. */
  restoringVersion: number | null;
  onRestore: (versionNumber: number) => void;
}

interface Comparison {
  objectId: string;
  version: number;
  previous: number | null;
  generation: number;
  result: 'loading' | 'error' | ObjectVersionDiffField[];
}

function formatDate(iso: string): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('fr-FR');
}

/**
 * Object version history: a timeline (vN · date · author · change type), each row expandable to the
 * canonical field diff (this version's snapshot vs the previous version's), and a "Restaurer cette
 * version" action that restores CANONICAL fields only (not media/prices/etc.) and creates a new version.
 */
export function VersionHistoryModal({
  open,
  onClose,
  objectId,
  versions,
  isLoading,
  canRestore,
  restoreDisabledReason,
  restoringVersion,
  onRestore,
}: VersionHistoryModalProps) {
  const generation = useRef(0);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const index = comparison ? versions.findIndex(row => row.versionNumber === comparison.version) : -1;
  // Hide a mismatched pair during render, including when a refetch changes the
  // predecessor without changing the displayed version number.
  const active = open && comparison?.objectId === objectId && index >= 0
    && comparison.previous === (versions[index + 1]?.versionNumber ?? null) ? comparison : null;

  useLayoutEffect(() => {
    if (comparison && !active) {
      generation.current++;
      setComparison(null);
    }
  }, [active, comparison]);
  useLayoutEffect(() => () => { generation.current++; }, []);

  function close() {
    generation.current++;
    setComparison(null);
    onClose();
  }

  async function toggleExpand(version: number, previous: number | null) {
    const request = ++generation.current;
    if (active?.version === version) {
      setComparison(null);
      return;
    }
    const pair = { objectId, version, previous, generation: request };
    setComparison({ ...pair, result: 'loading' });
    let result: Comparison['result'];
    try {
      const [after, before] = await Promise.all([
        getObjectVersionSnapshot(objectId, version),
        previous !== null ? getObjectVersionSnapshot(objectId, previous) : Promise.resolve(null),
      ]);
      result = computeVersionDiff(before, after);
    } catch {
      result = 'error';
    }
    if (generation.current === request) {
      setComparison(current => current?.generation === request ? { ...current, result } : current);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next: boolean) => { if (!next) close(); }}>
      <DialogContent className="object-editor max-w-2xl">
        <DialogHeader>
          <DialogTitle>Versions / historique</DialogTitle>
        </DialogHeader>
        <div className="version-history__body">
          <DialogDescription className="version-history__warn">
            La restauration applique les <strong>champs principaux uniquement</strong> de la fiche
            (identité, type, fuseau, visibilité commerciale…) — pas les médias, tarifs, ouvertures, etc.
            Elle <strong>crée une nouvelle version</strong> ; l'historique n'est jamais réécrit.
          </DialogDescription>

          {isLoading && <p className="version-history__empty">Chargement de l'historique…</p>}
          {!isLoading && versions.length === 0 && (
            <p className="version-history__empty">Aucun historique pour cette fiche.</p>
          )}

          {versions.map((row, i) => {
            const isExpanded = active !== null && active.version === row.versionNumber;
            const isRestoring = restoringVersion === row.versionNumber;
            return (
              <div key={row.versionNumber} className="version-row">
                <div className="version-row__head">
                  <span className="version-row__num">v{row.versionNumber}</span>
                  <span className="version-row__type">{formatChangeType(row.changeType)}</span>
                  <span className="version-row__when">{formatDate(row.createdAt)}</span>
                  <span className="version-row__who">{row.createdByName || 'Système'}</span>
                  <span className="version-row__actions">
                    <button
                      type="button"
                      className="btn btn--ghost"
                      aria-label={`Voir les changements de la version ${row.versionNumber}`}
                      aria-expanded={isExpanded}
                      onClick={() => void toggleExpand(row.versionNumber, versions[i + 1]?.versionNumber ?? null)}
                    >
                      {isExpanded ? 'Masquer' : 'Détail'}
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      aria-label={`Restaurer la version ${row.versionNumber}`}
                      disabled={!canRestore || restoringVersion !== null}
                      title={canRestore ? undefined : restoreDisabledReason}
                      onClick={() => onRestore(row.versionNumber)}
                    >
                      {isRestoring ? 'Restauration…' : 'Restaurer cette version'}
                    </button>
                  </span>
                </div>
                {isExpanded && (
                  <div className="version-row__diff">
                    {active.result === 'loading' && <p className="version-history__empty">Chargement du détail…</p>}
                    {active.result === 'error' && <p className="version-history__empty">Impossible de charger le détail de cette version.</p>}
                    {Array.isArray(active.result) && active.result.length === 0 && (
                      <p className="version-history__empty">Aucun changement de champ principal.</p>
                    )}
                    {Array.isArray(active.result) && active.result.map((field) => (
                      <div key={field.key} className="version-diff__field">
                        <span className="version-diff__key">{field.key}</span>
                        <span className="version-diff__before">{field.before || '—'}</span>
                        <span className="version-diff__arrow">→</span>
                        <span className="version-diff__after">{field.after || '—'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <button type="button" className="btn primary" onClick={close}>Fermer</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
