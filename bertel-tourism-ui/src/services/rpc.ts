import { parsePnaSiteAccess, type PnaSiteAccess } from '../lib/pna-site-access';
import { filterMockCards, mockAuditQuestions, mockCards, mockObjectDetails, mockPublicationCards } from '../data/mock';
import { getApiClient, getSupabaseClient } from '../lib/supabase';
import { useSessionStore } from '../store/session-store';
import type { AuditQuestion, BackendObjectTypeCode, ExplorerBucketKey, ExplorerCompletionModel, ExplorerFilters, ObjectCard, ObjectDetail, PublicationCard, RpcPageResponse } from '../types/domain';
import { buildBucketRpcFilters, canMergeExplorerBuckets, dedupeExplorerCards, getEffectiveBackendTypesForBucket, getEffectiveSelectedBuckets, sortExplorerCards } from '../utils/facets';
import { normalizeExplorerCards } from '../utils/explorer-card';
import { normalizeObjectDetailPayload } from './object-detail';
import { parseItiTrack } from './iti-tracks';
import { escapeHtml } from '../lib/safe-output';
import { withAbort } from '../lib/with-abort';

interface ExplorerPageInput {
  cursor?: string | null;
  pageSize?: number;
  bucket: ExplorerBucketKey;
  filters: ExplorerFilters;
  langPrefs: string[];
  /**
   * Signal d'abandon fourni par TanStack Query. Quand l'utilisateur change de filtre,
   * la requête devenue obsolète doit S'ARRÊTER : sans cela elle continue de consommer
   * du CPU serveur pour un résultat que plus personne n'affichera (incident 2026-08-07).
   */
  signal?: AbortSignal;
}

interface ExplorerRpcPayload {
  meta?: RpcPageResponse<ObjectCard>['meta'];
  data?: unknown;
}

interface ObjectResourceRpcPayload {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  [key: string]: unknown;
}

export interface CreatedObjectPrivateNote {
  id: string;
  body: string;
  audience: string;
  category: 'general' | 'important' | 'urgent' | 'internal' | 'followup';
  is_pinned: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  lang?: string | null;
  created_by?: {
    id: string;
    display_name: string;
    avatar_url: string | null;
    email?: string | null;
  } | null;
}

export async function canWriteObjectPrivateNote(objectId: string): Promise<boolean> {
  const session = useSessionStore.getState();

  if (session.demoMode) {
    return true;
  }

  const client = getApiClient();
  if (!client) {
    return false;
  }

  const { data, error } = await client.schema('api').rpc('can_write_object_private_notes', {
    p_object_id: objectId,
  });

  if (error) {
    throw error;
  }

  return data === true;
}

async function getCurrentUserOrgId(): Promise<string | null> {
  const session = useSessionStore.getState();

  if (session.demoMode) {
    return 'ORG-DEMO';
  }

  const client = getApiClient();
  if (!client) {
    return null;
  }

  const { data, error } = await client.schema('api').rpc('current_user_org_id');

  if (error) {
    throw error;
  }

  return typeof data === 'string' && data.trim() ? data : null;
}

function paginateMock(cards: ObjectCard[], cursor: string | null | undefined, pageSize: number): RpcPageResponse<ObjectCard> {
  const offset = cursor ? Number.parseInt(cursor, 10) : 0;
  const slice = cards.slice(offset, offset + pageSize);
  const nextOffset = offset + pageSize < cards.length ? String(offset + pageSize) : null;

  return {
    meta: {
      kind: 'page',
      language: 'fr',
      language_fallbacks: ['fr', 'en'],
      page_size: pageSize,
      offset,
      total: cards.length,
      cursor: String(offset),
      next_cursor: nextOffset,
    },
    data: slice,
  };
}

function requireRpcClient() {
  const session = useSessionStore.getState();
  if (session.demoMode) {
    return null;
  }

  const client = getApiClient();
  if (!client) {
    throw new Error('Supabase non configure. Activez explicitement le mode demo pour utiliser les donnees mock.');
  }

  return client;
}

function assertExplorerPayload(data: unknown): ExplorerRpcPayload {
  if (!data || typeof data !== 'object') {
    throw new Error('Payload explorer invalide recu depuis le RPC.');
  }
  return data as ExplorerRpcPayload;
}

function assertObjectPayload(data: unknown): ObjectResourceRpcPayload {
  if (!data || typeof data !== 'object') {
    throw new Error('Payload fiche invalide recu depuis le RPC.');
  }
  return data as ObjectResourceRpcPayload;
}

export async function getPnaSiteAccess(objectId: string): Promise<PnaSiteAccess | null> {
  const client = requireRpcClient();
  if (useSessionStore.getState().demoMode || !client) return null;
  const { data, error } = await client.schema('api').rpc('get_pna_site_access', { p_object_id: objectId });
  // An older schema can still serve the drawer while the new indication is unavailable.
  return error ? null : parsePnaSiteAccess(data);
}

async function tryGetObjectWithDeepData(
  objectId: string,
  langPrefs: string[],
  client: NonNullable<ReturnType<typeof getSupabaseClient>>,
  render: boolean,
): Promise<ObjectDetail> {
  const { data, error } = await client.schema('api').rpc('get_object_with_deep_data', {
    p_object_id: objectId,
    p_languages: langPrefs,
    p_options: {
      render,
      include_private: true,
    },
  });

  if (error) {
    throw error;
  }

  return normalizeObjectDetailPayload(data, objectId);
}

/**
 * Cœur d'appel de la page cartes, partagé par le chemin PAR BUCKET et le chemin
 * FUSIONNÉ (B2, spec 2026-08-26) : `types` et `rpcFilters` sont fournis explicitement
 * au lieu d'être dérivés d'un bucket. Une seule copie de la lecture de `meta`, de
 * `withAbort` et de `normalizeExplorerCards` — deux copies divergeraient.
 */
