import 'server-only';
import { canonicalAiProviderUrl } from './ai-provider-url';

export type AiOperation = 'general' | 'admin_test';
/** Unknown/absent modes fail closed. Active DB configuration never opens this server switch. */
export function isAiOperationEnabled(operation: AiOperation): boolean {
  const mode = process.env.BERTEL_AI_MODE;
  return mode === 'open' || (mode === 'admin_test' && operation === 'admin_test');
}
/** Compatibility destinations require independent deployment approval, never settings.extra. */
export function approvedAiProviderUrls(): string[] {
  const defaults = ['https://api.openai.com/v1'];
  try {
    const values: unknown = JSON.parse(process.env.BERTEL_AI_APPROVED_BASE_URLS ?? '[]');
    if (!Array.isArray(values)) return defaults;
    return [...new Set([...defaults, ...values.flatMap(value => {
      const canonical = typeof value === 'string' ? canonicalAiProviderUrl(value) : null;
      return canonical ? [canonical] : [];
    })])];
  } catch { return defaults; }
}
export function isApprovedAiProviderUrl(value: string): boolean {
  const canonical = canonicalAiProviderUrl(value);
  return canonical !== null && approvedAiProviderUrls().includes(canonical);
}
