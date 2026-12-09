/** @jest-environment node */
jest.mock('server-only', () => ({}));
jest.mock('./ai-budget.server', () => ({ withAiBudget: jest.fn(), AiBudgetError: jest.requireActual('./ai-budget-error').AiBudgetError }));
import { budgetedAiFetch } from './ai-fetch.server';
import { withAiBudget } from './ai-budget.server';
const reserve = jest.mocked(withAiBudget);
const originalFetch = global.fetch;
beforeEach(() => { process.env.BERTEL_AI_MODE='open'; reserve.mockReset(); global.fetch=jest.fn().mockResolvedValue({ok:true}); });
afterEach(() => { delete process.env.BERTEL_AI_MODE; global.fetch=originalFetch; });
it('reserves the exact full serialized request before every physical fetch', async () => {
  reserve.mockImplementation(async (_server,_envelope,call) => call());
  const body=JSON.stringify({model:'fixture',max_tokens:256,messages:[{content:[{type:'text',text:'é'},{type:'image_url',image_url:{url:'data:image/jpeg;base64,AAAA'}}]}]});
  const send=budgetedAiFetch({} as never,'https://api.openai.com/v1');
  const init={method:'POST',redirect:'error' as const,body};
  await send('https://api.openai.com/v1/chat/completions',init);
  await send('https://api.openai.com/v1/chat/completions',init);
  expect(reserve).toHaveBeenCalledTimes(2);
  expect(reserve.mock.calls[0][1]).toEqual({provider:'https://api.openai.com/v1',model:'fixture',inputBytes:Buffer.byteLength(body),imageCount:1,maxOutputTokens:256});
  expect(global.fetch).toHaveBeenCalledTimes(2);
});
it('does not fetch when the budget refuses', async () => {
  reserve.mockRejectedValue(new Error('refused'));
  await expect(budgetedAiFetch({} as never,'https://api.openai.com/v1')('https://api.openai.com/v1/chat/completions',
    {redirect:'error',body:JSON.stringify({model:'fixture',max_tokens:1,messages:[]})})).rejects.toThrow();
  expect(global.fetch).not.toHaveBeenCalled();
});
it('rechecks the switch and endpoint immediately before reservation', async () => {
  const send=budgetedAiFetch({} as never,'https://api.openai.com/v1');
  process.env.BERTEL_AI_MODE='closed';
  await expect(send('https://api.openai.com/v1/chat/completions',{redirect:'error',body:'{}'})).rejects.toThrow();
  expect(reserve).not.toHaveBeenCalled();
  process.env.BERTEL_AI_MODE='open';
  await expect(send('https://other.invalid/chat/completions',{redirect:'error',body:'{}'})).rejects.toThrow();
  await expect(send('https://api.openai.com/v1/chat/completions',{redirect:'follow',body:'{}'})).rejects.toThrow();
  expect(reserve).not.toHaveBeenCalled();
});
