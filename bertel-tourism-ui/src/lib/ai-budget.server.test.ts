/** @jest-environment node */
import type { SupabaseClient } from '@supabase/supabase-js';
import { AiBudgetError, withAiBudget } from './ai-budget.server';
jest.mock('server-only', () => ({}));

const envelope = { provider: 'https://provider.invalid/v1', model: 'synthetic', inputBytes: 120, imageCount: 1, maxOutputTokens: 256 };
const call = jest.fn();
const server = { schema: () => ({ rpc: (name: string, args: unknown) => ({ abortSignal: () => call(name, args) }) }) } as unknown as SupabaseClient;
const send = jest.fn();
const originalFetch = global.fetch;
const alertFetch = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  process.env.AI_BUDGET_ALERT_WEBHOOK_URL = 'https://alerts.invalid/budget';
  global.fetch = alertFetch;
  alertFetch.mockResolvedValue(new Response(null, { status: 204 }));
  call.mockImplementation(async (name: string) => ({ data: name === 'reserve_ai_budget' ? { allowed: true, alert: false } : true, error: null }));
  send.mockImplementation(async () => new Response('{}', { headers: { 'content-type': 'application/json' } }));
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); delete process.env.AI_BUDGET_ALERT_WEBHOOK_URL; });

it('closes before the counter or provider when operational configuration is absent', async () => {
  delete process.env.AI_BUDGET_ALERT_WEBHOOK_URL;
  await expect(withAiBudget(server, envelope, send)).rejects.toMatchObject({ code: 'ai_budget_unavailable' });
  expect(call).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
});
it.each([
  [{ allowed: false, reason: 'exhausted' }, 'ai_budget_exhausted'],
  [{ allowed: false, reason: 'unbounded' }, 'ai_cost_unbounded'],
  [{ allowed: false, reason: 'unavailable' }, 'ai_budget_unavailable'],
  [{ allowed: true }, 'ai_budget_unavailable'],
] as const)('never pays after rejected or malformed admission %j', async (data, code) => {
  call.mockResolvedValue({ data, error: null });
  await expect(withAiBudget(server, envelope, send)).rejects.toMatchObject({ code });
  expect(send).not.toHaveBeenCalled();
});
it('closes and signals on counter failure', async () => {
  call.mockRejectedValue(new Error('synthetic unavailable'));
  await expect(withAiBudget(server, envelope, send)).rejects.toBeInstanceOf(AiBudgetError);
  expect(send).not.toHaveBeenCalled(); expect(alertFetch).toHaveBeenCalledTimes(1);
});
it('requires delivered threshold alert before paid work, without releasing reservation', async () => {
  call.mockResolvedValue({ data: { allowed: true, alert: true }, error: null });
  alertFetch.mockRejectedValue(new Error('synthetic alert failure'));
  await expect(withAiBudget(server, envelope, send)).rejects.toMatchObject({ code: 'ai_budget_unavailable' });
  expect(call).toHaveBeenCalledTimes(1); expect(send).not.toHaveBeenCalled();
});
it('keeps the complete reservation after ambiguous physical send, never retries internally', async () => {
  send.mockRejectedValue(new Error('synthetic timeout after provider acceptance'));
  await expect(withAiBudget(server, envelope, send)).rejects.toThrow('synthetic timeout');
  expect(call).toHaveBeenCalledTimes(1); expect(send).toHaveBeenCalledTimes(1);
});
it('gives each physical attempt a fresh reservation', async () => {
  await withAiBudget(server, envelope, send); await withAiBudget(server, envelope, send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(call.mock.calls[0][1].p_id).not.toBe(call.mock.calls[1][1].p_id);
  expect(call.mock.calls[0][1]).toMatchObject({ p_provider: envelope.provider, p_model: envelope.model, p_input_bytes: 120, p_images: 1, p_output_tokens: 256 });
});
it('reconciles complete coherent usage and preserves the response for its caller', async () => {
  const body = { object: 'chat.completion', choices: [{ finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 } };
  send.mockResolvedValue(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }));
  const response = await withAiBudget(server, envelope, send);
  expect(await response.json()).toEqual(body);
  expect(call.mock.calls[1]).toEqual(['reconcile_ai_budget', { p_id: call.mock.calls[0][1].p_id, p_input_tokens: 100, p_output_tokens: 30 }]);
});
it.each([
  { usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 121 } },
  { usage: { prompt_tokens: 100, completion_tokens: 20 } },
  { usage: { prompt_tokens: -1, completion_tokens: 20, total_tokens: 19 } },
  { usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } },
  { content: 'no usage returned' },
])('keeps reservation for incomplete/untrustworthy usage %j', async (body) => {
  send.mockResolvedValue(new Response(JSON.stringify({ object: 'chat.completion', choices: [{ finish_reason: 'stop' }], ...body }), { headers: { 'content-type': 'application/json' } }));
  await withAiBudget(server, envelope, send); expect(call).toHaveBeenCalledTimes(1);
});
it('retains the maximum for unfinished completions or excessively large provider replies', async () => {
  for (const body of [
    { object: 'chat.completion', choices: [{ finish_reason: null }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
    { object: 'chat.completion', choices: [{ finish_reason: 'stop' }], text: 'x'.repeat(262145), usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
  ]) {
    call.mockClear();
    send.mockResolvedValue(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }));
    await withAiBudget(server, envelope, send); expect(call).toHaveBeenCalledTimes(1);
  }
});
it('retains the reservation and reports failed reconciliation without repeating paid work', async () => {
  call.mockImplementation(async (name: string) => {
    if (name === 'reconcile_ai_budget') throw new Error('synthetic database outage');
    return { data: { allowed: true, alert: false }, error: null };
  });
  send.mockResolvedValue(new Response(JSON.stringify({ object: 'chat.completion', choices: [{ finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }), { headers: { 'content-type': 'application/json' } }));
  expect((await withAiBudget(server, envelope, send)).ok).toBe(true);
  expect(send).toHaveBeenCalledTimes(1); expect(alertFetch).toHaveBeenCalledTimes(1);
});
it('does not reconcile HTTP errors even if they contain usage', async () => {
  send.mockResolvedValue(new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }), { status: 500, headers: { 'content-type': 'application/json' } }));
  await withAiBudget(server, envelope, send); expect(call).toHaveBeenCalledTimes(1);
});
