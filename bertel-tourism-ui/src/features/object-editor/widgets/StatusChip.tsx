const STATUS_PILL: Record<string, { tone: 'ok' | 'warn'; label: string }> = {
  published: { tone: 'ok', label: 'Publié — en ligne' },
  draft: { tone: 'warn', label: 'Brouillon' },
  hidden: { tone: 'warn', label: 'Hors ligne' },
  archived: { tone: 'warn', label: 'Archivé' },
};

/** Libellé humain du statut de publication réel (repli : code brut). */
export function publicationStatusLabel(status: string): string {
  return STATUS_PILL[status]?.label ?? status;
}

/** « 3 blocages avant publication » / « Publiable » — même compteur partout (en-tête, rail, modale). */
export function publicationReadinessLabel(blockerCount: number): string {
  if (blockerCount <= 0) return 'Publiable';
  return `${blockerCount} blocage${blockerCount > 1 ? 's' : ''} avant publication`;
}

/**
 * Persistent publication-status indicator at the top of the editor rail.
 * Display-only — the lifecycle is managed in §21 Publication (gated by `publish_object`).
 * Moved out of §01 Identité so the status is visible from every section.
 * Quand `blockerCount` est fourni, la carte indique aussi si la fiche est publiable.
 */
export function StatusChip({ status, blockerCount }: { status: string; blockerCount?: number }) {
  const pill = STATUS_PILL[status] ?? { tone: 'warn' as const, label: status };
  return (
    <div className="edit-side__status">
      <div className="edit-side__status-head">
        <span className="edit-side__status-label">Publication</span>
        <span className="edit-side__status-value">
          <span
            className={`identity-status__dot identity-status__dot--${status}`}
            aria-hidden="true"
          />
          <span className={`fs-pill ${pill.tone}`}>{pill.label}</span>
        </span>
      </div>
      {blockerCount !== undefined && (
        <p className={`edit-side__readiness${blockerCount > 0 ? ' is-blocked' : ' is-ready'}`}>
          <span className={`edit-nav__dot ${blockerCount > 0 ? 'req' : 'ok'}`} aria-hidden="true" />
          {publicationReadinessLabel(blockerCount)}
        </p>
      )}
    </div>
  );
}
