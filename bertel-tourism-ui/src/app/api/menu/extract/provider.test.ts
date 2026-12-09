/** @jest-environment node */
import { callVisionExtraction, ProviderError, type ProviderConfig } from './provider';

const OAI: ProviderConfig = {
  apiKind: 'openai_compatible',
  baseUrl: 'https://api.example.com/v1',
  model: 'gpt-test',
  maxOutputTokens: 2048,
};
const IMAGES = [{ mime: 'image/jpeg', base64: 'AAAA' }];
const PROMPT = { system: 'sys', user: 'usr' };

function okResponse(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { headers: { 'Content-Type': 'application/json' } });
}

describe('callVisionExtraction — openai_compatible', () => {
  it('POSTs chat/completions with image_url parts and a bearer key, returns the content', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return okResponse('{"title":"X","dishes":[]}');
    }) as unknown as typeof fetch;

    const res = await callVisionExtraction(OAI, 'sk-key', IMAGES, PROMPT, { fetchImpl });

    expect(res.text).toBe('{"title":"X","dishes":[]}');
    expect(calls).toHaveLength(1);
    expect(calls[0].init.redirect).toBe('error');
    expect(calls[0].url).toBe('https://api.example.com/v1/chat/completions');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer sk-key');
    const body = JSON.parse(calls[0].init.body as string);
    expect(body.model).toBe('gpt-test');
    expect(body.max_tokens).toBe(2048);
    const userParts = body.messages.find((m: { role: string }) => m.role === 'user').content;
    const imagePart = userParts.find((p: { type: string }) => p.type === 'image_url');
    expect(imagePart.image_url.url).toBe('data:image/jpeg;base64,AAAA');
  });

  it('omits the Authorization header when no key is given (e.g. local Ollama)', async () => {
    let seen: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen = init.headers as Record<string, string>;
      return okResponse('{"dishes":[]}');
    }) as unknown as typeof fetch;

    await callVisionExtraction(OAI, null, IMAGES, PROMPT, { fetchImpl });
    expect(seen['Authorization']).toBeUndefined();
  });

  it('discards all free-form provider headers', async () => {
    let seen: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen = init.headers as Record<string, string>;
      return okResponse('{"dishes":[]}');
    }) as unknown as typeof fetch;

    await callVisionExtraction(
      { ...OAI, extra: { headers: { 'HTTP-Referer': 'https://bertel.app', 'X-Title': 'Bertel' } } },
      'sk',
      IMAGES,
      PROMPT,
      { fetchImpl },
    );
    expect(seen['HTTP-Referer']).toBeUndefined();
    expect(seen['X-Title']).toBeUndefined();
  });

  it('throws ProviderError with the status on a non-ok response', async () => {
    const fetchImpl = (async () =>
      ({ ok: false, status: 429, text: async () => 'rate limited' }) as unknown as Response) as unknown as typeof fetch;
    await expect(callVisionExtraction(OAI, 'sk', IMAGES, PROMPT, { fetchImpl })).rejects.toMatchObject({
      name: 'ProviderError',
      status: 429,
    });
  });

  it('throws when the response has no message content', async () => {
    const fetchImpl = (async () =>
      ({ ok: true, status: 200, json: async () => ({ choices: [] }) }) as unknown as Response) as unknown as typeof fetch;
    await expect(callVisionExtraction(OAI, 'sk', IMAGES, PROMPT, { fetchImpl })).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('callVisionExtraction — anthropic', () => {
  it('is not yet implemented and fails clearly', async () => {
    await expect(
      callVisionExtraction({ ...OAI, apiKind: 'anthropic' }, 'sk', IMAGES, PROMPT, {
        fetchImpl: (async () => okResponse('{}')) as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(ProviderError);
  });
});

it('never forwards raw HTTP bodies or network errors', async () => {
  const body = jest.fn(async () => 'fixture-secret private-prompt');
  const http = jest.fn(async () => ({ok:false,status:500,text:body})) as unknown as typeof fetch;
  await expect(callVisionExtraction(OAI,'fixture-key',IMAGES,PROMPT,{fetchImpl:http})).rejects.not.toThrow(/fixture-secret|private-prompt/);
  expect(body).not.toHaveBeenCalled();
  const network=jest.fn(async()=>{throw new Error('fixture-secret private-prompt');}) as unknown as typeof fetch;
  await expect(callVisionExtraction(OAI,'fixture-key',IMAGES,PROMPT,{fetchImpl:network})).rejects.not.toThrow(/fixture-secret|private-prompt/);
});
it('rejects unsafe saved destinations before invoking fetch', async () => {
  const send=jest.fn();
  for(const baseUrl of ['http://localhost:11434/v1','https://user:pass@example.com/v1','https://api.openai.com/v2']) {
    await expect(callVisionExtraction({...OAI,baseUrl},'fixture-key',IMAGES,PROMPT,{fetchImpl:send})).rejects.toThrow();
  }
  expect(send).not.toHaveBeenCalled();
});

it('requires an injected secure transport and bounds provider responses', async () => {
  const original=global.fetch; const send=jest.fn(); global.fetch=send;
  try {
    await expect(callVisionExtraction(OAI,'fixture-key',IMAGES,PROMPT,undefined as never)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    const oversized=jest.fn(async()=>new Response('x'.repeat(512*1024+1)));
    await expect(callVisionExtraction(OAI,'fixture-key',IMAGES,PROMPT,{fetchImpl:oversized})).rejects.toBeInstanceOf(ProviderError);
  } finally {global.fetch=original;}
});
