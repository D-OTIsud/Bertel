// Service « Listes & templates d'envoi » — toutes les lectures/écritures passent par les RPC
// api.* DEFINER authorize-once (migration_object_list.sql, manifest L1). Les tables
// object_list / object_list_item ne sont PAS lisibles/écrivables en PostgREST direct
// (RLS + REVOKE anon/authenticated) : ne jamais ajouter de client.from('object_list') ici.
//
// Deux natures de liste :
//   * STATIQUE  — sélection Explorer figée (object_list_item : membres + ordre + notes).
//   * DYNAMIQUE — filtres Explorer sauvegardés (filters jsonb), ré-résolus live à chaque accès.
// La page publique (lien) et l'email consomment api.get_public_list_by_token (publié-only, sans PII).
import { parsePublisher, type ListPublisher } from '@/features/lists/list-publisher';
import { LIST_EMAIL_MAX_PLACES } from '@/emails/list-email-data';
import { getApiClient } from '../lib/supabase';
import { readNullableString, readStrictString as readString } from '../lib/json-read';
import { getServiceAvailability } from './service-availability';
import { API_ERROR_LABELS, mapDatabaseError, readApiErrorMessage } from './api-error';
import { readErrorMessage } from '../lib/db-error-message';
import { listEmailMailbox } from '../lib/list-email-mailbox';
import type { ExplorerFilters, ObjectCard } from '../types/domain';
import { buildBucketRpcFilters, getEffectiveBackendTypesForBucket, getEffectiveSelectedBuckets } from '../utils/facets';

type GenericRecord = Record<string, unknown>;

export type ListKind = 'static' | 'dynamic';
export type ListTemplate = 'carnet' | 'grille' | 'itineraire';
export type ListAccent = 'teal' | 'green' | 'gold' | 'terra';
export type ListStatus = 'draft' | 'sent' | 'shared';
export type ListChannel = 'email' | 'pdf' | 'web';

/** Payload RPC-ready d'une liste dynamique : les filtres Explorer, par bucket. */
export interface ListFilterBuckets {
  buckets: Array<{
    types?: string[];
    filters?: Record<string, unknown>;
    search?: string | null;
  }>;
}

/** Carte objet minimale telle que projetée par api.get_object_cards_batch dans chaque item. */
export interface ListItemCard {
  id: string;
  name: string;
  type: string;
  image: string | null;
  city: string | null;
  description: string | null;
  raw: GenericRecord;
}

export interface ObjectListItem {
  objectId: string;
  position: number;
  noteFr: string | null;
  noteEn: string | null;
  card: ListItemCard | null;
  /** Contacts PUBLICS de l'objet (api.list_item_contacts) : téléphone (repli mobile) + site web. */
  phone: string | null;
  web: string | null;
}

/**
 * Capacités et cycle de vie résolus SERVEUR (17m/226-listes) — identiques sur la carte de grille
 * et le détail. `canEdit` absent du payload RPC (ancien contrat, autre organisation…) DOIT valoir
 * FALSE : `readBool` ci-dessous rend `false` sur `undefined`, jamais un défaut permissif.
 */
export interface ListLifecycle {
  createdBy: string | null;
  creatorName: string | null;
  orgObjectId: string | null;
  lastActivityAt: string | null;
  isArchived: boolean;
  isFeatured: boolean;
  featureRequestedAt: string | null;
  /** Écriture (nom, items, notes, réglages…). Absent ⇒ FALSE — jamais un défaut permissif. */
  canEdit: boolean;
  /** Admin de l'organisation : mettre à la une / retirer sa PROPRE liste directement. */
  canManageFeature: boolean;
  /** Créateur non-admin : proposer sa liste personnelle à la une. */
  canProposeFeature: boolean;
  /** Propriétaire d'une personnelle archivée (ou reprise orpheline) : réactiver explicitement. */
  canRestore: boolean;
  /** Éditeur : modifier les réglages de partage (share_list). Un lecteur utilise ensure_list_share_link. */
  canManageSharing: boolean;
}

/** Résumé pour les grilles (Mes listes / À la une / Archives / Propositions). */
export interface ObjectListCard extends ListLifecycle {
  id: string;
  name: string;
  nameEn: string | null;
  kind: ListKind;
  status: ListStatus;
  /** État réel du lien, indépendant du dernier envoi et du statut éditorial. */
  hasActiveShareLink?: boolean;
  lang: 'fr' | 'en';
  accent: ListAccent;
  recipientLabel: string | null;
  coverUrl: string | null;
  updatedAt: string | null;
  itemCount: number;
  typeBreakdown: Array<{ code: string; n: number }>;
}

/** Détail complet d'une liste (vue composition). */
export interface ObjectListDetail extends ListLifecycle {
  id: string;
  kind: ListKind;
  name: string;
  nameEn: string | null;
  recipientLabel: string | null;
  introFr: string | null;
  introEn: string | null;
  template: ListTemplate;
  accent: ListAccent;
  lang: 'fr' | 'en';
  /** Couverture EXPLICITE (éditable) — permet de revenir au mode automatique (null). */
  coverUrl: string | null;
  /** Couverture RENDUE : `coverUrl` si choisie, sinon le repli serveur (premier lieu illustré).
   *  Ne jamais persister ce repli automatiquement — seul `coverUrl` s'écrit. */
  effectiveCoverUrl: string | null;
  showMap: boolean;
  status: ListStatus;
  filters: ListFilterBuckets | null;
  filtersUrl: string | null;
  shareToken: string | null;
  shareEnabled: boolean;
  shareExpiresAt: string | null;
  updatedAt: string | null;
  resolvedFrom: 'items' | 'filters';
  items: ObjectListItem[];
}

export interface ShareInfo {
  shareToken: string | null;
  shareUrlPath: string | null;
  shareEnabled: boolean;
  shareExpiresAt: string | null;
}

