import { buildEditTopSaveLabel, formatLastObjectUpdate, hasKnownObjectUpdate } from './format-last-object-update';

describe('formatLastObjectUpdate', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-05-20T12:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns em dash when date is missing or invalid', () => {
    expect(formatLastObjectUpdate(null)).toBe('Dernière mise à jour · —');
    expect(formatLastObjectUpdate('not-a-date')).toBe('Dernière mise à jour · —');
  });

  it('formats relative times for recent updates', () => {
    expect(formatLastObjectUpdate('2026-05-20T11:59:30Z')).toBe('Dernière mise à jour · à l\'instant');
    expect(formatLastObjectUpdate('2026-05-20T11:30:00Z')).toBe('Dernière mise à jour · il y a 30 min');
  });

  it('formats absolute date when update is older than a week', () => {
    expect(formatLastObjectUpdate('2026-01-02')).toMatch(/Dernière mise à jour · 2 janv\. 2026/);
  });
});

describe('buildEditTopSaveLabel', () => {
  it('prioritizes status message, then describes local unsaved changes without asking to publish', () => {
    expect(buildEditTopSaveLabel({ statusMessage: 'Publié.', dirtyCount: 2, lastSavedAt: '2026-01-02' })).toBe(
      'Publié.',
    );
    const dirty = buildEditTopSaveLabel({ statusMessage: null, dirtyCount: 2, lastSavedAt: '2026-01-02' });
    expect(dirty).toBe('2 modifications non enregistrées');
    expect(dirty).not.toMatch(/Publier pour enregistrer/);
    expect(buildEditTopSaveLabel({ statusMessage: null, dirtyCount: 1, lastSavedAt: null })).toBe(
      '1 modification non enregistrée',
    );
  });

  it('never renders an em-dash date: an unknown date reads « Aucune modification »', () => {
    expect(buildEditTopSaveLabel({ statusMessage: null, dirtyCount: 0, lastSavedAt: null })).toBe('Aucune modification');
    expect(buildEditTopSaveLabel({ statusMessage: null, dirtyCount: 0, lastSavedAt: 'not-a-date' })).toBe(
      'Aucune modification',
    );
    expect(buildEditTopSaveLabel({ statusMessage: null, dirtyCount: 0, lastSavedAt: '2026-01-02' })).toMatch(
      /^Dernière mise à jour · /,
    );
  });
});

describe('hasKnownObjectUpdate', () => {
  it('is true only for a valid date', () => {
    expect(hasKnownObjectUpdate(null)).toBe(false);
    expect(hasKnownObjectUpdate(undefined)).toBe(false);
    expect(hasKnownObjectUpdate('not-a-date')).toBe(false);
    expect(hasKnownObjectUpdate('2026-01-02')).toBe(true);
  });
});
