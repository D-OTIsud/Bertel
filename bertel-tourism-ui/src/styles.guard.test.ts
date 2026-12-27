import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig';
import * as ts from 'typescript';
import { TYPE_COLORS } from './config/type-colors';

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

const rulesOf = (path: string) => {
  const rules: postcss.Rule[] = [];
  postcss.parse(readFileSync(join(SRC_DIR, path), 'utf8')).walkRules((rule) => { rules.push(rule); });
  return rules;
};
const declarationsFor = (path: string, selector: string): Record<string, string> =>
  Object.fromEntries(rulesOf(path)
    .filter((rule) => rule.selectors.includes(selector))
    .flatMap((rule) => rule.nodes.flatMap((node) => (node.type === 'decl' ? [[node.prop, node.value]] : []))));

describe('styles guard — noms de couleurs Tailwind', () => {
  /* Une couleur « base » fait de text-base à la fois une taille ET une couleur (--bg) :
     le texte s'écrit alors en crème sur crème, sans que rien ne le dise. */
  test('aucune couleur ne porte le nom d’une taille de texte', () => {
    const config = loadConfig(join(SRC_DIR, '..', 'tailwind.config.js'));
    const sizes = ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl'];

    expect(Object.keys(config.theme?.extend?.colors ?? {}).filter((name) => sizes.includes(name))).toEqual([]);
  });
});

