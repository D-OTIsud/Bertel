import 'server-only';
import { canonicalAiProviderUrl } from './ai-provider-url';

export type AiOperation = 'general' | 'admin_test';
/** Unknown/absent modes fail closed. Active DB configuration never opens this server switch. */
export function isAiOperationEnabled(operation: AiOperation): boolean {
  const mode = process.env.BERTEL_AI_MODE;
  return mode === 'open' || (mode === 'admin_test' && operation === 'admin_test');
}
/** Compatibility destinations require independent deployment approval, never settings.extra. */
export function isApprovedAiProviderUrl(value: string): boolean {
  const canonical = canonicalAiProviderUrl(value);
  if (!canonical) return false;
  if (canonical === 'https://api.openai.com/v1') return true;
  try {
    const approved: unknown = JSON.parse(process.env.BERTEL_AI_APPROVED_BASE_URLS ?? '[]');
    return Array.isArray(approved) && approved.some((url) => typeof url === 'string'
      && canonicalAiProviderUrl(url) === canonical);
  } catch { return false; }
}