/** Vue publique d'une liste (lien partagé) — objets publiés uniquement, sans PII destinataire. */
export interface PublicList {
  name: string;
  nameEn: string | null;
  introFr: string | null;
  introEn: string | null;
  template: ListTemplate;
  accent: ListAccent;
  lang: 'fr' | 'en';
  coverUrl: string | null;
  showMap: boolean;
  items: ObjectListItem[];
  /** Identité publique de l'organisme, si la lecture en fournit une ; jamais son identifiant. */
  publisher?: ListPublisher | null;
}

/** Patch partiel des métadonnées éditables d'une liste. */
export interface ListPatch {
  name?: string;
  name_en?: string | null;
  recipient_label?: string | null;
  intro_fr?: string | null;
  intro_en?: string | null;
  template?: ListTemplate;
  accent?: ListAccent;
  lang?: 'fr' | 'en';
  cover_url?: string | null;
  show_map?: boolean;
  status?: ListStatus;
}

/** Item à persister via set_list_items (liste statique). */
export interface ListItemInput {
  object_id: string;
  position: number;
  note_fr?: string | null;
  note_en?: string | null;
}

// ---------- helpers de lecture ----------
function readNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
function readBool(value: unknown): boolean {
  return value === true;
}
function asRecord(value: unknown): GenericRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as GenericRecord) : null;
}

function parseItemCard(value: unknown): ListItemCard | null {
  const card = asRecord(value);
  if (!card) return null;
  const location = asRecord(card.location);
  return {
    id: readString(card.id),
    name: readString(card.name),
    type: readString(card.type),
    image: readNullableString(card.image),
    city: location ? readNullableString(location.city) : null,
    description: readNullableString(card.description),
    raw: card,
  };
}

function parseItem(row: GenericRecord): ObjectListItem {
  const contacts = asRecord(row.contacts);
  return {
    objectId: readString(row.object_id),
    position: readNumber(row.position),
    noteFr: readNullableString(row.note_fr),
    noteEn: readNullableString(row.note_en),
    card: parseItemCard(row.card),
    phone: contacts ? readNullableString(contacts.phone) : null,
    web: contacts ? readNullableString(contacts.web) : null,
  };
}

/** Lifecycle/capacités communs carte+détail — un champ absent (ancien payload) reste `false`/`null`. */
function parseLifecycle(row: GenericRecord): ListLifecycle {
  return {
    createdBy: readNullableString(row.created_by),
    creatorName: readNullableString(row.creator_name),
    orgObjectId: readNullableString(row.org_object_id),
    lastActivityAt: readNullableString(row.last_activity_at),
    isArchived: readBool(row.is_archived),
    isFeatured: readBool(row.is_featured),
    featureRequestedAt: readNullableString(row.feature_requested_at),
    canEdit: readBool(row.can_edit),
    canManageFeature: readBool(row.can_manage_feature),
    canProposeFeature: readBool(row.can_propose_feature),
    canRestore: readBool(row.can_restore),
    canManageSharing: readBool(row.can_manage_sharing),
  };
}

export function parseListCard(row: GenericRecord): ObjectListCard {
  const breakdown = Array.isArray(row.type_breakdown) ? row.type_breakdown : [];
  return {
    ...parseLifecycle(row),
    id: readString(row.id),
    name: readString(row.name),
    nameEn: readNullableString(row.name_en),
    kind: (readString(row.kind, 'static') as ListKind),
    status: (readString(row.status, 'draft') as ListStatus),
    hasActiveShareLink: typeof row.has_active_share_link === 'boolean'
      ? row.has_active_share_link
      : row.status === 'shared',
    lang: (readString(row.lang, 'fr') as 'fr' | 'en'),
    accent: (readString(row.accent, 'teal') as ListAccent),
    recipientLabel: readNullableString(row.recipient_label),
    coverUrl: readNullableString(row.cover_url),
    updatedAt: readNullableString(row.updated_at),
    itemCount: readNumber(row.item_count),
    typeBreakdown: breakdown
      .map((b) => asRecord(b))
      .filter((b): b is GenericRecord => b !== null)
      .map((b) => ({ code: readString(b.code), n: readNumber(b.n) })),
  };
}

export function parseListDetail(row: GenericRecord): ObjectListDetail {
  const items = Array.isArray(row.items) ? row.items : [];
  const filters = asRecord(row.filters);
  const coverUrl = readNullableString(row.cover_url);
  return {
    ...parseLifecycle(row),
    id: readString(row.id),
    kind: (readString(row.kind, 'static') as ListKind),
    name: readString(row.name),
    nameEn: readNullableString(row.name_en),
    recipientLabel: readNullableString(row.recipient_label),
    introFr: readNullableString(row.intro_fr),
    introEn: readNullableString(row.intro_en),
    template: (readString(row.template, 'carnet') as ListTemplate),
    accent: (readString(row.accent, 'teal') as ListAccent),
    lang: (readString(row.lang, 'fr') as 'fr' | 'en'),
    coverUrl,
    // Repli si le serveur omet encore `effective_cover_url` (ancien payload) : la couverture
    // explicite reste le meilleur repli connu — jamais un calcul client du "premier lieu illustré".
    effectiveCoverUrl: readNullableString(row.effective_cover_url) ?? coverUrl,
    showMap: readBool(row.show_map),
    status: (readString(row.status, 'draft') as ListStatus),
    filters: filters ? (filters as unknown as ListFilterBuckets) : null,
    filtersUrl: readNullableString(row.filters_url),
    shareToken: readNullableString(row.share_token),
    shareEnabled: readBool(row.share_enabled),
    shareExpiresAt: readNullableString(row.share_expires_at),
    updatedAt: readNullableString(row.updated_at),
    resolvedFrom: (readString(row.resolved_from, 'items') as 'items' | 'filters'),
    items: items
      .map((it) => asRecord(it))
      .filter((it): it is GenericRecord => it !== null)
      .map(parseItem),
  };
}

