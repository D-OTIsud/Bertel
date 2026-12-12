import {
  applyThemeToDocument,
  avatarColors,
  coerceThemeSettings,
  contrastRatio,
  defaultThemeSettings,
  mixColors,
  sanitizeHexColor,
} from './theme';

describe('theme helpers', () => {
  it('sanitizes invalid hex colors with fallback', () => {
    expect(sanitizeHexColor('  #00aa11 ', '#112233')).toBe('#00AA11');
    expect(sanitizeHexColor('teal', '#112233')).toBe('#112233');
  });

  it('coerces partial persisted theme payloads safely', () => {
    expect(
      coerceThemeSettings({
        brandName: '  Mon Office  ',
        logoUrl: 'https://example.com/logo.svg',
        primaryColor: '#123456',
        accentColor: 'oops',
      }),
    ).toEqual({
      brandName: 'Mon Office',
      logoUrl: 'https://example.com/logo.svg',
      primaryColor: '#123456',
      accentColor: defaultThemeSettings.accentColor,
      textColor: defaultThemeSettings.textColor,
      backgroundColor: defaultThemeSettings.backgroundColor,
      surfaceColor: defaultThemeSettings.surfaceColor,
      // Attribution institutionnelle absente du payload ⇒ null (§171, white-label-safe).
      operatorName: null,
      territory: null,
      islandTagline: null,
    });
  });

  it('coerces institutional operator attribution (trim, null when blank)', () => {
    const theme = coerceThemeSettings({
      brandName: 'Bertel',
      operatorName: '  Office de Tourisme Intercommunal du Sud  ',
      territory: 'Sud de La Réunion',
      islandTagline: '   ',
    });

    expect(theme.operatorName).toBe('Office de Tourisme Intercommunal du Sud');
    expect(theme.territory).toBe('Sud de La Réunion');
    expect(theme.islandTagline).toBeNull();
  });

  it('applies CSS variables to the document root', () => {
    applyThemeToDocument({
      ...defaultThemeSettings,
      primaryColor: '#2255AA',
      accentColor: '#EE7744',
      textColor: '#111111',
      backgroundColor: '#FAF7F0',
      surfaceColor: '#FFFFFF',
    });

    const rootStyle = document.documentElement.style;
    expect(rootStyle.getPropertyValue('--theme-primary')).toBe('#2255AA');
    expect(rootStyle.getPropertyValue('--theme-accent')).toBe('#EE7744');
    expect(rootStyle.getPropertyValue('--theme-text')).toBe('#111111');
    expect(rootStyle.getPropertyValue('--theme-bg')).toBe('#FAF7F0');
    expect(rootStyle.getPropertyValue('--theme-surface')).toBe('#FFFFFF');
    expect(rootStyle.getPropertyValue('--background')).toBe('#FAF7F0');
    expect(rootStyle.getPropertyValue('--surface')).toBe('#FFFFFF');
  });

  it('keeps secondary text AA on the inherited platform background and surface', () => {
    const inheritedTheme = {
      ...defaultThemeSettings,
      primaryColor: '#0F6885',
      accentColor: '#B34B3D',
      textColor: '#333C4D',
      backgroundColor: '#FFFEFB',
      surfaceColor: '#FFFAF4',
    };
    applyThemeToDocument(inheritedTheme);

    const rootStyle = document.documentElement.style;
    const secondary = rootStyle.getPropertyValue('--text-muted');
    expect(secondary).toBe('#686E7A');
    expect(rootStyle.getPropertyValue('--muted-foreground')).toBe(secondary);
    expect(contrastRatio(secondary, inheritedTheme.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(secondary, inheritedTheme.surfaceColor)).toBeGreaterThanOrEqual(4.5);
    expect(rootStyle.getPropertyValue('--theme-primary')).toBe(inheritedTheme.primaryColor);
    expect(rootStyle.getPropertyValue('--theme-accent')).toBe(inheritedTheme.accentColor);
    expect(rootStyle.getPropertyValue('--theme-text')).toBe(inheritedTheme.textColor);
    expect(rootStyle.getPropertyValue('--theme-bg')).toBe(inheritedTheme.backgroundColor);
    expect(rootStyle.getPropertyValue('--theme-surface')).toBe(inheritedTheme.surfaceColor);
  });

  it('picks primary-foreground by real WCAG contrast, not luminance guesswork', () => {
    // #F28B54 (audit example): black ratio ~8.60, cream ratio ~2.40 → black wins.
    applyThemeToDocument({ ...defaultThemeSettings, primaryColor: '#F28B54' });
    let foreground = document.documentElement.style.getPropertyValue('--primary-foreground');
    expect(foreground).toBe('#000000');
    expect(contrastRatio('#F28B54', foreground)).toBeGreaterThanOrEqual(4.5);

    // Dark primary → white foreground.
    applyThemeToDocument({ ...defaultThemeSettings, primaryColor: '#101418' });
    foreground = document.documentElement.style.getPropertyValue('--primary-foreground');
    expect(foreground).toBe('#FFFFFF');
    expect(contrastRatio('#101418', foreground)).toBeGreaterThanOrEqual(4.5);

    // Mid-tone primary: pick whichever of black/white clears AA (or the best ratio).
    applyThemeToDocument({ ...defaultThemeSettings, primaryColor: '#7A8B99' });
    foreground = document.documentElement.style.getPropertyValue('--primary-foreground');
    const blackRatio = contrastRatio('#7A8B99', '#000000');
    const whiteRatio = contrastRatio('#7A8B99', '#FFFFFF');
    expect(foreground).toBe(blackRatio >= whiteRatio ? '#000000' : '#FFFFFF');
  });
  it.each([
    defaultThemeSettings,
    { primaryColor: '#0F6885', accentColor: '#B34B3D', textColor: '#333C4D', backgroundColor: '#FFFEFB', surfaceColor: '#FFFAF4' },
    { primaryColor: '#f5bc89', accentColor: '#eac551' },
    { primaryColor: '#192432', accentColor: '#342448' },
    { primaryColor: '#2a2a2a', textColor: '#efeee9', backgroundColor: '#222123', surfaceColor: '#16171a' },
  ])('keeps focus, fields, and accents legible with organization colors %o', (colors) => {
    applyThemeToDocument({ ...defaultThemeSettings, ...colors });
    const root = document.documentElement.style;
    const value = (name: string) => root.getPropertyValue(name);
    // Filter counts and archive labels sit on translucent fills, not the base page color.
    const countFill = mixColors(value('--surface'), value('--primary'), 0.1);
    const archiveFill = mixColors(value('--bg'), value('--ink') || value('--text'), 0.1);
    expect(contrastRatio(value('--ink-2'), countFill)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(value('--ink-2'), archiveFill)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(value('--primary-ink'), value('--surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(value('--ring'), value('--bg'))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(value('--ring'), value('--surface'))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(value('--field-border'), value('--surface'))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(value('--ink-3'), value('--surface-2'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(value('--primary-ink'), value('--surface-2'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(value('--accent-brand-foreground'), value('--accent-brand'))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['#f28b54', '#4b4d69', '#176b6a'])('renders readable presence initials on %s', (background) => {
    const style = avatarColors(background);
    expect(style.backgroundColor).toBe(background);
    expect(contrastRatio(style.color, background)).toBeGreaterThanOrEqual(4.5);
  });
});

