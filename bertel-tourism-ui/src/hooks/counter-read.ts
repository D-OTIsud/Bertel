import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { sessionQueryScopeKey } from '../app/session-query-cache';
import { useSessionStore } from '../store/session-store';
import { captureCounterEvidence, isUnstaffedCounter, matchesAssignment, type CounterEvidence } from '../services/counter-evidence';
import type { ObjectWorkspaceResource, TaxonomyReadObserver } from '../services/object-workspace';
import type { ReferenceCatalogs } from '../services/reference-catalogs';
import { REFERENCE_CATALOGS_QUERY_KEY } from './useReferenceCatalogsQuery';
import { THESAURUS_GENERATION_QUERY_KEY } from './useThesaurusGeneration';

export type StartWorkspaceRead = (catalogs?: ReferenceCatalogs) => TaxonomyReadObserver;
type RoomRead = { generation: string; catalogState: WeakSet<object> };
type Read = { scope: string; proof?: CounterEvidence; rooms?: RoomRead };
const pending = new WeakMap<object, Read>();
const accepted = new WeakMap<object, Read>();
const observed = new WeakSet<QueryClient>();

export function counterScope(s: ReturnType<typeof useSessionStore.getState>) {
  if (!s?.userId || s.status !== 'ready' || s.demoMode || !s.authAuthority?.hydrated
    || s.authAuthority.userId !== s.userId) return '';
  return sessionQueryScopeKey(s) + '/' + s.authAuthority.epoch;
}

// React Query may reuse the previous workspace object when two different
// replies project to identical data. Bind proof to the accepted state instead.
export async function readWithCounterEvidence(
  client: QueryClient, key: QueryKey, load: (start?: StartWorkspaceRead) => Promise<ObjectWorkspaceResource>,
) {
  const scope = counterScope(useSessionStore.getState());
  if (!scope || key.length !== 4) return load();
  const cache = client.getQueryCache();
  const query = cache.find({ queryKey: key, exact: true });
  if (!query) return load();
  if (!observed.has(client)) {
    observed.add(client);
    cache.subscribe(event => {
      if (event.type !== 'updated' && event.type !== 'removed') return;
      const read = pending.get(event.query);
      if (!read) return;
      pending.delete(event.query);
      if (event.type === 'updated' && event.action.type === 'success' && !event.action.manual
        && (read.proof || read.rooms) && read.scope === counterScope(useSessionStore.getState())) {
        accepted.set(event.query.state, read);
      }
    });
  }
  const read: Read = { scope };
  pending.set(query, read);
  let proof: CounterEvidence | undefined;
  let rooms: RoomRead | undefined;
  const workspace = await load(catalogs => {
    rooms = confirmMeetingFacet(client, key[3], catalogs);
    // Each vocabulary retry must replace, not inherit, the prior candidate.
    proof = undefined;
    return (...args) => { proof = captureCounterEvidence(...args); };
  });
  if (proof && workspace.id === key[1] && workspace.type === 'SPU'
    && proof.objectId === workspace.id && proof.generation === key[3]
    && matchesAssignment(workspace.modules.taxonomy, proof)) read.proof = proof;
  if (rooms && workspace.type === 'LOI' && workspace.id === key[1]
    && workspace.detail?.id === workspace.id && workspace.detail.type === 'LOI') read.rooms = rooms;
  return workspace;
}

// Match the exact cache entry used by this attempt, before the loader starts its room read.
function confirmMeetingFacet(client: QueryClient, generation: unknown, catalogs?: ReferenceCatalogs): RoomRead | undefined {
  if (typeof generation !== 'string' || !/^\d+$/.test(generation) || !catalogs
    || !['string', 'number'].includes(typeof catalogs.vocabularyRelease) || String(catalogs.vocabularyRelease) !== generation
    || (catalogs.failedTables && (!Array.isArray(catalogs.failedTables) || catalogs.failedTables.includes('ref_facet_applicability')))) return;
  const state = client.getQueryState([...REFERENCE_CATALOGS_QUERY_KEY, generation]);
  if (state?.data !== catalogs || state.status !== 'success' || state.isInvalidated || state.fetchStatus !== 'idle') return;
  const rows = catalogs.tables?.ref_facet_applicability;
  if (!Array.isArray(rows) || rows.filter(row =>
    row?.facet_table === 'object_meeting_room' && row.object_type === 'LOI').length !== 1) return;
  return { generation, catalogState: new WeakSet([state]) };
}

export function hasCurrentMeetingRead(client: QueryClient, key: QueryKey, resource: ObjectWorkspaceResource, scope: string) {
  if (!scope || !key || key[0] !== 'object-workspace' || key[1] !== resource.id || resource.type !== 'LOI'
    || scope !== counterScope(useSessionStore.getState())) return false;
  const state = client.getQueryState(key);
  if (!state || state.data !== resource || state.status !== 'success' || state.isInvalidated || state.fetchStatus !== 'idle') return false;
  const read = accepted.get(state);
  if (!read?.rooms || read.scope !== scope || read.rooms.generation !== key[3]) return false;
  const generation = client.getQueryState(THESAURUS_GENERATION_QUERY_KEY);
  const registry = client.getQueryState([...REFERENCE_CATALOGS_QUERY_KEY, read.rooms.generation]);
  return generation?.status === 'success' && !generation.isInvalidated && generation.data === read.rooms.generation
    && !!registry && read.rooms.catalogState.has(registry);
}

export function excludesCounter(
  client: QueryClient, key: QueryKey, resource: ObjectWorkspaceResource,
  draft: ObjectWorkspaceResource['modules']['taxonomy'], scope: string,
) {
  if (!scope || resource.type !== 'SPU' || !key || scope !== counterScope(useSessionStore.getState())) return false;
  const state = client.getQueryState(key);
  if (!state || state.data !== resource || state.status !== 'success'
    || state.fetchStatus !== 'idle' || state.isInvalidated) return false;
  const read = accepted.get(state);
  if (!read?.proof || read.scope !== scope || read.proof.objectId !== resource.id
    || read.proof.generation !== client.getQueryData(THESAURUS_GENERATION_QUERY_KEY)) return false;
  const catalog = client.getQueryState<ReferenceCatalogs>([...REFERENCE_CATALOGS_QUERY_KEY, read.proof.generation]);
  return catalog?.status === 'success' && !catalog.isInvalidated && catalog.fetchStatus === 'idle'
    && !!catalog.data && read.proof.catalog.has(catalog.data) && isUnstaffedCounter(draft, read.proof);
}