/**
 * Clés React Query PARTAGÉES entre `ListsManageView` et `ListComposeView` — une seule
 * définition garantit que les deux vues invalident/écrivent EXACTEMENT la même entrée de cache.
 * Les trois grilles ET le détail incluent `orgId` et `userId` : elles portent des capacités et
 * des listes PERSONNELLES propres à l'appelant, jamais seulement à son organisation. Sans
 * `userId`, deux membres de la même ORG partageraient la grille/les capacités du premier arrivé
 * dans le cache mémoire du même onglet ; `Providers.buster` ne gouverne que la réhydratation du
 * cache PERSISTÉ au chargement, pas les entrées déjà en mémoire pendant la session (§listes
 * 2026-09-07, revue architecte).
 */
export const listsQueryKeys = {
  myLists: (orgId: string | null, userId: string | null) => ['my-lists', orgId, userId] as const,
  featured: (orgId: string | null, userId: string | null) => ['featured-lists', orgId, userId] as const,
  proposals: (orgId: string | null, userId: string | null) => ['list-proposals', orgId, userId] as const,
  detail: (listId: string, userId: string | null, orgId: string | null) => ['list', listId, userId, orgId] as const,
};

function requireApiClient() {
  const client = getApiClient();
  if (!client) {
    throw new Error('Supabase non configuré.');
  }
  return client;
}

// ---------- lectures ----------
export async function listMyLists(): Promise<ObjectListCard[]> {
  const client = getApiClient();
  if (!client) return [];
  const { data, error } = await client.schema('api').rpc('list_my_lists');
  if (error) throw mapDatabaseError(error, 'Chargement des listes impossible.');
  return Array.isArray(data) ? data.map((row) => parseListCard(row as GenericRecord)) : [];
}

export async function getList(listId: string): Promise<ObjectListDetail | null> {
  const client = requireApiClient();
  const { data, error } = await client.schema('api').rpc('get_list', { p_list_id: listId });
  if (error) throw mapDatabaseError(error, 'Liste introuvable.');
  const row = asRecord(data);
  return row ? parseListDetail(row) : null;
}

/** Listes à la une de l'organisation active (api.list_featured_lists) — visibles à tous ses membres. */
export async function listFeaturedLists(): Promise<ObjectListCard[]> {
  const client = getApiClient();
  if (!client) return [];
  const { data, error } = await client.schema('api').rpc('list_featured_lists');
  if (error) throw mapDatabaseError(error, 'Chargement des listes à la une impossible.');
  return Array.isArray(data) ? data.map((row) => parseListCard(row as GenericRecord)) : [];
}

/**
 * Propositions en attente de l'organisation active (api.list_list_proposals) — réservé côté
 * serveur aux admins (rang >= 30 ou superuser) ; l'appelant ne doit l'invoquer QUE pour un admin
 * (cf. `isListsAdmin`), sans quoi le RPC renverra un ensemble vide ou une erreur d'autorisation.
 */
export async function listListProposals(): Promise<ObjectListCard[]> {
  const client = getApiClient();
  if (!client) return [];
  const { data, error } = await client.schema('api').rpc('list_list_proposals');
  if (error) throw mapDatabaseError(error, 'Chargement des propositions impossible.');
  return Array.isArray(data) ? data.map((row) => parseListCard(row as GenericRecord)) : [];
}

// ---------- créations ----------
/** Crée une liste STATIQUE à partir d'une sélection Explorer (ids d'objets figés). */
export async function createListFromSelection(name: string, objectIds: string[]): Promise<string> {
  const client = requireApiClient();
  const { data, error } = await client.schema('api').rpc('create_list', {
    p_kind: 'static',
    p_name: name,
    p_from_object_ids: objectIds,
    p_filters: null,
    p_filters_url: null,
  });
  if (error) throw mapDatabaseError(error, 'Création de la liste impossible.');
  if (typeof data !== 'string') throw new Error('Réponse RPC sans id.');
  return data;
}

/**
 * Sérialise les filtres Explorer courants en payload de résolution (une entrée par bucket
 * sélectionné, dans la MÊME forme {types, filters, search} que le moteur DB api.get_filtered_object_ids
 * — cf. l'assemblage per-bucket de rpc.ts). Un bucket sans type effectif est ignoré.
 */
export function buildDynamicListFilters(filters: ExplorerFilters): ListFilterBuckets {
  const search = filters.common.search || null;
  const buckets = getEffectiveSelectedBuckets(filters.selectedBuckets)
    .map((bucket) => {
      const types = getEffectiveBackendTypesForBucket(filters, bucket);
      if (types.length === 0) return null;
      return {
        types: types as unknown as string[],
        filters: buildBucketRpcFilters(filters, bucket) as Record<string, unknown>,
        search,
      };
    })
    .filter((b): b is NonNullable<typeof b> => b !== null);
  return { buckets };
}

/**
 * Item de liste construit depuis une carte Explorer déjà chargée (palette d'ajout de la
 * composition) : l'objet ajouté est enrichi immédiatement (image, description, ville, coords
 * via raw.location) sans re-fetch. Les contacts publics (phone/web) ne sont PAS dans la carte
 * (api.list_item_contacts est service-role-only) : ils arrivent au round-trip set_list_items.
 */
export function listItemFromObjectCard(card: ObjectCard, position: number): ObjectListItem {
  return {
    objectId: card.id,
    position,
    noteFr: null,
    noteEn: null,
    card: {
      id: card.id,
      name: card.name,
      type: card.type,
      image: card.image ?? null,
      city: card.location?.city ?? null,
      description: card.description ?? null,
      raw: card as unknown as GenericRecord,
    },
    phone: null,
    web: null,
  };
}

/**
 * Adopte l'enrichissement serveur (carte + contacts) par objectId en préservant l'état local
 * d'édition : appartenance, ordre et notes restent ceux du client (une frappe ou un ajout en
 * vol pendant le round-trip n'est jamais écrasé — même classe de piège que §138 hydratedListId).
 */