async function listExplorerPageForTypes(
  types: BackendObjectTypeCode[],
  rpcFilters: Record<string, unknown>,
  input: {
    cursor?: string | null;
    pageSize: number;
    filters: ExplorerFilters;
    langPrefs: string[];
    signal?: AbortSignal;
  },
): Promise<RpcPageResponse<ObjectCard>> {
  const client = requireRpcClient();
  if (!client) {
    throw new Error('Client Supabase indisponible pour la page explorer.');
  }

  // The store carries the resolved statuses (cf. useExplorerCardsQuery →
  // resolveExplorerStatuses). When non-empty we hand them to the SQL function
  // as p_status so editors get drafts of their ORG; an empty array would let
  // the function fall back to its hard-coded ['published'] default, which is
  // never what we want here — the resolver already encodes the safe baseline.
  const statuses = input.filters.common.statuses;
  const pStatus = statuses.length > 0 ? statuses : null;
  const model = rpcFilters.completion_model === 'v4' ? 'v4' : 'v3';

  const { data, error } = await withAbort(
    client.schema('api').rpc(
      model === 'v4' ? 'list_object_resources_filtered_page_v4' : 'list_object_resources_filtered_page',
      {
        p_cursor: input.cursor ?? null,
        p_lang_prefs: input.langPrefs,
        p_page_size: input.pageSize,
        p_filters: rpcFilters,
        // Subtypes are pushed into p_types (server-side) instead of being filtered client-side,
        // so lazy server pagination returns exactly the rows the user asked for (§125).
        p_types: types,
        p_status: pStatus,
        p_search: input.filters.common.search || null,
        p_track_format: 'none',
        p_view: 'card',
      },
    ),
    input.signal,
  );

  if (error) {
    throw error;
  }

  const payload = assertExplorerPayload(data);
  if (!payload.meta) {
    throw new Error('Le RPC explorer n a pas renvoye de meta.');
  }

  return {
    meta: payload.meta,
    data: Array.isArray(payload.data) ? normalizeExplorerCards(payload.data as ObjectCard[], model) : [],
  };
}

export async function listExplorerPage(input: ExplorerPageInput): Promise<RpcPageResponse<ObjectCard>> {
  const session = useSessionStore.getState();
  const pageSize = input.pageSize ?? 20;
  const client = requireRpcClient();

  if (session.demoMode || !client) {
    return paginateMock(filterMockCards(input.filters, input.bucket), input.cursor, pageSize);
  }

  return listExplorerPageForTypes(
    getEffectiveBackendTypesForBucket(input.filters, input.bucket),
    buildBucketRpcFilters(input.filters, input.bucket),
    {
      cursor: input.cursor,
      pageSize,
      filters: input.filters,
      langPrefs: input.langPrefs,
      signal: input.signal,
    },
  );
}

// Page size kept small on purpose: the server-side enrichment in
// api.get_object_cards_batch (taxonomy paths, badges, i18n) scales with the
// number of rows per call. Larger pages here trade per-call latency for
// Postgres' statement_timeout on the authenticated role.
const EXPLORER_BUCKET_PAGE_SIZE = 50;

// Buckets are paginated sequentially per bucket, but we run a small number of
// buckets in parallel. Fanning out all 7 buckets at once reliably saturates
// Postgres and surfaces as "canceling statement due to statement timeout".
const EXPLORER_BUCKET_CONCURRENCY = 2;

