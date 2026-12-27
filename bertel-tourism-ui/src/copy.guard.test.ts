/**
 * Audit 3.4 et §4 : les libellés affichés gardent leurs accents.
 * La liste ne porte que les formes déjà vues à l'écran ; on l'allonge quand une autre apparaît.
 */
import fs from 'fs';
import path from 'path';

const UNACCENTED = [
  'Adhesions?', 'Periode', 'Equipe', 'Telephone', 'autorises', 'precisee?', 'completer', 'definir',
  'A partir', 'Reseau', 'Equipements?', 'A savoir', 'A voir', 'La Reunion', 'Document legal', 'arretee',
];
// Une chaîne ou un texte JSX contenant l'une de ces formes (les commentaires sont ignorés).
const PATTERN = new RegExp(`(?:['"\`]|>)[^'"\`<>{}]*?\\b(?:${UNACCENTED.join('|')})\\b`);
// `non precisee` est une valeur sentinelle lue par le code, jamais affichée.
const SENTINELS = /'non precisee'/g;

function sources(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'data' ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) && !/\.test(-utils)?\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe('libellés affichés', () => {
  it('nomme en français les commandes et les types de fiches, sans exposer leurs clés', () => {
    // Les identifiants de routes, mots-clés de recherche et données restent libres.
    const literal = /(?:\b(?:label|title|caption|aria-label|placeholder)\s*[:=]\s*['"]|>\s*)(Dashboard|Timeline|Split|Preview|Branding|Live|HOT|HEB|RES|ACT|ITI|EVT|VIS|SRV|Parametres|Etat|Hebergement|Evenement|Activite|Itineraire|Taches)(?=\s*['"<]|\s+et\s)/;
    const offenders = sources(__dirname).flatMap((file) => fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .flatMap((line, i) => !/^\s*(\/\/|\*|\/\*)/.test(line) && literal.test(line)
        ? [`${path.relative(__dirname, file)}:${i + 1} ${line.trim()}`] : []));
    expect(offenders).toEqual([]);
  });

  it('garde les accents (hors commentaires et données de démonstration)', () => {
    const root = __dirname;
    const offenders = sources(root).flatMap((file) => fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((line, index) => ({ line: line.replace(SENTINELS, ''), at: `${path.relative(root, file)}:${index + 1}` }))
      .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && PATTERN.test(line))
      .map(({ line, at }) => `${at} ${line.trim()}`));
    expect(offenders).toEqual([]);
  });
});
