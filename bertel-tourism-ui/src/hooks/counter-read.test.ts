import { QueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '../lib/supabase';
import { getObjectWorkspaceTaxonomyModule, type ObjectWorkspaceResource } from '../services/object-workspace';
import type { RefCodeRow, ReferenceCatalogs } from '../services/reference-catalogs';
import { useSessionStore } from '../store/session-store';
import { allowAll, fullModulesFixture } from '../features/object-editor/sections/section-fixture.test-utils';
import { computeOverallCompletion, computeUnstaffedCounterDisplay } from '../features/object-editor/editor-completion';
import { REFERENCE_CATALOGS_QUERY_KEY } from './useReferenceCatalogsQuery';
import { THESAURUS_GENERATION_QUERY_KEY } from './useThesaurusGeneration';
import { counterScope, excludesCounter, readWithCounterEvidence } from './counter-read';

jest.mock('../lib/supabase', () => ({ getSupabaseClient: jest.fn(), getApiClient: jest.fn() }));

const domain = 'taxonomy_spu';
const key = ['object-workspace', 'fixture', ['fr'], '101'];
const catalogKey = [...REFERENCE_CATALOGS_QUERY_KEY, '101'];
const water = 'drinking_water';
const toilets = 'public_toilets';
const office = 'tourist_info_office';
const initial = useSessionStore.getState();
let client: QueryClient;
let catalogs: ReferenceCatalogs;
const source = jest.fn();

beforeEach(() => {
  useSessionStore.setState({
    status: 'ready', userId: 'agent', demoMode: false,
    authAuthority: { userId: 'agent', epoch: 1, hydrated: true },
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(THESAURUS_GENERATION_QUERY_KEY, '101');
  catalogs = {
    tables: { ref_code_domain_registry: [{ domain, object_type: 'SPU', is_taxonomy: true, is_active: true }] },
    refCodeByDomain: {
      [domain]: [water, toilets, office].map(code => ({
        id: 'node-' + code, domain, name: code, code, is_assignable: true, is_active: true, position: 1,
      })),
    },
    vocabularyRelease: 101,
  };
  client.setQueryData(catalogKey, catalogs);
  source.mockReset();
  const chain = { select() { return this; }, eq() { return this; }, order: source };
  jest.mocked(getSupabaseClient).mockReturnValue({ from: () => chain } as unknown as ReturnType<typeof getSupabaseClient>);
});

afterEach(() => {
  client.clear();
  useSessionStore.setState(initial);
});

async function read(...codes: string[]) {
  source.mockResolvedValueOnce({
    data: codes.map(code => ({ domain, id: 'row-' + code, ref_code_id: 'node-' + code })),
    error: null,
  });
  await client.fetchQuery({
    queryKey: key,
    queryFn: () => readWithCounterEvidence(client, key, async start => {
      const detail = { id: 'fixture', name: 'Service', type: 'SPU', raw: {} };
      const modules = fullModulesFixture();
      modules.characteristics.selectedAmenityCodes = [];
      modules.taxonomy = await getObjectWorkspaceTaxonomyModule(detail.id, modules.taxonomy, catalogs, 'SPU', start?.());
      return { ...detail, detail, modules, permissions: allowAll };
    }),
  });
  // The observer receives the structurally shared cache value, unlike the query function.
  return client.getQueryData<ObjectWorkspaceResource>(key)!;
}

function omit(resource: ObjectWorkspaceResource) {
  return excludesCounter(client, key, resource, resource.modules.taxonomy, counterScope(useSessionStore.getState()));
}

it.each([water, toilets])('preserves the draft, rejects ambiguous %s even with identical data', async code => {
  const clean = await read(code);
  const bytes = JSON.stringify(clean);
  expect(omit(clean)).toBe(true);
  const normal = computeOverallCompletion(clean.modules, 'SRV', 'SPU');
  expect(computeUnstaffedCounterDisplay(clean.modules)).toBeGreaterThan(normal);
  expect(computeOverallCompletion(clean.modules, 'SRV', 'SPU')).toBe(normal);
  expect(JSON.stringify(clean)).toBe(bytes);
  const conflict = await read(office, code);
  expect(conflict).toBe(clean);
  expect(omit(conflict)).toBe(false);
  expect(source).toHaveBeenCalledTimes(2);
});

it.each<Partial<RefCodeRow>>([
  { is_active: false }, { is_active: undefined }, { is_assignable: false }, { is_assignable: undefined },
  { thesaurus_assignable: false }, { thesaurus_lifecycle: 'retired' }, { thesaurus_lifecycle: 'deprecated' },
])('retains the counter for disabled or uncertain catalog evidence %#', async overrides => {
  Object.assign(catalogs.refCodeByDomain[domain][0], overrides);
  expect(omit(await read(water))).toBe(false);
});

it('keeps tourist offices and empty assignments unchanged', async () => {
  expect(omit(await read(office))).toBe(false);
  expect(omit(await read())).toBe(false);
});

it('rejects stale catalog, manual cache writes and a different auth epoch', async () => {
  const original = await read(water);
  expect(omit(original)).toBe(true);
  client.setQueryData(key, original);
  expect(omit(original)).toBe(false);
  expect(omit(await read(water))).toBe(true);
  useSessionStore.setState({ authAuthority: { userId: 'agent', epoch: 2, hydrated: true } });
  expect(omit(original)).toBe(false);
  expect(omit(await read(water))).toBe(true);
  client.setQueryData(catalogKey, { ...catalogs, failedTables: ['ref_code'] });
  expect(omit(original)).toBe(false);
});