async function fetchAllExplorerBucketCards(bucket: ExplorerBucketKey, filters: ExplorerFilters, langPrefs: string[]): Promise<ObjectCard[]> {
  const cards: ObjectCard[] = [];
  let cursor: string | null = null;

  do {
    const page = await listExplorerPage({
      bucket,
      cursor,
      pageSize: EXPLORER_BUCKET_PAGE_SIZE,
      filters,
      langPrefs,
    });

    cards.push(...page.data);
    cursor = page.meta.next_cursor ?? null;
  } while (cursor);

  return cards;
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  async function run(): Promise<void> {
    while (true) {
      const index = next++;
      if (index >= items.length) {
        return;
      }
      results[index] = await worker(items[index]);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, run);
  await Promise.all(runners);
  return results;
}

export async function listExplorerCards(filters: ExplorerFilters, langPrefs: string[]): Promise<ObjectCard[]> {
  const buckets = getEffectiveSelectedBuckets(filters.selectedBuckets);
  const results = await mapWithConcurrency(buckets, EXPLORER_BUCKET_CONCURRENCY, (bucket) =>
    fetchAllExplorerBucketCards(bucket, filters, langPrefs),
  );
  return sortExplorerCards(dedupeExplorerCards(results.flat()));
}

// ---------------------------------------------------------------------------
// Explorer map markers (§125) — the MAP's data source, decoupled from the card
// list. ONE cheap `api.list_object_markers` call per selected bucket (union +
// dedupe), returning thin ObjectCard-shaped rows ({id,type,name,image,open_now,
// location{lat,lon,city}}) for ALL matching geolocated objects. Replaces feeding
// the map the eager all-pages card fetch. No pagination — the marker payload is
// cheap enough to return the whole filtered set in one shot.
// ---------------------------------------------------------------------------
interface RawMarker {
  id?: unknown;
  type?: unknown;
  name?: unknown;
  image?: unknown;
  open_now?: unknown;
  location?: { lat?: unknown; lon?: unknown; city?: unknown } | null;
}

function normalizeMarkerCards(rows: unknown): ObjectCard[] {
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows.flatMap((raw): ObjectCard[] => {
    const r = raw as RawMarker;
    const id = r?.id != null ? String(r.id) : '';
    if (!id) {
      return [];
    }
    const lat = r.location?.lat;
    const lon = r.location?.lon;
    return [
      {
        id,
        type: (r.type as ObjectCard['type']) ?? '',
        name: typeof r.name === 'string' ? r.name : '',
        image: r.image != null ? String(r.image) : null,
        open_now: typeof r.open_now === 'boolean' ? r.open_now : null,
        location: {
          lat: typeof lat === 'number' ? lat : lat != null ? Number(lat) : null,
          lon: typeof lon === 'number' ? lon : lon != null ? Number(lon) : null,
          city: r.location?.city != null ? String(r.location.city) : null,
        },
      },
    ];
  });
}

// No langPrefs: markers carry the canonical object name (no i18n pick) — keeping the
// signature lean. The map hover/popup uses the name as-is, same as the legacy card path.
export async function listObjectMarkers(
  filters: ExplorerFilters,
  signal?: AbortSignal,
): Promise<ObjectCard[]> {
  const session = useSessionStore.getState();
  const client = requireRpcClient();
  const buckets = getEffectiveSelectedBuckets(filters.selectedBuckets);

  if (session.demoMode || !client) {
    // Demo: the mock cards already carry coordinates — reuse the same per-bucket mock filter.
    const all = buckets.flatMap((bucket) => filterMockCards(filters, bucket));
    return dedupeExplorerCards(all).filter(
      (card) => typeof card.location?.lat === 'number' && typeof card.location?.lon === 'number',
    );
  }

  const statuses = filters.common.statuses;
  const pStatus = statuses.length > 0 ? statuses : null;

  const callMarkers = async (types: BackendObjectTypeCode[], rpcFilters: Record<string, unknown>) => {
    if (types.length === 0) {
      return [] as ObjectCard[];
    }
    const { data, error } = await withAbort(
      client.schema('api').rpc(
        rpcFilters.completion_model === 'v4' ? 'list_object_markers_v4' : 'list_object_markers',
        {
          p_types: types,
          p_status: pStatus,
          p_filters: rpcFilters,
          p_search: filters.common.search || null,
        },
      ),
      signal,
    );
    if (error) {
      throw error;
    }
    return normalizeMarkerCards(data);
  };

  // B2 (spec 2026-08-26) — un SEUL appel quand les payloads par bucket sont identiques.
  //
  // ⚠️ L'ENSEMBLE RENDU NE CHANGE PAS, et ce n'est pas un détail : ces marqueurs
  // alimentent `visibleObjectIds`, donc « Tout sélectionner » de la SelectionBar, donc
  // Export Excel / Copier les e-mails / Créer une liste. L'union des types sur un
  // payload de filtres identique rend exactement la concaténation des sept appels —
  // le `p_types` est le SEUL paramètre qui différait.
  if (canMergeExplorerBuckets(filters)) {
    const mergedTypes = [
      ...new Set(buckets.flatMap((bucket) => getEffectiveBackendTypesForBucket(filters, bucket))),
    ];
    return dedupeExplorerCards(await callMarkers(mergedTypes, buildBucketRpcFilters(filters, buckets[0])));
  }

  const perBucket = await mapWithConcurrency(buckets, EXPLORER_BUCKET_CONCURRENCY, (bucket) =>
    callMarkers(getEffectiveBackendTypesForBucket(filters, bucket), buildBucketRpcFilters(filters, bucket)),
  );

  return dedupeExplorerCards(perBucket.flat());
}

// ---------------------------------------------------------------------------
// Cartes réclamées PAR ID (§125 bis) — la voie de rattrapage de la sélection.
//
// La liste est paginée, la carte ne l'est pas : une sélection faite sur la carte
// désigne régulièrement des fiches hors de la fenêtre chargée (cf.
// components/explorer/selection-hydration.ts). `api.get_object_cards_batch` est
// exactement l'enrichissement que sert déjà la page de liste — mêmes clés, mêmes
// taxonomies, mêmes badges — donc une fiche réclamée ici est INDISCERNABLE de la
// même fiche arrivée par la pagination. Un marqueur, lui, ne porte que
// {id,type,name,image,open_now,location} : le rendre comme carte de résultat
// donnerait une carte amputée de ses tags, sa taxonomie et sa description.
//
// La fonction est SECURITY DEFINER mais authorize-once : elle re-filtre la liste
// d'ids sur le périmètre lisible de l'appelant (publié ∪ étendu). Un id inconnu ou
// non autorisé est simplement absent du retour — jamais une erreur.
// ---------------------------------------------------------------------------
export async function listExplorerCardsByIds(
  ids: string[],
  langPrefs: string[],
  signal?: AbortSignal,
  completionModel?: ExplorerCompletionModel,
): Promise<ObjectCard[]> {
  const wanted = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))];
  if (wanted.length === 0) {
    return [];
  }

  const session = useSessionStore.getState();
  const client = requireRpcClient();

  if (session.demoMode || !client) {
    const byId = new Map(mockCards.map((card) => [card.id, card] as const));
    return wanted.flatMap((id) => {
      const card = byId.get(id);
      return card ? [card] : [];
    });
  }

  // §204 — `missing_essentials` n'est PAS dans le retour de get_object_cards_batch : la
  // page de liste l'attache positionnellement après coup, via ce même helper. Sans lui,
  // une fiche remontée ici perdrait sa pastille « N manquants » alors que la même fiche
  // arrivée par la pagination l'aurait : deux rendus pour une seule fiche. Le helper est
  // son propre gate — il rend 0 ligne à un appelant non éditeur, donc le champ reste
  // absent exactement comme il l'est déjà pour un non-éditeur.
  const [cardsResult, essentialsResult] = await Promise.all([
    withAbort(
      client.schema('api').rpc('get_object_cards_batch', {
        p_ids: wanted,
        p_lang_prefs: langPrefs,
      }),
      signal,
    ),
    withAbort(
      client.schema('api').rpc(
        completionModel === 'v4' ? 'object_missing_essentials_v4' : 'object_missing_essentials',
        { p_object_ids: wanted },
      ),
      signal,
    ),
  ]);

  if (cardsResult.error) {
    throw cardsResult.error;
  }
  if (!Array.isArray(cardsResult.data)) {
    return [];
  }

  // Un échec du seul volet « remplissage » ne doit pas priver l'utilisateur de sa
  // sélection : on dégrade en pastille absente (jamais en pastille fausse).
  const missingByObject = new Map<string, string[]>();
  if (!essentialsResult.error && Array.isArray(essentialsResult.data)) {
    for (const row of essentialsResult.data as Array<{ object_id?: unknown; missing?: unknown }>) {
      const id = row?.object_id != null ? String(row.object_id) : '';
      if (id && Array.isArray(row?.missing)) {
        missingByObject.set(id, (row.missing as unknown[]).map((entry) => String(entry)));
      }
    }
  }

  return normalizeExplorerCards(
    (cardsResult.data as ObjectCard[]).map((card) => {
      const missing = missingByObject.get(String(card?.id ?? ''));
      return missing ? { ...card, missing_essentials: missing } : card;
    }),
    completionModel,
  );
}

