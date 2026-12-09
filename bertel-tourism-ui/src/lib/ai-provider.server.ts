import 'server-only';
import { z, integerTypeError } from '@/lib/zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { canonicalAiProviderUrl } from './ai-provider-url';
import { approvedAiProviderUrls, isApprovedAiProviderUrl, isAiOperationEnabled, type AiOperation } from './ai-provider-policy.server';

const providerSchema = z.object({
  api_kind: z.literal('openai_compatible'),
  base_url: z.string().trim().url().refine(isApprovedAiProviderUrl),
  model: z.string().trim().min(1),
  // The explicit bounded integer check preserves the existing field-error precedence.
  max_output_tokens: z.number({ error: integerTypeError }).refine(Number.isInteger, 'Expected integer, received float').min(256).max(32768),
  extra: z.record(z.string(), z.unknown()).nullable(),
  // Local providers such as Ollama deliberately support operation without a key.
  api_key: z.string().nullable(),
});

export async function resolveActiveAiProvider(server: SupabaseClient, signal?: AbortSignal, operation: AiOperation = 'general') {
  if (!isAiOperationEnabled(operation)) return null;
  const request = server.schema('api').rpc('get_budgeted_ai_provider_secret');
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error('La configuration IA est indisponible.');
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  const parsed = providerSchema.safeParse(row);
  if (!parsed.success) return null;
  const provider = parsed.data;
  if (canonicalAiProviderUrl(provider.base_url) === 'https://api.openai.com/v1' && !provider.api_key?.trim()) return null;
  return {
    config: {
      apiKind: provider.api_kind,
      baseUrl: canonicalAiProviderUrl(provider.base_url)!,
      model: provider.model,
      maxOutputTokens: provider.max_output_tokens,
      extra: null,
    },
    apiKey: provider.api_key,
  };
}

/** Advisory metadata only; never reads/decrypts a Vault credential or reserves budget. */
export async function isAiServiceReady(server: SupabaseClient, signal?: AbortSignal): Promise<boolean> {
  if (!isAiOperationEnabled('general')) return false;
  try {
    const endpoint = new URL(process.env.AI_BUDGET_ALERT_WEBHOOK_URL ?? '');
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) return false;
    const request = server.schema('api').rpc('ai_service_ready', { p_approved_base_urls: approvedAiProviderUrls() });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    return !error && data === true;
  } catch { return false; }
}
