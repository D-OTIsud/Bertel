import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { withAiBudget, AiBudgetError } from './ai-budget.server';
import { aiChatCompletionsUrl } from './ai-provider-url';
import { isApprovedAiProviderUrl, isAiOperationEnabled, type AiOperation } from './ai-provider-policy.server';

/** One reservation per physical request, including the extraction repair retry. */
export function budgetedAiFetch(server: SupabaseClient, baseUrl: string, operation: AiOperation = 'general'): typeof fetch {
  return async (input, init) => {
    if (!isAiOperationEnabled(operation) || !isApprovedAiProviderUrl(baseUrl)
      || input !== aiChatCompletionsUrl(baseUrl) || init?.redirect !== 'error'
      || typeof init.body !== 'string') throw new Error('AI request refused');
    const body = JSON.parse(init.body) as { model: string; max_tokens: number; messages: Array<{content: unknown}> };
    const imageCount = body.messages.reduce((total, message) => total + (Array.isArray(message.content)
      ? message.content.filter((part: {type?: string}) => part?.type === 'image_url').length : 0), 0);
    return withAiBudget(server, { provider: baseUrl, model: body.model,
      inputBytes: Buffer.byteLength(init.body, 'utf8'), imageCount, maxOutputTokens: body.max_tokens },
    () => fetch(input, init));
  };
}
export function aiBudgetFailure(error: unknown): {error: string; detail: string; status: number} | null {
  if (!(error instanceof AiBudgetError)) return null;
  return { error: error.code, detail: 'Le budget du service IA est indisponible ou épuisé.',
    status: error.code === 'ai_budget_exhausted' ? 429 : 503 };
}
