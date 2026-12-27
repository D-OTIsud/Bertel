jest.mock('../lib/supabase', () => ({ getApiClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('../store/session-store', () => ({
  useSessionStore: {
    getState: jest.fn(() => ({ demoMode: false })),
    subscribe: jest.fn(() => () => {}),
  },
}));

import { getApiClient } from '../lib/supabase';
import { getObjectResource } from './rpc';

const mockGetApiClient = getApiClient as jest.Mock;

// Ni get_object_with_deep_data ni get_object_resource ne rendent le fuseau de la fiche.
describe('getObjectResource : fuseau de l’établissement', () => {
  const rpc = jest.fn();
  const maybeSingle = jest.fn();
  const eq = jest.fn(() => ({ maybeSingle }));
  const select = jest.fn(() => ({ eq }));
  const from = jest.fn(() => ({ select }));

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockGetApiClient.mockReturnValue({ schema: () => ({ rpc }), from });
    maybeSingle.mockResolvedValue({ data: { business_timezone: 'Pacific/Tahiti' }, error: null });
  });

  afterEach(() => jest.restoreAllMocks());

  it('une lecture groupée sans horaires (impression de la sélection) ne demande pas le fuseau', async () => {
    rpc.mockResolvedValue({ data: { object: { id: 'o1', name: 'Fiche' } }, error: null });

    await getObjectResource('o1', ['fr'], { businessTimezone: false });

    expect(from).not.toHaveBeenCalled();
  });

  it('joint le fuseau de la fiche publiée, à côté de l’état envoyé par le serveur', async () => {
    rpc.mockResolvedValue({ data: { object: { id: 'o1', name: 'Fiche' }, open_now: true }, error: null });

    const detail = await getObjectResource('o1', ['fr']);

    expect(detail.raw.open_now).toBe(true);
    expect(detail.raw.business_timezone).toBe('Pacific/Tahiti');
    expect(from).toHaveBeenCalledWith('object');
    expect(select).toHaveBeenCalledWith('business_timezone');
    expect(eq).toHaveBeenCalledWith('id', 'o1');
  });

  it('le joint aussi à la lecture de secours', async () => {
    rpc.mockImplementation((name: string) => Promise.resolve(name === 'get_object_with_deep_data'
      ? { data: null, error: { message: 'indisponible' } }
      : { data: { id: 'o1', name: 'Fiche' }, error: null }));

    const detail = await getObjectResource('o1', ['fr']);

    expect(detail.raw.business_timezone).toBe('Pacific/Tahiti');
  });

  it('une lecture du fuseau refusée laisse la fiche s’ouvrir', async () => {
    rpc.mockResolvedValue({ data: { object: { id: 'o1', name: 'Fiche' } }, error: null });
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'refus' } });

    const detail = await getObjectResource('o1', ['fr']);

    expect(detail.name).toBe('Fiche');
    expect(detail.raw).not.toHaveProperty('business_timezone');
  });
});