// ---------------------------------------------------------------------------
// Lazy cross-bucket card pagination (§125) — the LIST's data source. Each
// selected bucket keeps its own cursor in a composite pageParam so per-bucket
// filters (buildBucketRpcFilters is per-bucket) stay correctly scoped. A "page"
// advances every still-open bucket by one server page; getNextPageParam stops
// when all buckets are DONE. Replaces the eager do/while-all-pages fetch that
// tipped the 8s authenticated statement_timeout under contention.
// ---------------------------------------------------------------------------
export const EXPLORER_BUCKET_CURSOR_DONE = '__DONE__';
/**
 * B2 (spec 2026-08-26) — clé de curseur du chemin FUSIONNÉ. Quand tous les buckets
 * partagent le même payload de filtres, il n'y a plus qu'UN appel, donc UN curseur :
 * il vit sous cette clé synthétique, dans la même map (aucune signature ne change).
 * Sa PRÉSENCE dans la map suffit à reconnaître qu'une pagination fusionnée est en
 * cours — pas de drapeau séparé qui pourrait désynchroniser.
 */
export const EXPLORER_MERGED_CURSOR_KEY = '__ALL__';
export type ExplorerBucketCursorMap = Partial<
  Record<ExplorerBucketKey | typeof EXPLORER_MERGED_CURSOR_KEY, string | null>
>;
export interface ExplorerCardsPage {
  cards: ObjectCard[];
  cursors: ExplorerBucketCursorMap;
  /** §NN — somme des comptes label par rang sur les buckets de CETTE page (corpus par bucket). */
  labelRankCounts: { labelled: number; equivalent: number };
  /**
   * Total CORPUS (COUNT(*) filtré côté serveur, avant pagination), sommé sur les buckets de
   * CETTE page. Consommé depuis la PAGE 0 uniquement (cf. useExplorerCardsQuery) : la page 0
   * interroge tous les buckets actifs, alors que les pages de scroll suivantes abandonnent les
   * buckets épuisés et sous-compteraient. Sert de « N fiches » réel dans l'en-tête des résultats,
   * découplé du nombre de cartes chargées.
   * ponytail: quand le filtre polygone (dessin de zone) est actif, meta.total reflète la
   * pré-sélection serveur par bounding box (surensemble) — le raffinement exact du polygone est
   * client-only (refineCardsByPolygon), donc ce total peut légèrement surcompter. Même
   * imprécision que le compteur « N localisées » de la carte, qui ignore aussi le polygone.
   */
  totalCount: number;
}

export async function fetchExplorerCardsPage(
  filters: ExplorerFilters,
  langPrefs: string[],
  pageParam: ExplorerBucketCursorMap,
  signal?: AbortSignal,
): Promise<ExplorerCardsPage> {
  const buckets = getEffectiveSelectedBuckets(filters.selectedBuckets);
  const cursors: ExplorerBucketCursorMap = {};

  // B2 (spec 2026-08-26) — un SEUL appel quand les payloads par bucket sont identiques
  // (le cas par défaut). 7 allers-retours deviennent 1 : à ~250 ms de serveur + ~250 ms
  // de réseau chacun, c'est l'essentiel des ~2,3 s perçues à chaque frappe validée.
  // Le mode démo garde le chemin par bucket (le mock est servi par listExplorerPage).
  if (!useSessionStore.getState().demoMode && canMergeExplorerBuckets(filters)) {
    const mergedTypes = [
      ...new Set(buckets.flatMap((bucket) => getEffectiveBackendTypesForBucket(filters, bucket))),
    ];
    if (pageParam[EXPLORER_MERGED_CURSOR_KEY] === EXPLORER_BUCKET_CURSOR_DONE || mergedTypes.length === 0) {
      return {
        cards: [],
        cursors: { [EXPLORER_MERGED_CURSOR_KEY]: EXPLORER_BUCKET_CURSOR_DONE },
        labelRankCounts: { labelled: 0, equivalent: 0 },
        totalCount: 0,
      };
    }

    const page = await listExplorerPageForTypes(
      mergedTypes,
      // Les payloads sont identiques par construction (c'est la condition d'armement) :
      // celui du premier bucket EST celui de tous.
      buildBucketRpcFilters(filters, buckets[0]),
      { cursor: pageParam[EXPLORER_MERGED_CURSOR_KEY] ?? null, pageSize: EXPLORER_BUCKET_PAGE_SIZE, filters, langPrefs, signal },
    );

    return {
      cards: page.data,
      cursors: { [EXPLORER_MERGED_CURSOR_KEY]: page.meta.next_cursor ?? EXPLORER_BUCKET_CURSOR_DONE },
      labelRankCounts: {
        labelled: page.meta.label_rank_counts?.labelled ?? 0,
        equivalent: page.meta.label_rank_counts?.equivalent ?? 0,
      },
      totalCount: page.meta.total ?? 0,
    };
  }

  // Buckets that are exhausted, or carry no effective types (a stale/empty subtype
  // selection), contribute nothing and are marked DONE so pagination can terminate.
  const active = buckets.filter(
    (bucket) =>
      pageParam[bucket] !== EXPLORER_BUCKET_CURSOR_DONE &&
      getEffectiveBackendTypesForBucket(filters, bucket).length > 0,
  );
  for (const bucket of buckets) {
    if (!active.includes(bucket)) {
      cursors[bucket] = EXPLORER_BUCKET_CURSOR_DONE;
    }
  }

  const results = await mapWithConcurrency(active, EXPLORER_BUCKET_CONCURRENCY, async (bucket) => {
    const page = await listExplorerPage({
      bucket,
      cursor: pageParam[bucket] ?? null,
      pageSize: EXPLORER_BUCKET_PAGE_SIZE,
      filters,
      langPrefs,
      signal,
    });
    return { bucket, page };
  });

  for (const { bucket, page } of results) {
    cursors[bucket] = page.meta.next_cursor ?? EXPLORER_BUCKET_CURSOR_DONE;
  }

  const labelRankCounts = results.reduce(
    (acc, { page }) => ({
      labelled: acc.labelled + (page.meta.label_rank_counts?.labelled ?? 0),
      equivalent: acc.equivalent + (page.meta.label_rank_counts?.equivalent ?? 0),
    }),
    { labelled: 0, equivalent: 0 },
  );
  const totalCount = results.reduce((acc, { page }) => acc + (page.meta.total ?? 0), 0);
  return { cards: results.flatMap((r) => r.page.data), cursors, labelRankCounts, totalCount };
}

