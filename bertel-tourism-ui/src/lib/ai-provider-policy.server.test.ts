/** @jest-environment node */
jest.mock('server-only', () => ({}));
import { canonicalAiProviderUrl, aiChatCompletionsUrl } from './ai-provider-url';
import { isAiOperationEnabled, isApprovedAiProviderUrl } from './ai-provider-policy.server';
import { resolveActiveAiProvider } from './ai-provider.server';

afterEach(() => { delete process.env.BERTEL_AI_MODE; delete process.env.BERTEL_AI_APPROVED_BASE_URLS; });
it.each([undefined, '', 'OPEN', 'false', 'unknown', 'closed'])('fails closed for mode %p before Vault', async (mode) => {
  if (mode === undefined) delete process.env.BERTEL_AI_MODE; else process.env.BERTEL_AI_MODE = mode;
  const schema = jest.fn();
  expect(isAiOperationEnabled('general')).toBe(false);
  expect(isAiOperationEnabled('admin_test')).toBe(false);
  await expect(resolveActiveAiProvider({ schema } as never)).resolves.toBeNull();
  expect(schema).not.toHaveBeenCalled();
});
it('allows only admin tests in admin_test even with an active provider', async () => {
  process.env.BERTEL_AI_MODE = 'admin_test';
  const rpc = jest.fn().mockResolvedValue({data:[{api_kind:'openai_compatible',base_url:'https://api.openai.com/v1',
    model:'test',max_output_tokens:256,extra:{headers:{Authorization:'bad'}},api_key:'fixture'}],error:null});
  const server = {schema:()=>({rpc})} as never;
  await expect(resolveActiveAiProvider(server)).resolves.toBeNull();
  expect(rpc).not.toHaveBeenCalled();
  await expect(resolveActiveAiProvider(server, undefined, 'admin_test')).resolves.toMatchObject({config:{baseUrl:'https://api.openai.com/v1',extra:null}});
});
it('requires independent deployment approval for compatible destinations', () => {
  expect(isApprovedAiProviderUrl('https://api.openai.com/v1')).toBe(true);
  expect(isApprovedAiProviderUrl('https://openrouter.ai/api/v1')).toBe(false);
  process.env.BERTEL_AI_APPROVED_BASE_URLS = '["https://openrouter.ai/api/v1"]';
  expect(isApprovedAiProviderUrl('https://openrouter.ai/api/v1/')).toBe(true);
  process.env.BERTEL_AI_APPROVED_BASE_URLS = 'broken';
  expect(isApprovedAiProviderUrl('https://openrouter.ai/api/v1')).toBe(false);
});
it.each(['http://api.openai.com/v1','https://api.openai.com/v2','https://api.openai.com/v1?x=1',
 'https://user:pass@api.openai.com/v1','https://api.openai.com/v1#x','https://api.openai.com/v1/%2e%2e',
 'https://api.openai.com:444/v1','https://API.OPENAI.COM/v1','https://example.com/v1/../secret'])('rejects ambiguous destination %s', value => {
  expect(canonicalAiProviderUrl(value)).toBeNull();
  expect(()=>aiChatCompletionsUrl(value)).toThrow();
});
