/** @jest-environment node */
import { authorizeAdminRoute, sharesActiveOrg } from './_authorize';

jest.mock('@/lib/supabase-server', () => ({ getServerSupabaseClient: jest.fn() }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
import { getServerSupabaseClient } from '@/lib/supabase-server';
import { createClient } from '@supabase/supabase-js';

const mockedServer = jest.mocked(getServerSupabaseClient);
const mockedCreate = jest.mocked(createClient);

function req(headers: Record<string, string>): never {
  return { headers: new Headers(headers), url: 'https://app.test/api/admin/x' } as never;
}

/** Client "en tant qu'appelant" dont la sonde répond superuser / rang. */
function callerProbe(isSuper: unknown, rank: unknown, mfa: unknown = true) {
  const rpc = jest.fn()
    .mockResolvedValueOnce({ data: isSuper, error: null })
    .mockResolvedValueOnce({ data: rank, error: null })
    .mockResolvedValueOnce({ data: mfa, error: null });
  return { schema: () => ({ rpc }) };
}

function serverWithUser(id: string) {
  return { auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id } }, error: null }) } };
}

describe('authorizeAdminRoute', () => {
  it('refuse un rang non fini sans essayer la garde MFA', async () => {
    mockedServer.mockReturnValue(serverWithUser('admin') as never);
    const caller = callerProbe(false, Infinity);
    mockedCreate.mockReturnValue(caller as never);
    const auth = await authorizeAdminRoute(req({ authorization: 'Bearer t' }));
    expect(auth.ok).toBe(false);
    expect(caller.schema().rpc).not.toHaveBeenCalledWith('privileged_mfa_allowed', expect.anything());
  });
  it('refuse une erreur RBAC même avec une réponse superuser true', async () => {
    mockedServer.mockReturnValue(serverWithUser('admin') as never);
    const rpc = jest.fn().mockResolvedValueOnce({ data: true, error: { message: 'untrusted' } })
      .mockResolvedValueOnce({ data: 50, error: null });
    mockedCreate.mockReturnValue({ schema: () => ({ rpc }) } as never);
    const auth = await authorizeAdminRoute(req({ authorization: 'Bearer t' }));
    expect(auth.ok).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it('refuse un administrateur sans validation MFA lorsque la politique le requiert', async () => {
    mockedServer.mockReturnValue(serverWithUser('admin') as never);
    const caller = callerProbe(true, 50, false);
    mockedCreate.mockReturnValue(caller as never);
    const auth = await authorizeAdminRoute(req({ authorization: 'Bearer t' }));
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(403);
    expect(caller.schema().rpc).toHaveBeenLastCalledWith('privileged_mfa_allowed', { p_strict: false });
  });
  beforeEach(() => {
    mockedServer.mockReset();
    mockedCreate.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
  });

  it('500 quand la service key est absente', async () => {
    mockedServer.mockReturnValue(null);
    const auth = await authorizeAdminRoute(req({ authorization: 'Bearer t' }));
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(500);
  });

  it('401 sans en-tête Bearer', async () => {
    mockedServer.mockReturnValue({ auth: {} } as never);
    const auth = await authorizeAdminRoute(req({}));
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(401);
  });

  it('401 quand le JWT ne résout aucun utilisateur', async () => {
    mockedServer.mockReturnValue({
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: null }, error: null }) },
    } as never);
    const auth = await authorizeAdminRoute(req({ authorization: 'Bearer t' }));
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(401);
  });

  it('403 quand l’appelant n’est ni superuser ni admin de rang suffisant', async () => {
    mockedServer.mockReturnValue(serverWithUser('admin') as never);
    mockedCreate.mockReturnValue(callerProbe(false, 20) as never);
    const auth = await authorizeAdminRoute(req({ authorization: 'Bearer t' }));
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(403);
  });

  it('accepte un superuser et rend son identité', async () => {
    mockedServer.mockReturnValue(serverWithUser('admin') as never);
    mockedCreate.mockReturnValue(callerProbe(true, null) as never);
    const auth = await authorizeAdminRoute(req({ authorization: 'Bearer t' }));
    expect(auth.ok).toBe(true);
    if (auth.ok) {
      expect(auth.callerId).toBe('admin');
      expect(auth.isSuper).toBe(true);
      expect(auth.rank).toBe(0);
    }
  });

  it('accepte un admin d’ORG de rang 30 sans statut superuser', async () => {
    mockedServer.mockReturnValue(serverWithUser('admin') as never);
    mockedCreate.mockReturnValue(callerProbe(false, 30) as never);
    const auth = await authorizeAdminRoute(req({ authorization: 'Bearer t' }));
    expect(auth.ok).toBe(true);
    if (auth.ok) {
      expect(auth.isSuper).toBe(false);
      expect(auth.rank).toBe(30);
    }
  });
});

describe('sharesActiveOrg', () => {
  function serverWithMemberships(rows: Array<{ user_id: string; org_object_id: string }>) {
    const eq = jest.fn().mockResolvedValue({ data: rows, error: null });
    const inFn = jest.fn().mockReturnValue({ eq });
    const select = jest.fn().mockReturnValue({ in: inFn });
    return { from: jest.fn().mockReturnValue({ select }) } as never;
  }

  it('vrai quand les deux comptes partagent une ORG active', async () => {
    const server = serverWithMemberships([
      { user_id: 'a', org_object_id: 'ORG1' },
      { user_id: 'b', org_object_id: 'ORG1' },
    ]);
    await expect(sharesActiveOrg(server, 'a', 'b')).resolves.toBe(true);
  });

  it('faux quand les ORG diffèrent', async () => {
    const server = serverWithMemberships([
      { user_id: 'a', org_object_id: 'ORG1' },
      { user_id: 'b', org_object_id: 'ORG2' },
    ]);
    await expect(sharesActiveOrg(server, 'a', 'b')).resolves.toBe(false);
  });

  it('faux quand la cible n’a aucun membership actif', async () => {
    const server = serverWithMemberships([{ user_id: 'a', org_object_id: 'ORG1' }]);
    await expect(sharesActiveOrg(server, 'a', 'b')).resolves.toBe(false);
  });
});