export interface MergeEnrichedListItemsResult {
  items: ObjectListItem[];
  /** Ids ENVOYÉS au serveur mais absents du résultat — rejetés (ex. brouillon exclu côté SQL),
   *  jamais persistés, retirés de `items`. Distinct d'un ajout local survenu APRÈS l'envoi (lui
   *  aussi absent de `fresh`, mais absent aussi de `sent` — donc conservé). */
  rejectedIds: string[];
}

export function mergeEnrichedListItems(
  local: ObjectListItem[],
  fresh: ObjectListItem[],
  sent: ObjectListItem[],
): MergeEnrichedListItemsResult {
  const freshById = new Map(fresh.map((it) => [it.objectId, it]));
  const sentIds = new Set(sent.map((it) => it.objectId));
  const rejectedIds: string[] = [];
  const items = local.reduce<ObjectListItem[]>((acc, it) => {
    const enriched = freshById.get(it.objectId);
    if (enriched) {
      acc.push({ ...it, card: enriched.card, phone: enriched.phone, web: enriched.web });
    } else if (sentIds.has(it.objectId)) {
      rejectedIds.push(it.objectId);
    } else {
      acc.push(it);
    }
    return acc;
  }, []);
  return { items, rejectedIds };
}

/** Réordonnancement immuable d'un item (drag & drop de la composition). Indices hors bornes = no-op. */
export function moveListItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Crée une liste DYNAMIQUE à partir des filtres Explorer courants (re-résolus à chaque accès). */
export async function createDynamicList(
  name: string,
  filters: ListFilterBuckets,
  filtersUrl: string | null,
): Promise<string> {
  const client = requireApiClient();
  const { data, error } = await client.schema('api').rpc('create_list', {
    p_kind: 'dynamic',
    p_name: name,
    p_from_object_ids: null,
    p_filters: filters,
    p_filters_url: filtersUrl,
  });
  if (error) throw mapDatabaseError(error, 'Création de la liste dynamique impossible.');
  if (typeof data !== 'string') throw new Error('Réponse RPC sans id.');
  return data;
}

export interface ListWriteOptions { signal?: AbortSignal }
async function withListWriteSignal<T>(request: PromiseLike<T> & { abortSignal(signal: AbortSignal): PromiseLike<T> }, options?: ListWriteOptions): Promise<T> {
  // The SDK may await Auth before calling fetch. Carry the captured authority
  // signal all the way to native fetch, where an already-aborted request cannot
  // be admitted under the next identity's token.
  if (options?.signal?.aborted) throw new DOMException('Obsolete list write scope', 'AbortError');
  const response = await (options?.signal ? request.abortSignal(options.signal) : request);
  if (options?.signal?.aborted) throw new DOMException('Obsolete list write scope', 'AbortError');
  return response;
}

// ---------- mises à jour ----------
export async function updateList(listId: string, patch: ListPatch, options?: ListWriteOptions): Promise<ObjectListDetail | null> {
  const client = requireApiClient();
  const { data, error } = await withListWriteSignal(client.schema('api').rpc('update_list', { p_list_id: listId, p_patch: patch }), options);
  if (error) throw mapDatabaseError(error, 'Mise à jour impossible.');
  const row = asRecord(data);
  return row ? parseListDetail(row) : null;
}

export const LIST_CHANGED_MESSAGE = 'La sélection a changé ailleurs. Conservez vos modifications et rechargez la liste pour les comparer.';

function expectedRows(items: ObjectListItem[]) {
  return items.map(({ objectId, noteFr, noteEn }) => [objectId, noteFr || null, noteEn || null]);
}

function checkedListError(error: { message: string; code?: string }, fallback: string) {
  if (error.message === 'LIST_ITEMS_CONFLICT') return new Error(LIST_CHANGED_MESSAGE);
  if (error.message === 'LIST_ITEMS_INCOMPLETE') {
    return new Error('Un ou plusieurs lieux ne sont plus disponibles. Vérifiez la sélection avant de réessayer.');
  }
  if (error.code === 'PGRST202' || error.code === '42883') {
    return new Error('La vérification de la liste est indisponible. Gardez cette page ouverte et réessayez plus tard.');
  }
  return mapDatabaseError(error, fallback);
}

export async function setListItems(listId: string, items: ListItemInput[], options: ListWriteOptions & { expectedItems: ObjectListItem[] }): Promise<ObjectListDetail | null> {
  const client = requireApiClient();
  const { data, error } = await withListWriteSignal(client.schema('api').rpc('set_list_items_checked', {
    p_list_id: listId, p_items: items, p_expected_items: expectedRows(options.expectedItems),
  }), options);
  if (error) throw checkedListError(error, 'Enregistrement des lieux impossible.');
  const row = asRecord(data);
  return row && Array.isArray(row.items) ? parseListDetail(row) : null;
}

// ---------- cycle de vie / mise à la une ----------
/** Le créateur propose sa liste personnelle à la une de son organisation ; idempotent si déjà en attente. */
export async function requestListFeature(listId: string, options?: ListWriteOptions): Promise<ObjectListDetail | null> {
  const client = requireApiClient();
  const { data, error } = await withListWriteSignal(client.schema('api').rpc('request_list_feature', { p_list_id: listId }), options);
  if (error) throw mapDatabaseError(error, 'Proposition à la une impossible.');
  const row = asRecord(data);
  return row ? parseListDetail(row) : null;
}

/**
 * Admin : accepte (met à la une) ou refuse une proposition de SON organisation. Le détail rendu
 * peut être `null` si l'appelant perd l'accès en lecture après un refus (normal — l'appelant
 * n'était lecteur que via la proposition) : l'écran doit alors revenir à la grille.
 */