export function explorerCardsHasNextPage(
  filters: ExplorerFilters,
  cursors: ExplorerBucketCursorMap,
): boolean {
  // B2 — pagination fusionnée : un seul curseur décide. Testé EN TÊTE, car la map ne
  // porte alors aucune clé de bucket et la boucle ci-dessous conclurait « il reste des
  // pages » pour tous les buckets, à l'infini.
  if (EXPLORER_MERGED_CURSOR_KEY in cursors) {
    return cursors[EXPLORER_MERGED_CURSOR_KEY] !== EXPLORER_BUCKET_CURSOR_DONE;
  }
  return getEffectiveSelectedBuckets(filters.selectedBuckets).some(
    (bucket) =>
      cursors[bucket] !== EXPLORER_BUCKET_CURSOR_DONE &&
      getEffectiveBackendTypesForBucket(filters, bucket).length > 0,
  );
}

/**
 * `render` : la passe d'affichage de `api.get_object_resource` rebalaye une
 * SECONDE fois 15 tables enfants pour produire des chaines `*_lines` dont
 * `grep -rn "_lines" src/` ne trouve AUCUN lecteur. Elle est donc coupee par
 * defaut (~2,5-6 ms/objet de CPU serveur).
 *
 * Le defaut SQL (`v_render_enabled := COALESCE(..., TRUE)`) reste inchange :
 * l'API partenaire documentee continue de recevoir `render` sans le demander.
 *
 * Seul l'export CSV de selection passe `render: true` — il serialise `raw`
 * entier dans sa colonne `raw_json`, donc le couper amputerait un livrable
 * utilisateur existant.
 */
export async function getObjectResource(
  objectId: string,
  langPrefs: string[],
  // `businessTimezone: false` : lectures groupées qui n'affichent aucun horaire (impression de la sélection).
  options: { render?: boolean; businessTimezone?: boolean } = {},
): Promise<ObjectDetail> {
  const render = options.render ?? false;
  const session = useSessionStore.getState();
  const client = requireRpcClient();

  if (session.demoMode || !client) {
    return mockObjectDetails[objectId] ?? {
      id: objectId,
      name: 'Fiche inconnue',
      raw: {},
    };
  }

  const zone = options.businessTimezone === false ? Promise.resolve(null) : readBusinessTimezone(client, objectId);
  const withZone = async (detail: ObjectDetail): Promise<ObjectDetail> => {
    const businessTimezone = await zone;
    return businessTimezone ? { ...detail, raw: { ...detail.raw, business_timezone: businessTimezone } } : detail;
  };

  try {
    return await withZone(await tryGetObjectWithDeepData(objectId, langPrefs, client, render));
  } catch (deepError) {
    console.warn('Deep data indisponible, fallback sur get_object_resource.', deepError);
  }

  const { data, error } = await client.schema('api').rpc('get_object_resource', {
    p_object_id: objectId,
    p_lang_prefs: langPrefs,
    p_track_format: 'geojson',
    p_options: {
      render,
      include_private: true,
    },
  });

  if (error) {
    throw error;
  }

  const payload = assertObjectPayload(data);
  return withZone(normalizeObjectDetailPayload(payload, objectId));
}

/**
 * Fuseau de l'établissement : « aujourd'hui » et la semaine des horaires se lisent dans CE fuseau,
 * et aucun des deux RPC de fiche ne le rend. Un refus de lecture ne doit pas empêcher d'ouvrir la
 * fiche : elle retombe alors sur le fuseau par défaut.
 */
async function readBusinessTimezone(
  client: NonNullable<ReturnType<typeof getSupabaseClient>>,
  objectId: string,
): Promise<string | null> {
  try {
    const { data, error } = await client.from('object').select('business_timezone').eq('id', objectId).maybeSingle();
    if (error) console.warn('Fuseau de la fiche indisponible.', error);
    return typeof data?.business_timezone === 'string' ? data.business_timezone : null;
  } catch (error) {
    console.warn('Fuseau de la fiche indisponible.', error);
    return null;
  }
}

/**
 * Charge N fiches complètes en UN appel serveur (§208 — api.get_object_resources_batch,
 * dormant jusqu'ici : 0 appelant). Jamais N × get_object_resource : chaque aller-retour
 * coûte 220-310 ms depuis La Réunion. Options FIGÉES côté export :
 *  - render:false (personne ne lit les *_lines ici — et render.actor_lines n'est pas gardé) ;
 *  - omit_empty:true (payload mesuré 573 Ko / 50 fiches au lieu de 630) ;
 *  - include_private:false — les notes d'équipe ne sortent JAMAIS par ce chemin (décision PO).
 * Contrat du RPC : l'ordre d'entrée est préservé, un id inconnu/non lisible rend null
 * À SA PLACE. Ne JAMAIS passer null/'' dans p_ids (ligne supprimée ⇒ décalage des positions) —
 * l'appelant nettoie (cf. chunkIds).
 */
export async function getObjectResourcesBatch(
  objectIds: string[],
  langPrefs: string[],
  options: { signal?: AbortSignal; fields?: string[] } = {},
): Promise<(ObjectDetail | null)[]> {
  const client = requireRpcClient();
  if (!client) {
    return objectIds.map((id) => mockObjectDetails[id] ?? null);
  }

  let query = client.schema('api').rpc('get_object_resources_batch', {
    p_ids: objectIds,
    p_lang_prefs: langPrefs,
    p_track_format: 'none',
    p_options: {
      render: false,
      omit_empty: true,
      include_private: false,
      // R1 — projection : union des blocs requis par les colonnes cochées.
      // Mécanisme NON étanche (opening_times/relations/menus sortent quand même)
      // mais il réduit l'essentiel du payload. Absent = fiche complète.
      ...(options.fields && options.fields.length > 0 ? { fields: options.fields } : {}),
    },
  });
  if (options.signal) {
    query = query.abortSignal(options.signal);
  }
  const { data, error } = await query;
  if (error) {
    throw error;
  }

  const list = Array.isArray(data) ? data : [];
  return objectIds.map((id, index) => {
    const payload = list[index];
    if (!payload || typeof payload !== 'object') return null;
    return normalizeObjectDetailPayload(payload as Record<string, unknown>, id);
  });
}