describe('styles guard — couleurs par type (option 1)', () => {
  const luminance = (hex: string) => [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

  test('les jetons --acc-* reprennent la source unique', () => {
    const tokens = declarationsFor('styles/00-foundations.css', ':root');
    expect(Object.fromEntries(Object.keys(TYPE_COLORS).map((a) => [a, tokens[`--acc-${a.toLowerCase()}`]])))
      .toEqual(TYPE_COLORS);
  });

  test('chaque teinte reste visible sur le crème des fonds (pictogrammes, 3:1)', () => {
    for (const color of Object.values(TYPE_COLORS)) {
      expect((luminance('#fffaf4') + 0.05) / (luminance(color) + 0.05)).toBeGreaterThanOrEqual(3);
    }
  });

  test('la pastille de type garde le nom en encre et colore le pictogramme', () => {
    const sheet = 'styles/01-content-and-feedback.css';
    expect(declarationsFor(sheet, '.type-pill').color).toBe('var(--ink)');
    expect(declarationsFor(sheet, '.type-pill svg').color).toBe('var(--accent-type, var(--teal))');
  });

  test('les listes écrivent le type en encre et colorent le pictogramme', () => {
    const sheet = 'features/lists/oti-template.css';
    expect(declarationsFor(sheet, '.oti-chip').color).toBe('var(--oti-ink)');
    expect(declarationsFor(sheet, '.oti-eyebrow').color).toBe('var(--oti-ink-2)');
    expect(declarationsFor(sheet, '.oti .hue-res')['--h']).toBe('var(--acc-res)');
  });

  test('la fiche et l’éditeur gardent les commandes à la couleur de l’organisation', () => {
    expect(rulesOf('styles/07-editor-and-detail-shell.css')
      .filter((rule) => /\.(object-detail-view|object-editor)\.acc-/.test(rule.selector))
      .map((rule) => rule.selector)).toEqual([]);
  });
});

describe('styles guard — bordures des champs', () => {
  /* --line* sépare des blocs (1,1 à 1,4:1) ; le bord d'un champ prend --field-border (3:1). */
  const FAINT = /var\(--line(-soft|-strong)?\)|\bborder-line(Strong)?(?![\w-])/;
  const FIELD = /(^|[\s>+~,(])(input|select|textarea)\b|\.(input|textarea|field-input)\b|(__|-)(input|select|search)(?![\w-])|__search-field\b|\.(filter-dropdown__trigger|identity-taxo-trigger|partner-selections__add-criterion)(?![\w-])/;

  test('aucune feuille ne donne à un champ une bordure de séparateur', () => {
    const violations: string[] = [];
    for (const file of collectFiles(SRC_DIR, /\.css$/)) {
      postcss.parse(readFileSync(file, 'utf8')).walkRules(FIELD, (rule) => {
        rule.walkDecls(/^border(-color)?$/, (decl) => {
          if (FAINT.test(decl.value)) violations.push(`${relative(SRC_DIR, file)}:${decl.source?.start?.line} ${decl.value}`);
        });
      });
    }
    expect(violations).toEqual([]);
  });

  test('aucun champ en JSX, ni son cadre, ne prend une bordure de séparateur', () => {
    const CONTROL = /^(input|select|textarea|Input|Textarea|SelectTrigger)$/;
    const violations: string[] = [];
    for (const file of collectFiles(SRC_DIR, /^(?!.*\.(?:test|stories)\.).*\.tsx$/)) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const constants = new Map<string, string>();
      const openingOf = (node: ts.Node) =>
        ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
      const classes = (opening: ts.JsxOpeningLikeElement) => {
        const attribute = opening.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === 'className');
        const text = attribute?.getText() ?? '';
        return [...constants].reduce((all, [name, value]) => (new RegExp(`\\b${name}\\b`).test(text) ? `${all} ${value}` : all), text);
      };
      // Cadre visible : il entoure un champ sans bordure (recherche avec icône, par exemple).
      const framesControl = (node: ts.Node, depth: number): boolean => ts.isJsxElement(node) && node.children.some((child) => {
        const opening = openingOf(child);
        if (opening && CONTROL.test(opening.tagName.getText())) return /\bborder-0\b/.test(classes(opening));
        return depth > 0 && framesControl(child, depth - 1);
      });
      const visit = (node: ts.Node) => {
        if (ts.isVariableDeclaration(node) && node.initializer && ts.isStringLiteralLike(node.initializer)) {
          constants.set(node.name.getText(), node.initializer.text);
        }
        const opening = openingOf(node);
        if (opening && FAINT.test(classes(opening))) {
          const isControl = CONTROL.test(opening.tagName.getText()) && !/type="(checkbox|radio|range|file|hidden)"/.test(opening.getText());
          if (isControl || framesControl(node, 1)) {
            violations.push(`${relative(SRC_DIR, file)}:${source.getLineAndCharacterOfPosition(opening.getStart()).line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(violations).toEqual([]);
  });
});

describe('styles guard — boutons désactivés', () => {
  // Une étiquette `Chip` sans action est un bouton désactivé pour la sémantique seulement.
  test.each([
    ['.primary-button', ':disabled'],
    ['.ghost-button', ':disabled'],
    ['.chip', ':disabled:not([data-static])'],
    ['.open-pill', ':disabled'],
  ])(
    '%s s’estompe avec %s comme avec aria-disabled, sans se soulever au survol',
    (button, disabled) => {
      const sheet = 'styles/02-layout-and-explorer.css';
      for (const state of [disabled, "[aria-disabled='true']"]) {
        expect(declarationsFor(sheet, `${button}${state}`)).toMatchObject({ opacity: '0.55', cursor: 'not-allowed' });
        expect(declarationsFor(sheet, `${button}${state}:hover`)).toMatchObject({ transform: 'none' });
      }
    },
  );
});

describe('styles guard — boutons des fenêtres de l’éditeur', () => {
  test.each([
    ['styles/02-layout-and-explorer.css', '.primary-button'],
    ['styles/02-layout-and-explorer.css', '.ghost-button'],
    ['styles/18-crm-foundations.css', '.crm-app .crm-btn'],
    ['features/object-editor/primitives/editor-buttons.css', '.object-editor .btn'],
  ])('%s partage la hauteur minimale des actions de %s', (file, button) => {
    expect(declarationsFor(file, button)['min-height']).toBe('var(--action-height)');
  });

  /* object-editor.css n'est chargé que par la page d'édition : une fenêtre ouverte depuis
     le CRM doit emporter ses propres boutons. */
  test('EditorModal importe la feuille qui les dessine, et elle seule les définit', () => {
    const modal = readFileSync(join(SRC_DIR, 'features/object-editor/primitives/EditorModal.tsx'), 'utf8');
    expect(modal).toContain("import './editor-buttons.css';");

    const shared = 'features/object-editor/primitives/editor-buttons.css';
    for (const selector of ['.object-editor .btn', '.object-editor .btn.primary', '.object-editor .btn.danger', '.object-editor .btn:disabled']) {
      expect(declarationsFor(shared, selector)).not.toEqual({});
      expect(declarationsFor('features/object-editor/object-editor.css', selector)).toEqual({});
    }
  });
});

describe('styles guard — tiroirs Notifications et Profil', () => {
  /* En grille sur toute la hauteur, les rangées s'étiraient : message vide à mi-hauteur,
     cartes gonflées. Et un fond translucide laissait lire la page derrière. */
  test('le contenu part du haut, sur un fond opaque', () => {
    const inner = declarationsFor('styles/11-application-chrome.css', '.profile-drawer__inner');
    expect(inner['align-content']).toBe('start');
    expect(inner.background).toBe('var(--surface)');
  });

  test('cartes et blocs du profil partagent un seul arrondi', () => {
    for (const selector of ['.profile-drawer__card', '.profile-drawer__block', '.profile-drawer__network', '.profile-drawer__avatar']) {
      expect(declarationsFor('styles/11-application-chrome.css', selector)['border-radius']).toBe('var(--radius)');
    }
    // Une feuille chargée après imposait 6 px à la seule carte d'identité.
    expect(declarationsFor('styles/13-explorer-refinements.css', '.profile-drawer__card')).toEqual({});
  });
});

describe('styles guard — tableau des contributeurs', () => {
  test('les en-têtes chiffrés s’alignent à droite et les colonnes sont séparées', () => {
    expect(declarationsFor('styles/24-help.css', '.contributors th.contributors__num')).toMatchObject({ 'text-align': 'right' });
    expect(declarationsFor('styles/24-help.css', '.contributors td + td')).toHaveProperty('padding-left');
    expect(declarationsFor('styles/24-help.css', '.contributors th + th')).toHaveProperty('padding-left');
  });
});

describe('styles guard — variables CSS définies', () => {
  /* Une variable jamais définie fait tomber la déclaration sans erreur : la couleur
     disparaît. Définitions lues dans le CSS et dans le TS (clés de style, next/font,
     propriétés arbitraires Tailwind). */
  const EXTERNAL = /^--(radix-|tw-|maplibregl-)/;
  // Héritage : employées AVEC une valeur de repli, donc visibles. La liste ne doit que rétrécir.
  const FALLBACK_ONLY = new Set([
    '--accent-strong', '--danger', '--duration-fast', '--ease-out-expo', '--fb', '--rating-star',
    '--success', '--tag', '--teal-2', '--text-2', '--text-soft', '--warn-line', '--warn-tint',
  ]);

  test('aucune var() ne vise une variable inexistante', () => {
    const defined = new Set<string>();
    const uses: Array<{ name: string; hasFallback: boolean; where: string }> = [];
    const readUses = (value: string, where: string) => {
      for (const match of value.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
        uses.push({ name: match[1], hasFallback: Boolean(match[2]), where });
      }
    };

    for (const file of collectFiles(SRC_DIR, /\.css$/)) {
      postcss.parse(readFileSync(file, 'utf8')).walkDecls((decl) => {
        if (decl.prop.startsWith('--')) defined.add(decl.prop);
        readUses(decl.value, `${relative(SRC_DIR, file)}:${decl.source?.start?.line}`);
      });
    }
    for (const file of collectFiles(SRC_DIR, /^(?!.*\.(?:test|stories)\.).*\.tsx?$/)) {
      const source = blankOutComments(readFileSync(file, 'utf8'));
      for (const match of source.matchAll(/['"`[](--[\w-]+)(?=['"`:])|(--[\w-]+)\s*:\s*[`'"]/g)) {
        defined.add(match[1] ?? match[2]);
      }
      source.split('\n').forEach((line, index) => readUses(line, `${relative(SRC_DIR, file)}:${index + 1}`));
    }

    expect(uses.length).toBeGreaterThan(0);
    expect(uses
      .filter(({ name }) => !defined.has(name) && !EXTERNAL.test(name))
      .filter(({ name, hasFallback }) => !(hasFallback && FALLBACK_ONLY.has(name)))
      .map(({ name, where }) => `${where} ${name}`)).toEqual([]);
  });
});
