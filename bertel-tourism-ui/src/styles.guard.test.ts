import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig';

/* Invariant maison : les tokens --*-rgb sont des canaux SÉPARÉS PAR DES ESPACES
   (« 23 107 106 ») — à la fois dans le :root statique de styles.css et via
   rgbChannels() de lib/theme.ts injecté au runtime. La forme legacy
   rgba(var(--theme-x-rgb), α) se substitue donc en « rgba(23 107 106, 0.1) » :
   syntaxe hybride invalide, la déclaration tombe SILENCIEUSEMENT (fond
   transparent, bordure en repli currentColor). Seule consommation valide :
   rgb(var(--theme-x-rgb) / α). Réf. : .drawer-header__nature (commit e8f7bc4),
   vérifié navigateur 2026-08-26. */

const SRC_DIR = join(__dirname);
const FORBIDDEN = /rgba\(\s*var\(/;

/* Les commentaires peuvent citer le motif interdit (ex. la note au-dessus de
   .drawer-header__nature) : on les blanchit en préservant les sauts de ligne
   pour que les numéros de ligne rapportés restent exacts. */
function blankOutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

function collectFiles(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) return collectFiles(fullPath, pattern);
    return pattern.test(entry) ? [fullPath] : [];
  });
}

describe('styles guard — tokens --*-rgb en canaux espacés', () => {
  test('aucune feuille CSS ne consomme un token via rgba(var(…), α)', () => {
    const violations = collectFiles(SRC_DIR, /\.css$/).flatMap((file) =>
      blankOutComments(readFileSync(file, 'utf8'))
        .split('\n')
        .flatMap((line, index) =>
          FORBIDDEN.test(line)
            ? [`${relative(SRC_DIR, file)}:${index + 1}: ${line.trim()}`]
            : [],
        ),
    );

    expect(violations).toEqual([]);
  });
});

describe('styles guard — opacité des couleurs Tailwind', () => {
  const config = loadConfig(join(SRC_DIR, '..', 'tailwind.config.js'));

  test('les couleurs issues de tokens déclarent leur canal alpha', () => {
    const tokenLeaves = (value: unknown): string[] => {
      if (typeof value === 'string') return value.includes('var(') ? [value] : [];
      return value && typeof value === 'object' ? Object.values(value).flatMap(tokenLeaves) : [];
    };

    const leaves = tokenLeaves(config.theme?.extend?.colors);
    expect(leaves.length).toBeGreaterThan(0);
    expect(leaves.filter((value) => !value.includes('<alpha-value>'))).toEqual([]);
  });

  test('compile les classes de couleur avec des valeurs opaques et translucides', async () => {
    // Vérifier aussi les classes réelles, y compris les états de focus non exercés au chargement.
    const opacity = /(?<![\w-])(?:[\w-]+:)*(?:text|bg|border|ring|fill|stroke|from|via|to|outline|divide|shadow|decoration|placeholder|accent|caret)-[\w-]+\/\d+\b/g;
    const used = collectFiles(SRC_DIR, /^(?!.*\.(?:test|stories)\.).*\.tsx$/)
      .flatMap((file) => readFileSync(file, 'utf8').match(opacity) ?? []);
    const utilities = new Set([
      ...used,
      'bg-ink', 'bg-card/95', 'bg-background/75', 'bg-background/80', 'bg-ink/5',
      'bg-ink/10', 'bg-ink/20', 'bg-ink/40', 'bg-ink-foreground/15', 'bg-surface2/60',
      'bg-surface2/95', 'bg-teal/10', 'border-ink/20', 'border-line/70', 'focus:bg-ink/5',
      'focus:bg-ink/10', 'hover:bg-foreground/5', 'hover:bg-ink/5', 'hover:bg-ink/10',
      'hover:bg-ink-foreground/10', 'hover:bg-secondary/80', 'hover:border-ink-3/40',
      'hover:ring-ink/20', 'ring-orange/40', 'text-foreground/70', 'text-ink-3/60',
      'text-ink-foreground/50', 'text-ink/30', 'text-ink/40', 'text-ink/45', 'text-ink/50',
      'text-ink/55', 'text-ink/60', 'text-ink/70',
    ]);
    const result = await postcss([tailwindcss({
      ...config,
      content: [{ raw: [...utilities].join(' '), extension: 'html' }],
    })]).process('@tailwind utilities;', { from: undefined });
    const selectors = new Set<string>();
    result.root.walkRules((rule) => { selectors.add(rule.selector.replace(/(?<!\\):.*/, '')); });

    for (const utility of utilities) {
      const selector = '.' + utility.replace(/([\\:/])/g, '\\$1');
      expect(selectors).toContain(selector);
    }
    expect(result.css).toContain('var(--line) calc(0.7 * 100%)');
  });
});
