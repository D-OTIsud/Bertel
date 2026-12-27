const DRAFT_PREFIX = 'portal-draft:';

const SENT_PREFIX = 'portal-sent:';

/** La saisie EN COURS d'une rubrique — celle qui n'a pas encore été validée. */
const FORM_PREFIX = 'portal-form:';

/** Préfixe des clés du compte, frontière de segment comprise (`u1` ≠ `u10`). */
function accountPrefix(prefix: string, userId: string): string {
  return `${prefix}${userId}:`;
}

export function portalDraftKey(userId: string, objectId: string): string {
  return `${accountPrefix(DRAFT_PREFIX, userId)}${objectId}`;
}

export function portalSentKey(userId: string, objectId: string): string {
  return `${accountPrefix(SENT_PREFIX, userId)}${objectId}`;
}

export function portalFormKey(userId: string, objectId: string): string {
  return `${accountPrefix(FORM_PREFIX, userId)}${objectId}`;
}

function getStore(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readRaw(key: string): string | null {
  const store = getStore();
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

/** Vrai si l'écriture a abouti. Un échec (quota plein, stockage refusé) DOIT remonter :
 *  la saisie redevient volatile, et le taire ramène le problème d'origine, invisible. */
export function writeRaw(key: string, value: string): boolean {
  const store = getStore();
  if (!store) return false;
  try {
    store.setItem(key, value);
    return true;
  } catch {
    // Quota atteint ou stockage refusé. On ne casse surtout pas la saisie en cours —
    // mais l'appelant le dira au partenaire.
    return false;
  }
}

export function removeRaw(key: string): void {
  const store = getStore();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    /* rien à effacer si le stockage est indisponible */
  }
}

/** Vrai si cette fiche porte des modifications enregistrées sur CET appareil, pour CE compte. */
export function hasPortalDraft(userId: string | null, objectId: string): boolean {
  if (!userId) return false;
  return readRaw(portalDraftKey(userId, objectId)) !== null;
}

/**
 * Vrai si CE compte a, sur CET appareil, quelque chose que l'office n'a pas encore reçu :
 * un brouillon validé (`portal-draft:`) ou une saisie en cours (`portal-form:`), TOUTES
 * fiches confondues.
 *
 * Portée ACCOUNT-WIDE, comme `clearAllPortalDrafts` : la déconnexion purge tout le compte,
 * et une question posée sur la seule fiche ouverte laisserait détruire en silence le
 * travail commencé sur les autres. `hasPortalDraft`, lui, reste par fiche — il répond à
 * une autre question (« ce brouillon-ci existe-t-il ? »).
 *
 * `portal-sent:` est délibérément EXCLU : il décrit ce qui est DÉJÀ parti à l'office. Sa
 * perte ne coûte pas une saisie, et retenir quelqu'un pour lui serait crier au loup.
 */
export function hasUnsentPortalWork(userId: string | null): boolean {
  if (!userId) return false;
  const store = getStore();
  if (!store) return false;
  try {
    const prefixes = [accountPrefix(DRAFT_PREFIX, userId), accountPrefix(FORM_PREFIX, userId)];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) return true;
    }
    return false;
  } catch {
    // Stockage indisponible : il n'y a alors rien de gardé, donc rien à perdre.
    return false;
  }
}

/**
 * Efface TOUS les brouillons ET instantanés du compte donné — et rien d'autre.
 *
 * Appelée seulement après une déconnexion RÉUSSIE : tant que le partenaire reste connecté,
 * son travail non envoyé lui appartient encore.
 */
export function clearAllPortalDrafts(userId: string | null): void {
  if (!userId) return;
  const store = getStore();
  if (!store) return;
  try {
    const prefixes = [
      accountPrefix(DRAFT_PREFIX, userId),
      accountPrefix(SENT_PREFIX, userId),
      accountPrefix(FORM_PREFIX, userId),
    ];
    // Collecte AVANT suppression : retirer une clé pendant l'itération décale les index.
    const doomed: string[] = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) doomed.push(key);
    }
    for (const key of doomed) store.removeItem(key);
  } catch {
    // Stockage indisponible : il n'y a alors aucun brouillon à effacer.
  }
}

