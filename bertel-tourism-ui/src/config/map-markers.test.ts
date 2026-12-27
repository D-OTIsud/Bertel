import { buildMarkerSvg, coerceMarkerStyles, defaultMarkerStyles, normalizeMarkerIcon, sanitizeCustomMarkerSvg, sanitizeMarkerColor, objectTypeOptions } from './map-markers';
import { TYPE_COLORS } from './type-colors';

describe('map marker config', () => {
  it('nomme les types de fiches en français accentué', () => {
    expect(objectTypeOptions.map((option) => option.label)).toEqual(
      ['Hébergement', 'Restaurant', 'Activité', 'Itinéraire', 'Événement', 'Visite', 'Service'],
    );
  });

  it('normalizes icons and colors defensively', () => {
    expect(normalizeMarkerIcon('bed', 'spark')).toBe('bed');
    expect(normalizeMarkerIcon('unknown', 'spark')).toBe('spark');
    expect(sanitizeMarkerColor('#123ABC', '#000000')).toBe('#123ABC');
    expect(sanitizeMarkerColor('orange', '#000000')).toBe('#000000');
  });

  it('sanitizes custom svg icons before use', () => {
    const sanitized = sanitizeCustomMarkerSvg('<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4Z"/></svg>');
    const rejected = sanitizeCustomMarkerSvg('<svg><script>alert(1)</script></svg>');

    expect(sanitized).toContain('viewBox="0 0 24 24"');
    expect(sanitized).toContain('<path');
    expect(rejected).toBeNull();
  });

  it('builds an svg marker using the configured icon or custom svg', () => {
    const presetSvg = buildMarkerSvg(defaultMarkerStyles.HOT);
    const customSvg = buildMarkerSvg({
      ...defaultMarkerStyles.HOT,
      mode: 'custom',
      customSvg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>',
    });

    expect(presetSvg).toContain(defaultMarkerStyles.HOT.color);
    expect(presetSvg).toContain('<title>Lit double</title>');
    expect(customSvg).toContain('SVG personnalise');
    expect(customSvg).toContain('<circle cx="12" cy="12" r="8"/>');
  });

  it('coerces persisted marker styles while keeping defaults intact', () => {
    const styles = coerceMarkerStyles({
      HOT: {
        color: '#112233',
        icon: 'building',
        mode: 'custom',
        customSvg: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14"/></svg>',
      },
      RES: { color: 'invalid', icon: 'invalid', mode: 'custom', customSvg: '<svg><script /></svg>' },
    });

    expect(styles.HOT).toMatchObject({ color: '#112233', icon: 'building', mode: 'custom' });
    expect(styles.HOT.customSvg).toContain('<rect');
    expect(styles.RES).toEqual(defaultMarkerStyles.RES);
    expect(styles.ITI).toEqual(defaultMarkerStyles.ITI);
  });

  it('prend ses teintes par défaut dans la source des types et borde le repère de crème', () => {
    expect(defaultMarkerStyles.HOT.color).toBe(TYPE_COLORS.HEB);
    expect(defaultMarkerStyles.ACT.color).toBe(TYPE_COLORS.ASC);
    expect(defaultMarkerStyles.EVT.color).toBe(TYPE_COLORS.FMA);
    expect(buildMarkerSvg(defaultMarkerStyles.RES)).toContain('stroke="#FFFAF4"');
  });

  it('relit sans la changer une couleur choisie égale à une ancienne teinte', () => {
    // L'écran enregistre tout le tableau : rien ne distingue un choix d'un ancien défaut.
    const saved = {
      HOT: { color: '#E27B55', icon: 'bedDouble', mode: 'custom', customSvg: '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4Z"/></svg>' },
      RES: { color: '#cf9440', icon: 'utensils' },
    };

    const reread = coerceMarkerStyles(coerceMarkerStyles(saved));

    expect(reread.HOT).toMatchObject({ color: '#E27B55', mode: 'custom' });
    expect(reread.HOT.customSvg).toContain('<path');
    expect(reread.RES).toMatchObject({ color: '#cf9440', icon: 'utensils' });
    // Les types absents d'une configuration partielle prennent les nouvelles teintes.
    expect(reread.ITI.color).toBe(TYPE_COLORS.ITI);
  });
});
