/** @jest-environment node */
jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase-server', () => ({ getServerSupabaseClient: jest.fn() }));
jest.mock('@/lib/supabase-caller.server', () => ({ createCallerClient: jest.fn() }));
jest.mock('@/lib/privileged-mfa', () => ({ requirePrivilegedMfa: jest.fn() }));
jest.mock('@/lib/ai-fetch.server', () => ({ budgetedAiFetch: jest.fn(), aiBudgetFailure: ()=>null }));
import { POST } from './route';
import { getServerSupabaseClient } from '@/lib/supabase-server';
import { createCallerClient } from '@/lib/supabase-caller.server';
import { requirePrivilegedMfa } from '@/lib/privileged-mfa';
import { budgetedAiFetch } from '@/lib/ai-fetch.server';
const vault = jest.fn();
const callerRpc = jest.fn();
const send = jest.fn();
const fixture = {api_kind:'openai_compatible',base_url:'https://api.openai.com/v1',model:'fixture',max_output_tokens:256,extra:{headers:{'X-Secret':'private-header'}},api_key:'fixture-key'};
const request=()=>new Request('https://bertel.invalid/api/admin/ai-config/test',{method:'POST',headers:{authorization:'Bearer fixture-token'}}) as never;
beforeEach(()=>{
  jest.clearAllMocks(); process.env.BERTEL_AI_MODE='admin_test';
  process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.supabase.co';process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='fixture';
  jest.mocked(getServerSupabaseClient).mockReturnValue({auth:{getUser:async()=>({data:{user:{id:'fixture-user'}},error:null})},schema:()=>({rpc:vault})} as never);
  jest.mocked(createCallerClient).mockReturnValue({schema:()=>({rpc:callerRpc})} as never);
  callerRpc.mockResolvedValue({data:true,error:null});
  jest.mocked(requirePrivilegedMfa).mockResolvedValue({ok:true});
  vault.mockReturnValue({abortSignal:async()=>({data:[fixture],error:null})});
  send.mockResolvedValue({ok:true});jest.mocked(budgetedAiFetch).mockReturnValue(send);
});
afterEach(()=>{delete process.env.BERTEL_AI_MODE;});
it('tests an active provider in admin_test through the budget wrapper with no redirect or free headers',async()=>{
  const response=await POST(request());expect(response.status).toBe(200);expect(await response.json()).toMatchObject({ok:true});
  expect(budgetedAiFetch).toHaveBeenCalledWith(expect.anything(),fixture.base_url,'admin_test');
  expect(send).toHaveBeenCalledWith('https://api.openai.com/v1/chat/completions',expect.objectContaining({redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer fixture-key'}}));
});
it('refuses missing MFA before Vault or any charged call',async()=>{
  jest.mocked(requirePrivilegedMfa).mockResolvedValue({ok:false,status:403,error:'mfa_required'});
  expect((await POST(request())).status).toBe(403);expect(vault).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
});
it('keeps test closed when the server switch is absent',async()=>{
  delete process.env.BERTEL_AI_MODE;
  expect((await POST(request())).status).toBe(503);expect(vault).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
});
it('never forwards a network exception, key, custom header or provider body',async()=>{
  send.mockRejectedValue(new Error('fixture-key private-header provider-body'));
  const response=await POST(request());const text=await response.text();
  expect(text).not.toMatch(/fixture-key|private-header|provider-body/);
});