/**
 * §208/T16 — appel BRUT du RPC journalisé 16t (api.export_actor_contacts) : UNE invocation =
 * UNE ligne de journal (un LOT). Le découpage par 500 ids et le partage du export_run_id entre
 * lots vivent dans l'appelant (export-actor-contacts.ts), jamais ici — cette fonction ne fait
 * que poser l'appel et normaliser la réponse. Un lot en échec (erreur PostgREST/réseau) DOIT
 * REJETER (jamais avaler l'erreur) : c'est ce qui permet à l'orchestrateur de l'export de ne
 * produire AUCUN fichier sur un lot manqué (R1-3). Ne PAS réutiliser le contrat "avale tout,
 * rends {false,false}" de `getExportActorCapabilities` — celui-ci sert une offre ergonomique,
 * celui-là un accès aux données réellement journalisé.
 */
export async function callExportActorContactsRpc(
  objectIds: string[],
  reason: string,
  meta: { exportRunId: string; batchIndex: number; batchCount: number },
  options: { signal?: AbortSignal } = {},
): Promise<{ log_id: string; export_run_id: string; authorized_object_ids: string[]; denied_object_ids: string[]; rows: unknown[] }> {
  const client = requireRpcClient();
  if (!client) {
    throw new Error("Export des coordonnées d'acteur indisponible en mode démo.");
  }
  let query = client.schema('api').rpc('export_actor_contacts', {
    p_object_ids: objectIds,
    p_reason: reason,
    p_format: 'xlsx',
    p_export_run_id: meta.exportRunId,
    p_batch_index: meta.batchIndex,
    p_batch_count: meta.batchCount,
  });
  if (options.signal) query = query.abortSignal(options.signal);
  const { data, error } = await query;
  if (error) throw error;
  const payload = (data ?? {}) as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    log_id: typeof payload.log_id === 'string' ? payload.log_id : '',
    export_run_id: typeof payload.export_run_id === 'string' ? payload.export_run_id : meta.exportRunId,
    authorized_object_ids: strings(payload.authorized_object_ids),
    denied_object_ids: strings(payload.denied_object_ids),
    rows: Array.isArray(payload.rows) ? payload.rows : [],
  };
}

/**
 * R2 (bas niveau, ajouté revue 4e vague) — même appel/mêmes prédicats fail-closed que
 * `getExportActorCapabilities` ci-dessous, mais rend un résultat DISCRIMINÉ que
 * l'appelant peut distinguer d'un verdict réel : `{ ok: false }` sur client absent,
 * erreur PostgREST (`{ error }` sans rejet — c'est la branche qui tire réellement
 * pré-16t, RPC absent = 404/42883 côté PostgREST) ou exception, jamais
 * `{ ok: true, caps: {false,false} }`. Nécessaire pour le découpage par lots
 * (`fetchActorExportCapabilities`, export-actor-contacts.ts) : réduire des CAPACITÉS
 * closes par `OR` ne distingue pas « ce lot n'a AUCUNE des deux capacités » (verdict
 * légitime) d'« un échec du lot lui-même » — les deux rendaient `{false,false}` avant
 * cette variante, donc un lot en échec contribuait silencieusement `false` au lieu
 * d'abandonner l'agrégat.
 */
export async function getExportActorCapabilitiesResult(
  objectIds: string[],
): Promise<
  | { ok: true; caps: { actorIdentityAvailable: boolean; actorContactsAvailable: boolean } }
  | { ok: false }
> {
  const client = requireRpcClient();
  if (!client) return { ok: false };
  try {
    const { data, error } = await client.schema('api').rpc('export_actor_capabilities', {
      p_object_ids: objectIds,
    });
    if (error) return { ok: false };
    const payload = (data ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      caps: {
        actorIdentityAvailable: payload.actor_identity_available === true,
        actorContactsAvailable: payload.actor_contacts_available === true,
      },
    };
  } catch {
    return { ok: false };
  }
}

/**
 * R2 — préflight de l'offre de colonnes acteur : le SERVEUR dit si la sélection
 * donne accès à l'identité / aux coordonnées (mêmes prédicats que les gates).
 * ERGONOMIE seulement — la garde reste 16t, fiche par fiche. Tout échec (RPC
 * absent avant 16t, réseau) rend {false, false} : offre fail-closed, jamais
 * un crash ni une offre par défaut.
 * Simple projection de `getExportActorCapabilitiesResult` (ci-dessus) : CE contrat
 * single-call — avaler toute erreur, ne jamais rejeter, ne jamais rendre autre chose
 * qu'un verdict {bool, bool} — reste EXACTEMENT celui vérifié tâche 10 (§208) ; seul
 * l'appelant par lots a besoin de distinguer un échec d'un verdict fermé légitime.
 */
export async function getExportActorCapabilities(
  objectIds: string[],
): Promise<{ actorIdentityAvailable: boolean; actorContactsAvailable: boolean }> {
  const closed = { actorIdentityAvailable: false, actorContactsAvailable: false };
  const result = await getExportActorCapabilitiesResult(objectIds);
  return result.ok ? result.caps : closed;
}

/** Lit `payload.itinerary.track` — chaîne non vide, sinon ''. */
function readItineraryTrackFromPayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const itinerary = (payload as Record<string, unknown>).itinerary;
  if (!itinerary || typeof itinerary !== 'object') return '';
  const track = (itinerary as Record<string, unknown>).track;
  return typeof track === 'string' && track.trim() !== '' ? track : '';
}

