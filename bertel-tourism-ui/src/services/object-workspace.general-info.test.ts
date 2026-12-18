import { getSupabaseClient } from '../lib/supabase';
import { parseObjectWorkspace } from './object-workspace-parser';
import { saveObjectWorkspaceGeneralInfo } from './object-workspace';

jest.mock('../lib/supabase', () => ({ getSupabaseClient: jest.fn(), getApiClient: jest.fn() }));
jest.mock('../store/session-store', () => ({
  useSessionStore: { getState: () => ({ demoMode: false }), subscribe: jest.fn(() => () => {}) },
}));

const input = {
  ...parseObjectWorkspace({ id: 'TEST', name: 'B', raw: {} }, ['fr']).generalInfo,
  name: 'B', commercialVisibility: 'lapsed',
};

function setup(row: Record<string, string> | null) {
  const write = {
    update: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: row, error: null }),
  };
  jest.mocked(getSupabaseClient).mockReturnValue({ from: () => write } as never);
  return write;
}

it('does not send or compare visibility when only a name is authorized', async () => {
  const write = setup({ id: 'TEST', name: 'B', commercial_visibility: 'suspended' });
  await saveObjectWorkspaceGeneralInfo('TEST', input, { name: 'A' });
  expect(write.update.mock.calls).toEqual([[{ name: 'B' }]]);
  expect(write.eq.mock.calls).toEqual([['id', 'TEST'], ['name', 'A']]);
});

it('leaves a concurrent rename alone on a visibility-only edit', async () => {
  const write = setup({ id: 'TEST', name: 'Peer', commercial_visibility: 'lapsed' });
  await saveObjectWorkspaceGeneralInfo('TEST', input, { commercialVisibility: 'active' });
  expect(write.update.mock.calls).toEqual([[{ commercial_visibility: 'lapsed' }]]);
  expect(write.eq.mock.calls).toEqual([['id', 'TEST'], ['commercial_visibility', 'active']]);
});

it('matches both original values in one statement when both edits are authorized', async () => {
  const write = setup({ id: 'TEST', name: 'B', commercial_visibility: 'lapsed' });
  await saveObjectWorkspaceGeneralInfo('TEST', input, { name: 'A', commercialVisibility: 'active' });
  expect(write.update.mock.calls).toEqual([[{ name: 'B', commercial_visibility: 'lapsed' }]]);
  expect(write.eq.mock.calls).toEqual([['id', 'TEST'], ['name', 'A'], ['commercial_visibility', 'active']]);
  expect(write.select).toHaveBeenCalledWith('id,name,commercial_visibility');
});

it.each([
  null,
  { id: 'OTHER', name: 'B', commercial_visibility: 'lapsed' },
  { id: 'TEST', name: 'Peer', commercial_visibility: 'lapsed' },
  { id: 'TEST', name: 'B', commercial_visibility: 'active' },
])('rejects a missing or mismatched receipt %j', async (row) => {
  setup(row);
  await expect(saveObjectWorkspaceGeneralInfo('TEST', input, { name: 'A', commercialVisibility: 'active' })).rejects.toThrow();
});