export async function reviewListFeature(listId: string, accept: boolean, options?: ListWriteOptions): Promise<ObjectListDetail | null> {
  const client = requireApiClient();
  const { data, error } = await withListWriteSignal(client
    .schema('api')
    .rpc('review_list_feature', { p_list_id: listId, p_accept: accept }), options);
  if (error) throw mapDatabaseError(error, 'Traitement de la proposition impossible.');
  const row = asRecord(data);
  return row ? parseListDetail(row) : null;
}

/**
 * Admin : met directement sa propre liste à la une, ou retire une liste à la une de son
 * organisation. Peut rendre `null` si l'appelant perd l'accès (retrait d'une liste dont il
 * n'était ni créateur ni membre lecteur au sens personnel).
 */
export async function setListFeatured(listId: string, featured: boolean, options?: ListWriteOptions): Promise<ObjectListDetail | null> {
  const client = requireApiClient();
  const { data, error } = await withListWriteSignal(client
    .schema('api')
    .rpc('set_list_featured', { p_list_id: listId, p_featured: featured }), options);
  if (error) throw mapDatabaseError(error, 'Mise à la une impossible.');
  const row = asRecord(data);
  return row ? parseListDetail(row) : null;
}

/** Propriétaire d'une personnelle archivée (ou reprise orpheline) : réactivation explicite, idempotente sur une active. */
export async function restoreList(listId: string, options?: ListWriteOptions): Promise<ObjectListDetail | null> {
  const client = requireApiClient();
  const { data, error } = await withListWriteSignal(client.schema('api').rpc('restore_list', { p_list_id: listId }), options);
  if (error) throw mapDatabaseError(error, 'Restauration impossible.');
  const row = asRecord(data);
  return row ? parseListDetail(row) : null;
}

/**
 * Copie indépendante d'une liste utilisable (propriétaire, ou membre pour une liste à la une) :
 * nouveau propriétaire, jamais à la une/proposée, sans token ni destinataire hérités. Renvoie le
 * nouvel id (même contrat que `create_list`).
 */
export async function duplicateList(listId: string, options?: ListWriteOptions & { expectedItems?: ObjectListItem[] }): Promise<string> {
  const client = requireApiClient();
  const api = client.schema('api');
  const request = options?.expectedItems
    ? api.rpc('duplicate_list_checked', { p_list_id: listId, p_expected_items: expectedRows(options.expectedItems) })
    : api.rpc('duplicate_list', { p_list_id: listId });
  const { data, error } = await withListWriteSignal(request, options);
  if (error) throw checkedListError(error, 'Duplication impossible.');
  if (typeof data !== 'string') throw new Error('Réponse RPC sans id.');
  return data;
}

/**
 * Lecture PUBLIQUE par token (lien partagé) via api.get_public_list_by_token (anon).
 * Objets publiés uniquement, sans PII destinataire. Renvoie null si token invalide/expiré/désactivé.
 */
export async function getPublicList(token: string): Promise<PublicList | null> {
  const client = getApiClient();
  if (!client) return null;
  const { data, error } = await client.schema('api').rpc('get_public_list_by_token', { p_token: token });
  if (error) throw mapDatabaseError(error, 'Liste indisponible.');
  const row = asRecord(data);
  if (!row) return null;
  const items = Array.isArray(row.items) ? row.items : [];
  return {
    name: readString(row.name),
    nameEn: readNullableString(row.name_en),
    introFr: readNullableString(row.intro_fr),
    introEn: readNullableString(row.intro_en),
    template: (readString(row.template, 'carnet') as ListTemplate),
    accent: (readString(row.accent, 'teal') as ListAccent),
    lang: (readString(row.lang, 'fr') as 'fr' | 'en'),
    coverUrl: readNullableString(row.cover_url),
    showMap: readBool(row.show_map),
    items: items
      .map((it) => asRecord(it))
      .filter((it): it is GenericRecord => it !== null)
      .map(parseItem),
    publisher: parsePublisher(row.publisher),
  };
}

export async function deleteList(listId: string, options?: ListWriteOptions): Promise<void> {
  const client = requireApiClient();
  const { error } = await withListWriteSignal(client.schema('api').rpc('delete_list', { p_list_id: listId }), options);
  if (error) throw mapDatabaseError(error, 'Suppression impossible.');
}

// ---------- envoi e-mail ----------
/** Résultat d'un envoi accepté par le relais SMTP : `trackingUpdated` distingue l'e-mail
 * effectivement parti (toujours vrai ici) du marquage `sent` en base, qui peut échouer sans
 * jamais justifier un nouvel envoi (cf. ListComposeView.handleSend). */
export interface SendListEmailResult {
  trackingUpdated: boolean;
}

export const LIST_EMAIL_UNKNOWN_MESSAGE =
  "Résultat de l'envoi inconnu. Il a peut-être été transmis. Vérifiez avant de lancer un nouvel envoi.";
export const LIST_EMAIL_RESEND_CONFIRMATION =
  "L'envoi précédent a peut-être été transmis. Envoyer de nouveau peut créer un doublon. Continuer ?";
export const LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE =
  "L'envoi est momentanément indisponible. Réessayez dans un instant.";
