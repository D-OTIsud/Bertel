/** @jest-environment node */
jest.mock('server-only', () => ({}));
import { resolveActiveAiProvider, isAiServiceReady } from './ai-provider.server';

const rpc = jest.fn();
const server = { schema: () => ({ rpc }) } as never;
const signal = new AbortController().signal;
const valid = {
  api_kind: 'openai_compatible', base_url: 'https://ollama.example/v1', model: 'qwen2.5',
  max_output_tokens: 2048, extra: null, api_key: null,
};

beforeEach(() => { rpc.mockReset(); process.env.BERTEL_AI_MODE = 'open'; process.env.BERTEL_AI_APPROVED_BASE_URLS = JSON.stringify([valid.base_url]); });
afterEach(() => { delete process.env.BERTEL_AI_MODE; delete process.env.BERTEL_AI_APPROVED_BASE_URLS; });

it('accepts a valid OpenAI-compatible local provider without a key', async () => {
  rpc.mockReturnValue({ abortSignal: jest.fn().mockResolvedValue({ data: [valid], error: null }) });
  await expect(resolveActiveAiProvider(server, signal)).resolves.toEqual({
    config: { apiKind: 'openai_compatible', baseUrl: valid.base_url, model: valid.model, maxOutputTokens: 2048, extra: null },
    apiKey: null,
  });
});

it('does not expose free-form provider options to adapters', async () => {
  const extra = { temperature: 0.2, seed: 7, logit_bias: { '21': -1 } };
  rpc.mockReturnValue({ abortSignal: jest.fn().mockResolvedValue({ data: [{ ...valid, extra }], error: null }) });
  await expect(resolveActiveAiProvider(server, signal)).resolves.toEqual({
    config: { apiKind: 'openai_compatible', baseUrl: valid.base_url, model: valid.model, maxOutputTokens: 2048, extra: null },
    apiKey: null,
  });
});

it.each([
  { ...valid, api_kind: 'anthropic' },
  { ...valid, base_url: 'ftp://provider.example' },
  { ...valid, model: '   ' },
  { ...valid, extra: [] },
  { ...valid, max_output_tokens: 255.5 },
  { ...valid, max_output_tokens: Number.MAX_SAFE_INTEGER + 1 },
])('fails closed for an unsupported or incomplete provider: %p', async (row) => {
  rpc.mockReturnValue({ abortSignal: jest.fn().mockResolvedValue({ data: [row], error: null }) });
  await expect(resolveActiveAiProvider(server, signal)).resolves.toBeNull();
});

it('returns null when no provider is active and surfaces only the generic config failure', async () => {
  rpc.mockReturnValueOnce({ abortSignal: jest.fn().mockResolvedValue({ data: [], error: null }) });
  await expect(resolveActiveAiProvider(server, signal)).resolves.toBeNull();
  rpc.mockReturnValueOnce({ abortSignal: jest.fn().mockResolvedValue({ data: null, error: { message: 'secret detail' } }) });
  await expect(resolveActiveAiProvider(server, signal)).rejects.toThrow('La configuration IA est indisponible.');
});

it('uses only readiness metadata, never the secret reader or Vault, for availability', async () => {
  process.env.AI_BUDGET_ALERT_WEBHOOK_URL='https://alerts.invalid';
  rpc.mockReturnValue({abortSignal:async()=>({data:true,error:null})});
  await expect(isAiServiceReady(server,signal)).resolves.toBe(true);
  expect(rpc).toHaveBeenCalledWith('ai_service_ready',{p_approved_base_urls:expect.arrayContaining(['https://api.openai.com/v1'])});
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockClear();process.env.BERTEL_AI_MODE='admin_test';
  await expect(isAiServiceReady(server,signal)).resolves.toBe(false);expect(rpc).not.toHaveBeenCalled();
  process.env.BERTEL_AI_MODE='open';delete process.env.AI_BUDGET_ALERT_WEBHOOK_URL;
  await expect(isAiServiceReady(server,signal)).resolves.toBe(false);expect(rpc).not.toHaveBeenCalled();
});
it('fails availability closed when monetary readiness is false or unavailable', async () => {
  process.env.AI_BUDGET_ALERT_WEBHOOK_URL='https://alerts.invalid';
  rpc.mockReturnValue({abortSignal:async()=>({data:false,error:null})});
  await expect(isAiServiceReady(server,signal)).resolves.toBe(false);
  rpc.mockReturnValue({abortSignal:async()=>({data:true,error:{message:'unavailable'}})});
  await expect(isAiServiceReady(server,signal)).resolves.toBe(false);
  delete process.env.AI_BUDGET_ALERT_WEBHOOK_URL;
});

it.each([null, '', '   '])('refuses official OpenAI without a nonempty key: %p', async (api_key) => {
  rpc.mockReturnValue({abortSignal:async()=>({data:[{...valid,base_url:'https://api.openai.com/v1',api_key}],error:null})});
  await expect(resolveActiveAiProvider(server,signal)).resolves.toBeNull();
});
it('accepts official OpenAI with a nonempty key from the bound reader', async () => {
  rpc.mockReturnValue({abortSignal:async()=>({data:[{...valid,base_url:'https://api.openai.com/v1',api_key:'fixture-key'}],error:null})});
  await expect(resolveActiveAiProvider(server,signal)).resolves.toMatchObject({apiKey:'fixture-key'});
});