/** Export demo map geometry as GPX without changing production RPC behavior. */
function demoItineraryGpx(objectId: string): string {
  const detail = mockObjectDetails[objectId];
  const raw = detail?.raw ?? {};
  const existingTrack = readItineraryTrackFromPayload(raw);
  // Preserve a fixture's existing GPX; a map's GeoJSON needs real conversion.
  if (/<gpx(?:\s|\/?>)/i.test(existingTrack)) return existingTrack;
  const itinerary = raw.itinerary && typeof raw.itinerary === 'object' ? raw.itinerary as Record<string, unknown> : {};
  const details = raw.itinerary_details && typeof raw.itinerary_details === 'object'
    ? raw.itinerary_details as Record<string, unknown> : {};
  const parsed = parseItiTrack(objectId, {
    ...raw,
    itinerary: { ...itinerary, track: details.track_geojson ?? itinerary.track ?? raw.track ?? details.track },
  });
  const validCoordinate = (coordinate: unknown): coordinate is number[] => Array.isArray(coordinate)
    && typeof coordinate[0] === 'number' && Number.isFinite(coordinate[0]) && Math.abs(coordinate[0]) <= 180
    && typeof coordinate[1] === 'number' && Number.isFinite(coordinate[1]) && Math.abs(coordinate[1]) <= 90;
  const segments = parsed.lines.flatMap((line) => line.type === 'MultiLineString' ? line.coordinates : [line.coordinates])
    .filter((coordinates) => coordinates.length >= 2 && coordinates.every(validCoordinate));
  if (!segments.length) throw new Error('Trace GPX indisponible pour cet itinéraire.');
  const waypoints = parsed.stages.filter((stage) => validCoordinate([stage.lng, stage.lat]))
    .map((stage) => `<wpt lat="${stage.lat}" lon="${stage.lng}">${stage.name ? `<name>${escapeHtml(stage.name)}</name>` : ''}</wpt>`).join('');
  const trackSegments = segments.map((coordinates) => `<trkseg>${coordinates.map(([lng, lat, elevation]) =>
    `<trkpt lat="${lat}" lon="${lng}">${Number.isFinite(elevation) ? `<ele>${elevation}</ele>` : ''}</trkpt>`).join('')}</trkseg>`).join('');
  const name = detail?.name || parsed.name;
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Bertel" xmlns="http://www.topografix.com/GPX/1/1">${waypoints}<trk>${name ? `<name>${escapeHtml(name)}</name>` : ''}${trackSegments}</trk></gpx>`;
}

/**
 * Charge PARESSEUSEMENT la trace GPX d'un itinéraire (PLAN 4.5) — jamais au
 * chargement du drawer, uniquement sur action utilisateur. Appelle
 * `get_object_resource` en `p_track_format:'gpx'` (le bloc `itinerary.track`
 * n'est émis que pour un objet ITI portant une géométrie) et renvoie la trace.
 * Lève une erreur explicite si la trace est absente/vide.
 */
export async function getObjectItineraryGpx(objectId: string, langPrefs: string[]): Promise<string> {
  const session = useSessionStore.getState();
  const client = requireRpcClient();

  if (session.demoMode || !client) {
    return demoItineraryGpx(objectId);
  }

  const { data, error } = await client.schema('api').rpc('get_object_resource', {
    p_object_id: objectId,
    p_lang_prefs: langPrefs,
    p_track_format: 'gpx',
    p_options: {
      fields: [],
      include_stages: true,
      render: false,
      include_private: true,
    },
  });

  if (error) {
    throw error;
  }

  const track = readItineraryTrackFromPayload(data);
  if (!track) {
    throw new Error('Trace GPX indisponible pour cet itinéraire.');
  }
  return track;
}