export class ListEmailUnknownError extends Error {
  readonly operationIds: string[];
  readonly operationId: string;
  constructor(operations: string | string[]) {
    super(LIST_EMAIL_UNKNOWN_MESSAGE);
    this.name = 'ListEmailUnknownError';
    this.operationIds = [...new Set(typeof operations === 'string' ? [operations] : operations)];
    this.operationId = this.operationIds[0] ?? '';
  }
}
function listEmailQuotaDelay(seconds: number): string {
  const unit = seconds < 60 ? 1 : seconds < 3600 ? 60 : 3600;
  const value = Math.ceil(seconds / unit);
  const label = unit === 1 ? 'seconde' : unit === 60 ? 'minute' : 'heure';
  return `${value} ${label}${value > 1 ? 's' : ''}`;
}
/** Certain refusal before SMTP. Only a new explicit gesture may try again. */
export class ListEmailQuotaError extends Error {
  readonly outcome = 'not_sent' as const;
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super(`Limite d’envoi atteinte. Réessayez dans ${listEmailQuotaDelay(retryAfterSeconds)}`);
    this.name = 'ListEmailQuotaError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
/** What the agent actually reviewed in the editor at the click: list language,
 * title, intro and (static lists only) the ordered selection with the note in
 * that language. Resolved with the same FR fallbacks as the e-mail renderer. */
export interface ListEmailReviewedVersion {
  lang: 'fr' | 'en';
  name: string;
  intro: string | null;
  items: Array<{ objectId: string; note: string | null }> | null;
  /** Dynamic lists: the first places the preview shows, the ones the e-mail carries. */
  places?: Array<{ objectId: string; name: string }>;
}
export const LIST_EMAIL_PLACES_LABEL = 'Premiers lieux de l’e-mail';
export interface ListEmailReviewDifference {
  /** Item name when the difference concerns a note, `null` for list fields. */
  objectId: string | null;
  label: string;
  reviewed: string | null;
  saved: string | null;
}
export const LIST_EMAIL_REVIEW_CHANGED_MESSAGE = 'Envoi suspendu. Aucun e-mail n’a été envoyé.';
/** Certain refusal before any link or transmission: the saved text differs from
 * the reviewed one. Only an explicit reread then a new gesture may send. */
export class ListEmailReviewChangedError extends Error {
  readonly outcome = 'not_sent' as const;
  readonly differences: ListEmailReviewDifference[];
  readonly onlyNotes: boolean;
  /** A dynamic list whose first places are no longer the previewed ones. */
  readonly placesChanged: boolean;
  constructor(differences: ListEmailReviewDifference[]) {
    super(LIST_EMAIL_REVIEW_CHANGED_MESSAGE);
    this.name = 'ListEmailReviewChangedError';
    this.differences = differences;
    this.placesChanged = differences.some((difference) => difference.label === LIST_EMAIL_PLACES_LABEL);
    this.onlyNotes = differences.length > 0 && differences.every((difference) => difference.objectId !== null);
  }
}
/** Same resolution as `/api/lists/send`: EN title falls back to FR title, EN intro to FR intro. */
export function listEmailReviewedVersion(
  saved: Pick<ObjectListDetail, 'kind' | 'lang' | 'name' | 'introFr'>,
  draft: { name: string; intro: string; items: ObjectListItem[] },
): ListEmailReviewedVersion {
  const lang = saved.lang === 'en' ? 'en' : 'fr';
  return {
    lang,
    name: lang === 'en' ? (draft.name || saved.name) : draft.name,
    intro: (lang === 'en' ? draft.intro || saved.introFr : draft.intro) || null,
    ...(saved.kind === 'dynamic'
      // A dynamic list is re-resolved on each read: the witness names the places the e-mail shows.
      ? { items: null, places: draft.items.slice(0, LIST_EMAIL_MAX_PLACES)
        .map((item) => ({ objectId: item.objectId, name: item.card?.name ?? '' })) }
      : { items: draft.items.map((item) => ({
        objectId: item.objectId, note: (lang === 'en' ? item.noteEn : item.noteFr) || null,
      })) }),
  };
}
function cloneReviewed(value: ListEmailReviewedVersion | undefined) {
  if (!value) return undefined;
  return Object.freeze({ lang: value.lang, name: value.name, intro: value.intro,
    items: value.items ? value.items.map((item) => Object.freeze({ object_id: item.objectId, note: item.note })) : null,
    ...(value.places ? { places: Object.freeze(value.places.map((place) => place.objectId)) } : {}) });
}
const reviewText = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
function reviewDifferences(saved: GenericRecord | null, reviewed: ListEmailReviewedVersion | undefined): ListEmailReviewDifference[] {
  const differences: ListEmailReviewDifference[] = [];
  if (!saved || !reviewed) return differences;
  if (saved.lang === 'fr' || saved.lang === 'en') {
    const label = (lang: string) => (lang === 'en' ? 'Anglais' : 'Français');
    differences.push({ objectId: null, label: 'Langue de la liste', reviewed: label(reviewed.lang), saved: label(saved.lang) });
  }
  if (typeof saved.name === 'string') differences.push({ objectId: null, label: 'Titre', reviewed: reviewed.name || null, saved: reviewText(saved.name) });
  if ('intro' in saved) differences.push({ objectId: null, label: "Mot d'introduction", reviewed: reviewed.intro, saved: reviewText(saved.intro) });
  if (Array.isArray(saved.places)) {
    const names = (places: Array<string | null>) => places.map((name) => name || 'Lieu sans nom').join('\n') || null;
    differences.push({ objectId: null, label: LIST_EMAIL_PLACES_LABEL,
      reviewed: names((reviewed.places ?? []).map((place) => place.name)),
      saved: names(saved.places.map((place) => reviewText(asRecord(place)?.name))) });
  }
  const items = Array.isArray(saved.items) ? saved.items : [];
  const reviewedById = new Map(reviewed.items?.map(item => [item.objectId, item]));
  for (const raw of items) {
    const row = asRecord(raw);
    const objectId = typeof row?.object_id === 'string' ? row.object_id : null;
    const reviewedItem = objectId ? reviewedById.get(objectId) : undefined;
    if (!row || !objectId || !reviewedItem) continue;
    differences.push({ objectId, label: reviewText(row.name) ?? 'Lieu sans nom', reviewed: reviewedItem.note, saved: reviewText(row.note) });
  }
  return differences;
}
export interface ListEmailGenerationContext {
  generations: Readonly<Record<string, string>>;
}
export interface SendListEmailIntent {
  operationId: string;
  expectedObjectIds?: string[];
  /** Captured synchronously at the click, never replaced by a flush or reload result. */
  reviewed?: ListEmailReviewedVersion;
  /** Snapshot loaded with the view and copied synchronously at the gesture. */
  context: ListEmailGenerationContext;
  confirmResend?: boolean;
  confirmedPreviousOperationId?: string;
  confirmedPreviousOperationIds?: string[];
  isCurrent?: () => boolean;
  signal?: AbortSignal;
  expectedUserId?: string | null;
}
const mailUuid = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const mailProof = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const mailGeneration = (value: unknown): value is string => typeof value === 'string'
  && /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n;
function generationSnapshot(value: ListEmailGenerationContext | undefined): ListEmailGenerationContext {
  const input = value && asRecord(value.generations);
  if (!input || !Object.entries(input).every(([key, generation]) => mailProof(key) && mailGeneration(generation))) {
    throw new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
  }
  return { generations: Object.freeze({ ...input } as Record<string, string>) };
}
interface MailScope { isCurrent?: () => boolean; signal?: AbortSignal; expectedUserId?: string | null }
function assertMailScope(scope?: MailScope) {
  if (scope?.signal?.aborted || scope?.isCurrent?.() === false) throw new DOMException('Obsolete list-mail scope', 'AbortError');
}
async function mailSession(scope?: MailScope) {
  assertMailScope(scope);
  const client = getApiClient();
  if (!client) throw new Error('Supabase non configuré.');
  const { data } = await client.auth.getSession();
  assertMailScope(scope);
  if (!data.session?.access_token) throw new Error('Session expirée — reconnectez-vous.');
  if (scope?.expectedUserId !== undefined && data.session.user?.id !== scope.expectedUserId) {
    throw new DOMException('Obsolete list-mail scope', 'AbortError');
  }
  return data.session;
}
async function mailJson(response: Response): Promise<GenericRecord | null> {
  return asRecord(await response.json().catch(() => null));
}
/** Only a complete refusal bound to this operation proves that nothing was sent. */
function mailQuotaRefusal(response: Response, body: GenericRecord | null, operationId: string): ListEmailQuotaError | null {
  const wait = body?.retryAfterSeconds;
  return response.status === 429 && body?.error === 'email_quota_exceeded' && body.outcome === 'not_sent'
    && body.operationId === operationId && typeof wait === 'number' && Number.isSafeInteger(wait) && wait >= 1
    ? new ListEmailQuotaError(wait) : null;
}
function mailRefusal(response: Response, body: GenericRecord | null, operationId: string, mayHaveEffect: boolean, reviewed?: ListEmailReviewedVersion): Error {
  const j = body ?? {};
  if (response.status === 409 && j.error === 'list_review_changed' && operationId && j.operationId === operationId && j.outcome === 'not_sent') {
    return new ListEmailReviewChangedError(reviewDifferences(asRecord(j.saved), reviewed));
  }
  if (response.status === 409 && j.error === 'email_delivery_unknown') {
    const ids = Array.isArray(j.operationIds) ? j.operationIds.filter(mailUuid) : mailUuid(j.operationId) ? [j.operationId] : [];
    return new ListEmailUnknownError(ids);
  }
  if (response.status === 503 && j.error === 'email_protection_unavailable') return new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
  if (response.status === 409 && j.error === 'email_context_stale') return new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
  if (response.status === 409 && j.error === 'list_items_changed' && j.operationId === operationId && j.outcome === 'not_sent') {
    return new Error(LIST_CHANGED_MESSAGE);
  }
  if (response.status === 503 && ['smtp_not_configured', 'smtp_unavailable', 'app_origin_unavailable'].includes(String(j.error))) {
    return new Error("L'envoi d'e-mail n'est pas encore configuré (SMTP).");
  }
  const certain: Record<number, readonly string[]> = {
    400: ['bad_json', 'bad_request', 'missing_list', 'invalid_email'], 401: ['unauthenticated'],
    403: ['forbidden', 'sandbox_external_effects_disabled'], 404: ['not_found'],
    409: ['bad_request'], 500: ['server_misconfigured', 'share_failed'], 502: ['send_failed'],
  };
  if (typeof j.error === 'string' && certain[response.status]?.includes(j.error)) {
    const friendly = typeof j.detail === 'string' ? shareLinkFriendlyMessage(j.detail) : null;
    return new Error(friendly ?? readApiErrorMessage(j, response.status));
  }
  return mayHaveEffect ? new ListEmailUnknownError(operationId) : new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
}

/** Read-only, authorized context load before a gesture. It never creates a permit. */
export async function getListEmailContext(listId: string, scope?: MailScope): Promise<ListEmailGenerationContext> {
  const session = await mailSession(scope);
  let response: Response;
  try { response = await fetch('/api/lists/send', { method: 'POST', cache: 'no-store', signal: scope?.signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ phase: 'context', listId }) }); }
  catch { assertMailScope(scope); throw new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE); }
  const body = await mailJson(response); assertMailScope(scope);
  if (!response.ok) throw mailRefusal(response, body, '', false);
  if (body?.ok !== true || body.phase !== 'context' || body.listId !== listId || typeof body.userId !== 'string'
    || (session.user?.id && body.userId !== session.user.id)) throw new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
  return generationSnapshot({ generations: body.generations as Record<string, string> });
}

