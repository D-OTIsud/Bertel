const STATUS_LABEL: Record<string, string> = {
  published: 'Publié — en ligne',
  draft: 'Brouillon',
  hidden: 'Hors ligne',
  archived: 'Archivé',
};

/** Libellé humain du statut de publication réel (repli : code brut). */
export function publicationStatusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}
