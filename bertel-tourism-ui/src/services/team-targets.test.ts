/** @jest-environment node */
import { getApiClient, getSupabaseClient } from '../lib/supabase';
import { listOrgs, listTeamOrgs } from './orgs';
import { deleteUserAccount, listOrgMembers, listRolePermissions } from './rbac';

jest.mock('../lib/supabase', () => ({ getApiClient: jest.fn(), getSupabaseClient: jest.fn() }));

function answer(data: unknown) {
  const rpc = jest.fn().mockResolvedValue({ data, error: null });
  jest.mocked(getApiClient).mockReturnValue({ schema: () => ({ rpc }) } as never);
  return rpc;
}

test('la sélection partenaire conserve la lecture générale sans utiliser le filtre de gestion d’équipe', async () => {
  const rpc = answer([{ id: ['A'], name: 'Alpha' }]);
  await expect(listOrgs()).resolves.toEqual([expect.objectContaining({ id: 'A', name: 'Alpha' })]);
  await expect(listTeamOrgs()).rejects.toThrow();
  expect(rpc.mock.calls).toEqual([['rpc_list_orgs'], ['rpc_list_orgs']]);
});

test.each(['membership_id', 'user_id'])('rejette %s mal formé avant conversion en texte', async key => {
  answer([{ membership_id: 'm', user_id: 'u', [key]: ['m'] }]);
  await expect(listOrgMembers('A')).rejects.toThrow();
});

test.each(['role_code', 'permission_code'])('rejette un droit sans %s valide', async key => {
  answer([{ role_code: 'viewer', permission_code: 'read', [key]: 1 }]);
  await expect(listRolePermissions('A')).rejects.toThrow();
});

test('les identifiants texte opaques restent intacts', async () => {
  answer([{ membership_id: '002', user_id: '003' }]);
  await expect(listOrgMembers('001')).resolves.toEqual([expect.objectContaining({ membershipId: '002', userId: '003' })]);
  answer([{ role_code: '004', permission_code: '005' }]);
  await expect(listRolePermissions('001')).resolves.toEqual({ '004': ['005'] });
});

const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });

test.each(['legacy', 'valid', 'error', 'missing'])('contrôle après lecture de session (%s)', async mode => {
  const session = { access_token: mode === 'missing' ? '' : 'synthetic', user: { id: 'actor' } };
  const getSession = jest.fn().mockResolvedValue({ data: { session }, error: mode === 'error' ? new Error('unconfirmed') : null });
  jest.mocked(getSupabaseClient).mockReturnValue({ auth: { getSession } } as never);
  const post = globalThis.fetch = jest.fn().mockResolvedValue({ ok: true });
  const result = deleteUserAccount('target', mode === 'legacy' ? undefined : { actorId: 'actor', current: () => true });
  if (mode === 'legacy' || mode === 'valid') {
    await expect(result).resolves.toBeUndefined();
    expect(post.mock.calls).toEqual([['/api/admin/delete-user', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer synthetic' },
      body: JSON.stringify({ userId: 'target' }),
    }]]);
  } else {
    await expect(result).rejects.toThrow('FORBIDDEN');
    expect(post).not.toHaveBeenCalled();
  }
  expect(getSession).toHaveBeenCalledTimes(1);
});
