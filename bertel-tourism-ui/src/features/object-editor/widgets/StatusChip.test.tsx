import { publicationStatusLabel } from './StatusChip';

describe('publicationStatusLabel', () => {
  it.each([['published', 'Publié — en ligne'], ['draft', 'Brouillon'], ['hidden', 'Hors ligne'], ['archived', 'Archivé'], ['weird', 'weird']])(
    'says %s in plain words',
    (status, label) => {
      expect(publicationStatusLabel(status)).toBe(label);
    },
  );
});
