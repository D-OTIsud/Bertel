import { fetchTypeFactRows, typeFacts, type TypeFactRows } from './explorer-type-facts';
import { getSupabaseClient } from '../lib/supabase';
import { useSessionStore } from '../store/session-store';

jest.mock('../lib/supabase', () => ({ getSupabaseClient: jest.fn() }));

const clientMock = getSupabaseClient as jest.MockedFunction<typeof getSupabaseClient>;
const NOW = new Date('2026-12-01T08:00:00+04:00');
const rows = (over: Partial<TypeFactRows>): TypeFactRows => ({ fmaIds: [], itiIds: [], fma: [], occurrences: [], iti: [], ...over });
const plain = (value: string | undefined) => value?.replace(/\s/g, ' ');
const event = (start: string | null, end: string | null = start, recurring = false) =>
  ({ object_id: 'f', event_start_date: start, event_end_date: end, is_recurring: recurring });
const occurrence = (start: string, state = 'scheduled') => ({ object_id: 'f', start_at: start, end_at: start, state });
const fact = (over: Partial<TypeFactRows>) => plain(typeFacts(rows({ fmaIds: ['f'], ...over }), NOW).f);

describe('typeFacts — date d’un événement', () => {
  it.each([
    ['un seul jour', '2026-12-14', '2026-12-14', '14 déc.'],
    ['sans date de fin', '2026-12-14', null, '14 déc.'],
    ['dans le même mois', '2026-12-14', '2026-12-16', '14–16 déc.'],
    ['l’an prochain', '2027-01-09', '2027-01-09', '9 janv. 2027'],
  ])('%s', (_label, start, end, expected) => {
    expect(fact({ fma: [event(start, end)] })).toBe(expected);
  });

  it('prend la prochaine occurrence, à la date du lieu', () => {
    // 21 h 30 UTC le 4 = 1 h 30 le 5 à La Réunion.
    expect(fact({ occurrences: [occurrence('2026-11-01T10:00:00+00:00'), occurrence('2026-12-04T21:30:00+00:00')] })).toBe('5 déc.');
  });

  it.each([
    ['passé', { fma: [event('2026-01-10', '2026-01-11')] }, 'Terminé le 11 janv.'],
    ['passé malgré une séance annulée à une autre date', { fma: [event('2026-01-10', '2026-01-11')], occurrences: [occurrence('2026-01-05', 'cancelled')] }, 'Terminé le 11 janv.'],
    ['récurrent sans prochaine date', { fma: [event('2026-01-10', '2026-01-10', true)] }, 'Événement récurrent'],
    ['annulé', { fma: [event('2026-12-20')], occurrences: [occurrence('2026-12-20', 'cancelled')] }, 'Annulé'],
    ['sans aucune date', {}, 'Date non renseignée'],
  ])('dit clairement un événement %s', (_label, over, expected) => {
    expect(fact(over)).toBe(expected);
  });

  it.each([
    ['les occurrences manquent mais la date principale est à venir', { fma: [event('2026-12-14')], occurrences: null }, '14 déc.'],
    ['la date principale manque mais une occurrence est à venir', { fma: null, occurrences: [occurrence('2026-12-14')] }, '14 déc.'],
    ['les occurrences manquent et la date principale est passée', { fma: [event('2026-01-10')], occurrences: null }, undefined],
    ['la date principale manque et rien n’est à venir', { fma: null, occurrences: [] }, undefined],
    ['les deux lectures échouent', { fma: null, occurrences: null }, undefined],
  ])('si %s, ne garde que ce qui est établi', (_label, over, expected) => {
    expect(fact(over)).toBe(expected);
  });
});

describe('typeFacts — parcours d’un itinéraire', () => {
  const route = (values: Record<string, unknown>) => plain(typeFacts(rows({ itiIds: ['i'], iti: [{ object_id: 'i', ...values }] }), NOW).i);

  it.each([
    [{ distance_km: 8.4, duration_min: 192, difficulty_level: 3 }, '8,4 km · 3 h 12 · niveau moyen'],
    [{ distance_km: '12', duration_min: null, difficulty_level: null }, '12 km · durée non renseignée'],
    [{ distance_km: null, duration_min: 45, difficulty_level: 0 }, '45 min · distance non renseignée'],
    [{ distance_km: null, duration_min: 0, difficulty_level: 2 }, 'Parcours non renseigné · niveau facile'],
    [{ distance_km: null, duration_min: null, difficulty_level: 9 }, 'Parcours non renseigné'],
  ])('%p', (values, expected) => {
    expect(route(values)).toBe(expected);
  });

  it('dit qu’un itinéraire sans ligne n’est pas renseigné, mais rien si la lecture échoue', () => {
    expect(plain(typeFacts(rows({ itiIds: ['i'] }), NOW).i)).toBe('Parcours non renseigné');
    expect(typeFacts(rows({ itiIds: ['i'], iti: null }), NOW)).toEqual({});
  });
});

describe('fetchTypeFactRows — un lot par table, jamais une requête par carte', () => {
  afterEach(() => {
    useSessionStore.setState(useSessionStore.getInitialState(), true);
    clientMock.mockReset();
  });

  function fakeClient(failures: Record<string, 'error' | 'reject'> = {}) {
    const calls: [string, string, string[]][] = [];
    const client = {
      from: (table: string) => ({
        select: () => ({
          in: (column: string, ids: string[]) => {
            calls.push([table, column, ids]);
            const result = failures[table] === 'reject'
              ? Promise.reject(new Error('réseau'))
              : Promise.resolve({ data: [{ object_id: ids[0] }], error: failures[table] ? { message: 'refusé' } : null });
            return Object.assign(result, { abortSignal: () => result });
          },
        }),
      }),
    };
    clientMock.mockReturnValue(client as unknown as ReturnType<typeof getSupabaseClient>);
    return calls;
  }

  it('lit les trois tables en filtrant sur les seules fiches demandées', async () => {
    useSessionStore.setState({ demoMode: false });
    const calls = fakeClient();
    await fetchTypeFactRows(['f1', 'f2'], ['i1']);
    expect(calls).toEqual([
      ['object_fma', 'object_id', ['f1', 'f2']],
      ['object_fma_occurrence', 'object_id', ['f1', 'f2']],
      ['object_iti', 'object_id', ['i1']],
    ]);
  });

  it('ne lit pas une table sans fiche concernée', async () => {
    useSessionStore.setState({ demoMode: false });
    const calls = fakeClient();
    await fetchTypeFactRows([], ['i1']);
    expect(calls.map(([table]) => table)).toEqual(['object_iti']);
  });

  it('une lecture en échec n’efface pas les deux autres', async () => {
    useSessionStore.setState({ demoMode: false });
    fakeClient({ object_fma_occurrence: 'error', object_iti: 'reject' });
    await expect(fetchTypeFactRows(['f1'], ['i1'])).resolves.toMatchObject({
      fma: [{ object_id: 'f1' }], occurrences: null, iti: null,
    });
  });

  it('en démonstration, rend les exemples sans appeler la base', async () => {
    useSessionStore.setState({ demoMode: true });
    const result = await fetchTypeFactRows(['EVTRUN000000005'], ['ITIRUN000000003']);
    expect(clientMock).not.toHaveBeenCalled();
    const facts = typeFacts(result);
    expect(plain(facts.ITIRUN000000003)).toBe('8,4 km · 3 h 12 · niveau moyen');
    expect(facts.EVTRUN000000005).not.toMatch(/non renseignée|Terminé/);
  });
});
