import { readBoundedJson } from '@/lib/request-body.server';
import { aiChatCompletionsUrl } from '@/lib/ai-provider-url';
import { AiBudgetError } from '@/lib/ai-budget-error';
/**
 * Provider adapter for /api/menu/extract (Phase 2). The OpenAI-compatible Chat Completions vision
 * schema is the lingua franca that covers OpenAI, OpenRouter, Groq, vLLM, Ollama, Kimi/Moonshot,
 * Together, … (locked decision D1). Parameterised by base URL + key + model, so "multi-provider"
 * is one adapter, not N integrations. A native Anthropic adapter can be added later.
 *
 * No secrets are read here — the route passes the decrypted key (from Vault, service_role) in.
 */

export interface ProviderConfig {
  apiKind: 'openai_compatible' | 'anthropic';
  baseUrl: string;
  model: string;
  maxOutputTokens: number;
  extra?: Record<string, unknown> | null;
}

export interface VisionImage {
  mime: string;
  base64: string;
}

export class ProviderError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
  }
}

// HTTP failures and oversized Content-Length can bypass the bounded stream reader.
// Cleanup must neither delay the caller nor replace the original provider failure.
function discardUnreadBody(response: Response) {
  if (!response.bodyUsed && response.body && !response.body.locked) {
    void response.body.cancel().catch(() => undefined);
  }
}

/**
 * Call a vision model with the carte images + extraction prompt; return the raw text completion.
 * Validation/parsing of that text is the caller's job (parseExtraction).
 */
export async function callVisionExtraction(
  config: ProviderConfig,
  apiKey: string | null,
  images: VisionImage[],
  prompt: { system: string; user: string },
  opts: { fetchImpl: typeof fetch; signal?: AbortSignal },
): Promise<{ text: string; usage?: unknown }> {
  if (config.apiKind === 'anthropic') {
    throw new ProviderError(
      "Le fournisseur « anthropic » (API native) n'est pas encore pris en charge. Utilisez un fournisseur OpenAI-compatible.",
    );
  }

  if (typeof opts?.fetchImpl !== 'function') throw new ProviderError('Transport IA sécurisé requis.');
  const fetchImpl = opts.fetchImpl;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey && apiKey.trim()) headers['Authorization'] = `Bearer ${apiKey.trim()}`;

  const imageParts = images.map((img) => ({
    type: 'image_url',
    image_url: { url: `data:${img.mime};base64,${img.base64}` },
  }));

  const body = {
    model: config.model,
    max_tokens: config.maxOutputTokens,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: [{ type: 'text', text: prompt.user }, ...imageParts] },
    ],
  };

  let resp: Response;
  try {
    resp = await fetchImpl(aiChatCompletionsUrl(config.baseUrl), {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify(body),
      signal: opts?.signal,
    });
  } catch (err) {
    if (err instanceof AiBudgetError) throw err;
    throw new ProviderError('Le service IA est indisponible.');
  }

  if (!resp.ok) {
    discardUnreadBody(resp);
    throw new ProviderError('Le service IA est indisponible.', resp.status);
  }

  let data: { choices?: Array<{ message?: { content?: unknown } }>; usage?: unknown };
  try {
    data = await readBoundedJson(resp as unknown as Request, 512 * 1024) as typeof data;
  } catch {
    discardUnreadBody(resp);
    throw new ProviderError('réponse du fournisseur illisible (JSON attendu)');
  }

  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.trim() === '') {
    throw new ProviderError('le fournisseur n’a renvoyé aucun contenu');
  }

  return { text: content, usage: data.usage };
}