/** No generation reload/retry belongs to this gesture. Prepare acknowledges a
 * permit, dispatch can only consume it, ACK proves receipt of an accepted result. */
export async function sendListByEmail(listId: string, toEmail: string, intent?: SendListEmailIntent): Promise<SendListEmailResult> {
  const context = generationSnapshot(intent?.context); // clone BEFORE the first await
  const expectedObjectIds = intent?.expectedObjectIds?.slice();
  const reviewedInput = intent?.reviewed && { ...intent.reviewed, items: intent.reviewed.items?.map((item) => ({ ...item })) ?? null,
    places: intent.reviewed.places?.map((place) => ({ ...place })) };
  const reviewed = cloneReviewed(reviewedInput);
  const recipient = listEmailMailbox(toEmail);
  if (!recipient) throw new Error(API_ERROR_LABELS.invalid_email);
  const operationId = intent?.operationId ?? crypto.randomUUID();
  const parents = [...new Set([...(intent?.confirmedPreviousOperationIds ?? []),
    ...(intent?.confirmedPreviousOperationId ? [intent.confirmedPreviousOperationId] : [])])];
  const confirmResend = intent?.confirmResend === true || parents.length > 0;
  assertMailScope(intent);
  const availability = await getServiceAvailability({ force: true }); assertMailScope(intent);
  if (!availability.email) throw new Error("L'envoi d'e-mail n'est pas encore configuré (SMTP).");
  const session = await mailSession(intent);
  let recipientHash: string;
  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(recipient));
    recipientHash = [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch { assertMailScope(intent); throw new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE); }
  assertMailScope(intent);
  const expectedGeneration = context.generations[recipientHash] ?? '0';
  const post = (body: GenericRecord) => fetch('/api/lists/send', { method: 'POST', cache: 'no-store',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}`, 'Idempotency-Key': operationId },
    body: JSON.stringify({ listId, ...body }), signal: intent?.signal });
  let prepare: Response;
  try { prepare = await post({ phase: 'prepare', toEmail: recipient, expectedObjectIds, reviewed, expectedGeneration, confirmResend, confirmedPreviousOperationIds: parents }); }
  catch { assertMailScope(intent); throw new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE); }
  let result = await mailJson(prepare); assertMailScope(intent);
  if (!prepare.ok) throw mailRefusal(prepare, result, operationId, false, reviewedInput);
  const accepted = (body: GenericRecord | null) => body?.ok === true && body.phase === 'accepted'
    && body.operationId === operationId && mailProof(body.resultToken);
  if (!accepted(result)) {
    if (result?.ok !== true || result.phase !== 'prepared' || result.operationId !== operationId || !mailUuid(result.dispatchToken)) {
      throw new Error(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
    }
    let dispatch: Response;
    assertMailScope(intent);
    try { dispatch = await post({ phase: 'dispatch', toEmail: recipient, expectedObjectIds, reviewed, dispatchToken: result.dispatchToken }); }
    catch { assertMailScope(intent); throw new ListEmailUnknownError(operationId); }
    result = await mailJson(dispatch); assertMailScope(intent);
    if (!dispatch.ok) throw mailQuotaRefusal(dispatch, result, operationId) ?? mailRefusal(dispatch, result, operationId, true, reviewedInput);
    if (!accepted(result)) throw new ListEmailUnknownError(operationId);
  }
  // A result proof has a different type/value from the prepare permit. A missing
  // ACK never converts a known relay acceptance into a retryable mail failure.
  assertMailScope(intent);
  // This independent best-effort receipt must not hold a known SMTP success or
  // the view busy. Only the real server ACK can settle durable discovery; an
  // unreturned/hung request leaves that receipt unresolved after reload.
  try { void post({ phase: 'ack', resultToken: result!.resultToken }).catch(() => {}); }
  catch { /* known acceptance remains success even if fetch throws synchronously */ }
  assertMailScope(intent);
  return { trackingUpdated: result!.trackingUpdated === true };
}

// ---------- partage ----------
function parseShareInfo(row: GenericRecord): ShareInfo {
  return {
    shareToken: readNullableString(row.share_token),
    shareUrlPath: readNullableString(row.share_url_path),
    shareEnabled: readBool(row.share_enabled),
    shareExpiresAt: readNullableString(row.share_expires_at),
  };
}

/** Réservé à l'éditeur : active/désactive le lien ou change son expiration (api.share_list). */
export async function shareList(
  listId: string,
  enable: boolean,
  expiresAt: string | null = null,
  options?: ListWriteOptions,
): Promise<ShareInfo> {
  const client = requireApiClient();
  const { data, error } = await withListWriteSignal(client.schema('api').rpc('share_list', {
    p_list_id: listId,
    p_enable: enable,
    p_expires_at: expiresAt,
  }), options);
  if (error) throw mapDatabaseError(error, 'Partage impossible.');
  return parseShareInfo(asRecord(data) ?? {});
}

/**
 * Codes métier de `ensure_list_share_link` traduits en FR (même pattern que `rbac.ts:FRIENDLY`).
 * Consommé à la fois par `ensureListShareLink` (message RPC direct) ET par `sendListByEmail`
 * (message relayé par la route `/api/lists/send`, qui appelle le MÊME RPC en tant qu'appelant) —
 * une seule table pour ne jamais laisser l'un des deux chemins afficher le code technique brut.
 */
const SHARE_LINK_FRIENDLY: Array<[string, string]> = [
  [
    'SHARE_NOT_AVAILABLE',
    'Ce lien a été désactivé ou a expiré — seul un éditeur peut le réactiver depuis les réglages de partage.',
  ],
];
function shareLinkFriendlyMessage(raw: string): string | null {
  for (const [code, friendly] of SHARE_LINK_FRIENDLY) {
    if (raw.includes(code)) return friendly;
  }
  return null;
}

/**
 * Tout utilisateur autorisé à UTILISER la liste (propriétaire, ou membre pour une liste à la
 * une) : génère le premier lien s'il n'en existe pas, ou réutilise le lien actif SANS toucher son
 * expiration. Un lecteur ne peut PAS réactiver un lien explicitement désactivé/expiré — l'éditeur
 * passe par `shareList` pour ça (api.ensure_list_share_link).
 */
export async function ensureListShareLink(listId: string, options?: ListWriteOptions): Promise<ShareInfo> {
  const client = requireApiClient();
  const { data, error } = await withListWriteSignal(client.schema('api').rpc('ensure_list_share_link', { p_list_id: listId }), options);
  if (error) {
    const friendly = shareLinkFriendlyMessage(readErrorMessage(error));
    if (friendly) throw new Error(friendly);
    throw mapDatabaseError(error, 'Partage indisponible.');
  }
  return parseShareInfo(asRecord(data) ?? {});
}