export async function createObjectPrivateNote(input: {
  objectId: string;
  body: string;
  category: 'general' | 'important' | 'urgent' | 'internal' | 'followup';
  isPinned: boolean;
}): Promise<CreatedObjectPrivateNote> {
  const session = useSessionStore.getState();

  if (session.demoMode) {
    const now = new Date().toISOString();
    return {
      id: `demo-private-note-${Date.now()}`,
      body: input.body,
      audience: 'private',
      category: input.category,
      is_pinned: input.isPinned,
      is_archived: false,
      created_at: now,
      updated_at: now,
      lang: session.langPrefs[0] ?? 'fr',
      created_by: {
        id: session.userId ?? 'demo-user',
        display_name: session.userName || 'Équipe démo',
        avatar_url: null,
        email: session.email || null,
      },
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Connexion backend indisponible pour enregistrer la note d'equipe.");
  }

  if (!session.userId) {
    throw new Error("Impossible d'identifier l'auteur de cette note.");
  }

  const orgId = await getCurrentUserOrgId();
  if (!orgId) {
    throw new Error("Un rattachement a une organisation active est requis pour ajouter une note interne.");
  }

  const { data, error } = await client
    .from('object_private_description')
    .insert({
      object_id: input.objectId,
      org_object_id: orgId,
      body: input.body,
      audience: 'private',
      category: input.category,
      is_pinned: input.isPinned,
      is_archived: false,
      created_by_user_id: session.userId,
    })
    .select('id, body, audience, category, is_pinned, is_archived, created_at, updated_at')
    .single();

  if (error) {
    if (error.message?.toLowerCase().includes('row-level security') || error.code === '42501') {
      throw new Error("Impossible d'enregistrer cette note pour le moment. Verifiez votre organisation active et vos droits d'acces a la fiche.");
    }
    throw error;
  }

  return {
    ...(data as Omit<CreatedObjectPrivateNote, 'created_by'>),
    created_by: {
      id: session.userId,
      display_name: session.userName || session.email || 'Équipe',
      avatar_url: null,
      email: session.email || null,
    },
  };
}

export async function updateObjectPrivateNote(input: {
  noteId: string;
  body: string;
  category: 'general' | 'important' | 'urgent' | 'internal' | 'followup';
  isPinned: boolean;
  isArchived: boolean;
}): Promise<Omit<CreatedObjectPrivateNote, 'created_by'>> {
  const session = useSessionStore.getState();

  if (session.demoMode) {
    const now = new Date().toISOString();
    return {
      id: input.noteId,
      body: input.body,
      audience: 'private',
      category: input.category,
      is_pinned: input.isPinned,
      is_archived: input.isArchived,
      created_at: now,
      updated_at: now,
      lang: session.langPrefs[0] ?? 'fr',
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Connexion backend indisponible pour modifier la note d'equipe.");
  }

  const { data, error } = await client
    .from('object_private_description')
    .update({
      body: input.body,
      category: input.category,
      is_pinned: input.isPinned,
      is_archived: input.isArchived,
    })
    .eq('id', input.noteId)
    .select('id, body, audience, category, is_pinned, is_archived, created_at, updated_at')
    .single();

  if (error) {
    if (error.message?.toLowerCase().includes('row-level security') || error.code === '42501') {
      throw new Error("Impossible de modifier cette note pour le moment.");
    }
    throw error;
  }

  return data as Omit<CreatedObjectPrivateNote, 'created_by'>;
}

export async function deleteObjectPrivateNote(noteId: string): Promise<void> {
  const session = useSessionStore.getState();

  if (session.demoMode) {
    return;
  }

  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Connexion backend indisponible pour supprimer la note d'equipe.");
  }

  const { error } = await client
    .from('object_private_description')
    .delete()
    .eq('id', noteId);

  if (error) {
    if (error.message?.toLowerCase().includes('row-level security') || error.code === '42501') {
      throw new Error("Impossible de supprimer cette note pour le moment.");
    }
    throw error;
  }
}

// Modération P2.1 (§120) : implémentations réelles dans services/moderation.ts (RPC-only —
// api.list/submit/approve/reject_pending_change ; la table pending_change est admin-only en RLS).
// 18a/D9 : + les deux gestes GROUPÉS (api.approve/reject_fiche_submission) de la §7.2.
export {
  listPendingChanges,
  submitPendingChange,
  approvePendingChange,
  rejectPendingChange,
  approveFicheSubmission,
  rejectFicheSubmission,
} from './moderation';

// CRM (§61) : implémentations réelles dans services/crm.ts (RPC-only — voir la spec).
export { listCrmTasks, listCrmTimeline } from './crm';

// TODO: wire to real backend RPC when available
export async function listAuditTemplate(): Promise<AuditQuestion[]> {
  if (useSessionStore.getState().demoMode) return mockAuditQuestions;
  return [];
}

// TODO: wire to real backend RPC when available
export async function listPublicationBoard(): Promise<PublicationCard[]> {
  if (useSessionStore.getState().demoMode) return mockPublicationCards;
  return [];
}

// --- Object creation (B1, decision log §105) ------------------------------------
// Réunion-only platform: new objects carry the 'RUN' region prefix in their generated
// id (e.g. HOTRUN…), matching every existing object, instead of the RPC's 'GEN' fallback.
export const DEFAULT_REGION_CODE = 'RUN';

function mapCreateObjectError(message: string): Error {
  if (/INSEE_|MISSING_LOCATION|INVALID_POSTCODE|COMMUNE_|MISSING_REQUIRED_FIELD:.*(?:commune|code postal)/i.test(message)) {
    return new Error('Vérifiez le code postal et choisissez une commune correspondante.');
  }
  if (/NO_AUTH_CONTEXT|not[ _-]*authenticat/i.test(message)) {
    return new Error('Session expirée — reconnectez-vous pour créer une fiche.');
  }
  if (/FORBIDDEN/i.test(message)) {
    return new Error(
      "Vous n'avez pas la permission de créer une fiche (un rattachement à une organisation active et la permission « create_object » sont requis).",
    );
  }
  if (/INVALID_OBJECT_TYPE/i.test(message)) {
    return new Error("Type de fiche invalide.");
  }
  if (/MISSING_REQUIRED_FIELD/i.test(message)) {
    return new Error('Le nom de la fiche est obligatoire.');
  }
  return new Error("Impossible de créer la fiche pour le moment.");
}

/**
 * Create a brand-new object via the live `api.rpc_create_object` RPC and return its
 * generated id. The RPC forces `status='draft'` + `created_by=auth.uid()` and auto-attaches
 * the creator's ORG as publisher (trigger), so the creator can immediately author the new
 * object in the full-page editor. This is the ONLY object-creation write path.
 */
/**
 * §201 — pose la nature choisie au dialogue de création sur la fiche neuve.
 *
 * `rpc_create_object` ne prend que type/nom/région : sans cette écriture, la
 * nature sélectionnée par l'agent serait silencieusement perdue — exactement le
 * write-trap que l'éditeur s'interdit. Même écrivain que l'éditeur (upsert
 * PostgREST sur `object_taxonomy`, gardé par la même policy canonique), donc
 * aucun second chemin d'écriture n'est introduit.
 *
 * Volontairement SÉPARÉ de `createObject` : la fiche existe déjà quand on
 * arrive ici. Un échec ici ne doit jamais faire croire que la création a
 * échoué — l'appelant le signale sans perdre l'identifiant.
 */
export async function assignObjectTaxonomy(input: {
  objectId: string;
  domain: string;
  code: string;
}): Promise<void> {
  const session = useSessionStore.getState();
  if (session.demoMode) {
    return;
  }

  const client = getApiClient();
  if (!client) {
    throw new Error('Connexion backend indisponible pour enregistrer la nature.');
  }

  const { data: node, error: lookupError } = await client
    .from('ref_code')
    .select('id')
    .eq('domain', input.domain)
    .eq('code', input.code)
    .eq('is_active', true)
    .eq('is_assignable', true)
    .maybeSingle();

  if (lookupError) {
    throw lookupError;
  }
  if (!node?.id) {
    throw new Error(`Nature introuvable ou non assignable (${input.domain}:${input.code}).`);
  }

  const { error } = await client
    .from('object_taxonomy')
    .upsert(
      { object_id: input.objectId, domain: input.domain, ref_code_id: node.id, source: 'create_object_dialog' },
      { onConflict: 'object_id,domain' },
    );

  if (error) {
    throw error;
  }
}

export async function createObject(input: { type: string; name: string; city: string; postcode: string }): Promise<string> {
  const session = useSessionStore.getState();
  if (session.demoMode) {
    return `DEMO-${input.type}-${Date.now()}`;
  }

  const client = getApiClient();
  if (!client) {
    throw new Error('Connexion backend indisponible pour créer la fiche.');
  }

  const { data, error } = await client.schema('api').rpc('rpc_create_object', {
    p_object_type: input.type,
    p_name: input.name,
    p_region_code: DEFAULT_REGION_CODE,
    p_city: input.city.trim(),
    p_postcode: input.postcode.trim(),
  });

  if (error) {
    throw mapCreateObjectError(error.message ?? '');
  }
  if (typeof data !== 'string' || data.length === 0) {
    throw new Error('La création a échoué (aucun identifiant renvoyé).');
  }
  return data;
}