export function clearPortalDraft(userId: string | null, objectId: string): void {
  if (!userId) return;
  removeRaw(portalDraftKey(userId, objectId));
  // La saisie en cours part avec : « Annuler mes modifications » et un envoi réussi
  // effacent le brouillon, il n'y a plus rien à reprendre dans un formulaire.
  removeRaw(portalFormKey(userId, objectId));
}

// ══════════════════════ Instantané de ce qui a été ENVOYÉ ═══════════════════

/**
 * Ce qui est parti pour UNE rubrique (module), gardé sur cet appareil tant que la fiche en
 * ligne ne le reflète pas. Par rubrique et par envoi : envoyer ensuite d'autres rubriques
 * ne remplace ni la valeur ni la date de celle-ci.
 *
 * Sans lui, un rechargement pendant la vérification remet les valeurs PUBLIÉES dans les
 * champs : le partenaire croit que son envoi s'est perdu, ressaisit de mémoire, puis bute
 * sur le refus « une vérification est déjà en cours ».
 */
export interface PortalSentEntry {
  /** L'envoi qui porte la rubrique ; absent des instantanés antérieurs. */
  submissionId?: string;
  submittedAt: string;
  /** Une ligne lisible par champ, telle qu'envoyée à l'office. */
  lines: string[];
  /** Quand deux rubriques partagent le même module, ne montrer que leur propre résumé. */
  summaries?: Record<string, string>;
  /** La tranche envoyée et la tranche publiée au même instant, sans catalogues. */
  value?: unknown;
  published?: unknown;
}

export type PortalSentSnapshot = Partial<Record<string, PortalSentEntry>>;

function storePortalSent(userId: string, objectId: string, entries: PortalSentSnapshot): boolean {
  const key = portalSentKey(userId, objectId);
  if (Object.keys(entries).length === 0) {
    removeRaw(key);
    return true;
  }
  try {
    return writeRaw(key, JSON.stringify({ modules: entries }));
  } catch {
    return false;
  }
}

/** Ajoute ou remplace les rubriques envoyées ; les autres restent telles quelles. */
export function writePortalSent(userId: string | null, objectId: string, entries: PortalSentSnapshot): boolean {
  if (!userId) return false;
  return storePortalSent(userId, objectId, { ...readPortalSent(userId, objectId), ...entries });
}

/** Oublie les rubriques qui n'ont plus rien à montrer. */
export function dropPortalSent(userId: string | null, objectId: string, modules: string[]): void {
  if (!userId || modules.length === 0) return;
  const entries = { ...readPortalSent(userId, objectId) };
  for (const module of modules) delete entries[module];
  storePortalSent(userId, objectId, entries);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

export function readPortalSent(userId: string | null, objectId: string): PortalSentSnapshot | null {
  if (!userId) return null;
  const raw = readRaw(portalSentKey(userId, objectId));
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const entries: PortalSentSnapshot = Object.create(null);
    if (record.modules && typeof record.modules === 'object' && !Array.isArray(record.modules)) {
      for (const [module, entry] of Object.entries(record.modules as Record<string, unknown>)) {
        const item = entry as Partial<PortalSentEntry> | null;
        if (!item || typeof item.submittedAt !== 'string' || !Number.isFinite(Date.parse(item.submittedAt))) continue;
        const summaries = item.summaries && typeof item.summaries === 'object'
          ? Object.fromEntries(Object.entries(item.summaries).filter(([, text]) => typeof text === 'string'))
          : undefined;
        entries[module] = {
          ...(typeof item.submissionId === 'string' ? { submissionId: item.submissionId } : {}),
          submittedAt: item.submittedAt,
          lines: strings(item.lines),
          ...(summaries ? { summaries } : {}),
          ...(item.value !== undefined ? { value: item.value, published: item.published } : {}),
        };
      }
    } else if (typeof record.submittedAt === 'string' && Number.isFinite(Date.parse(record.submittedAt))
      && record.lines && typeof record.lines === 'object' && !Array.isArray(record.lines)) {
      // Ancien format : une seule date pour toutes les rubriques, et pas de valeur reposable.
      for (const [module, lines] of Object.entries(record.lines as Record<string, unknown>)) {
        entries[module] = { submittedAt: record.submittedAt, lines: strings(lines) };
      }
    }
    return Object.keys(entries).length > 0 ? entries : null;
  } catch {
    // Un instantané illisible ne vaut pas mieux qu'aucun : la rubrique dira seulement
    // « en vérification », sans inventer ce qui a été envoyé.
    return null;
  }
}
