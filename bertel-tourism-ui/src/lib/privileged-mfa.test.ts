import { requirePrivilegedMfa } from './privileged-mfa';

describe('requirePrivilegedMfa', () => {
  it.each([false, null, undefined, 'true', 1])('rejects non-true answer %p', async (data) => {
    const rpc = jest.fn().mockResolvedValue({ data, error: null });
    await expect(requirePrivilegedMfa({ schema: () => ({ rpc }) } as never)).resolves.toEqual({ ok: false, status: 403, error: 'mfa_required' });
    expect(rpc).toHaveBeenCalledWith('privileged_mfa_allowed', { p_strict: true });
  });
  it('rejects errors even alongside a truthy answer', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: true, error: { message: 'unavailable' } });
    await expect(requirePrivilegedMfa({ schema: () => ({ rpc }) } as never)).resolves.toMatchObject({ ok: false });
  });
  it('rejects a missing migration or network rejection', async () => {
    const rpc = jest.fn().mockRejectedValue(new Error('missing RPC'));
    await expect(requirePrivilegedMfa({ schema: () => ({ rpc }) } as never)).resolves.toMatchObject({ ok: false });
  });
  it('accepts only explicit success, with enrollment mode explicitly requested', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: true, error: null });
    await expect(requirePrivilegedMfa({ schema: () => ({ rpc }) } as never, false)).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith('privileged_mfa_allowed', { p_strict: false });
  });
});
