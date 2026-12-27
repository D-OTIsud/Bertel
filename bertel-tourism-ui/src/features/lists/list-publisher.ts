/**
 * Identité publique de l'organisme qui signe une liste (audit 3.11). `null` : inconnue, et alors
 * aucune page, aucun courriel ni aucun PDF n'en invente une (ni nom, ni site, ni région).
 */
import { webHref } from './type-meta';

export interface ListPublisher {
  name: string;
  website: string | null;
  region: string | null;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Un site public http(s), saisi avec ou sans protocole ; tout autre schéma est écarté. */
function publicWebsite(value: string): string | null {
  if (!value) return null;
  try {
    const href = webHref(value);
    const { username, hostname } = new URL(href);
    return !username && hostname.includes('.') ? href : null;
  } catch {
    return null;
  }
}

/** Bloc `publisher` d'une lecture publique, si elle en fournit un. Aucun identifiant n'est repris. */
export function parsePublisher(value: unknown): ListPublisher | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const name = text(row.name);
  if (!name) return null;
  return { name, website: publicWebsite(text(row.website)), region: text(row.region) || null };
}

/** L'organisme connecté ne signe que ses propres listes. */
export function signingPublisher(
  listOrgId: string | null | undefined,
  org: { orgId: string | null; orgName: string | null },
): ListPublisher | null {
  const name = text(org.orgName);
  return listOrgId && listOrgId === org.orgId && name ? { name, website: null, region: null } : null;
}

// Échappement d'une chaîne CSS ; « < » aussi, pour ne jamais refermer la balise de style.
const cssString = (value: string): string =>
  `"${value.replace(/["\\<\n\r\f]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `)}"`;

/** Pied numéroté d'une impression au nom de l'organisme ; sans nom, la règle neutre suffit. */
export function printFooterRule(publisher: ListPublisher | null | undefined): string | null {
  return publisher
    ? `@media print { @page oti { @bottom-center { content: ${cssString(`${publisher.name} · `)} counter(page) ' / ' counter(pages); } } }`
    : null;
}
