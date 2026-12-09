export const AI_PROVIDER_URL_ERROR = 'Destination IA HTTPS invalide.';

/** Canonical exact destination; credentials, query, fragments and ambiguous paths are rejected. */
export function canonicalAiProviderUrl(value: string): string | null {
  try {
    const text = value.trim().replace(/\/+$/, '');
    const url = new URL(text);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash
      || text !== url.href.replace(/\/+$/, '') || /[\\%]/.test(text)) return null;
    if (url.hostname === 'api.openai.com' && text !== 'https://api.openai.com/v1') return null;
    return text;
  } catch { return null; }
}
export function isSafeAiProviderUrl(value: string): boolean { return canonicalAiProviderUrl(value) !== null; }
export function aiChatCompletionsUrl(baseUrl: string): string {
  const base = canonicalAiProviderUrl(baseUrl);
  if (!base) throw new Error(AI_PROVIDER_URL_ERROR);
  return `${base}/chat/completions`;
}
