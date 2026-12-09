import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AiBudgetError } from './ai-budget-error';
export { AiBudgetError } from './ai-budget-error';

export type AiBudgetEnvelope = {
  /** Exact approved provider base URL and exact model sent in the physical body. */
  provider: string;
  model: string;
  /** UTF-8 bytes of the complete serialized provider body, including encoded images. */
  inputBytes: number;
  imageCount: number;
  maxOutputTokens: number;
};

function alertEndpoint(): string {
  try {
    const url = new URL(process.env.AI_BUDGET_ALERT_WEBHOOK_URL ?? '');
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error();
    return url.href;
  } catch { throw new AiBudgetError('ai_budget_unavailable'); }
}

/** Fixed, body-free operational event; never forward prompts, credentials or provider replies. */
async function alert(endpoint: string, event: string, reservationId: string): Promise<void> {
  console.error(JSON.stringify({ event: `ai_budget_${event}`, reservationId }));
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: `ai_budget_${event}`, reservationId, at: new Date().toISOString() }),
  });
  if (!response.ok) throw new AiBudgetError('ai_budget_unavailable');
  void response.body?.cancel();
}

async function rpc(server: SupabaseClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await server.schema('api').rpc(name, args).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new AiBudgetError('ai_budget_unavailable');
  return data;
}

/** Only complete non-streamed OpenAI-compatible usage is eligible for reconciliation.
 * DB certification additionally asserts this usage covers images/reasoning/ALL charges.
 * Bounded clone leaves the response available to the route; missing/partial/large usage
 * keeps the entire reservation, as do network errors, aborts, non-2xx and crashes.
 */
async function completeUsage(response: Response): Promise<{ input: number; output: number } | null> {
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
  const reader = response.clone().body?.getReader();
  if (!reader) return null;
  let length = 0;
  const chunks: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('usage deadline')), 3000); });
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      length += value.byteLength;
      if (length > 262144) return null;
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (payload?.object !== 'chat.completion' || payload.error || !Array.isArray(payload.choices) || payload.choices.length === 0
      || !payload.choices.every((choice: { finish_reason?: unknown }) => ['stop', 'length', 'content_filter', 'tool_calls'].includes(String(choice?.finish_reason)))) return null;
    const usage = payload?.usage;
    if (!usage || !Number.isSafeInteger(usage.prompt_tokens) || usage.prompt_tokens <= 0
      || !Number.isSafeInteger(usage.completion_tokens) || usage.completion_tokens < 0
      || !Number.isSafeInteger(usage.total_tokens)
      || usage.total_tokens !== usage.prompt_tokens + usage.completion_tokens) return null;
    return { input: usage.prompt_tokens, output: usage.completion_tokens };
  } catch { return null; }
  finally { clearTimeout(timer); void reader.cancel().catch(() => undefined); }
}

/** Wrap EVERY physical fetch, including retries, configuration tests and double extraction.
 * Call only after verified Auth/MFA/permission gates. No process-local counter or refund.
 * Do not reuse a reservation ID: one invocation authorizes at most one callback invocation.
 */
export async function withAiBudget(server: SupabaseClient, envelope: AiBudgetEnvelope, send: () => Promise<Response>): Promise<Response> {
  const endpoint = alertEndpoint(); // Missing operational delivery configuration closes admission.
  const id = randomUUID();
  if (!envelope.provider || !envelope.model || !Number.isSafeInteger(envelope.inputBytes) || envelope.inputBytes <= 0
    || !Number.isSafeInteger(envelope.imageCount) || envelope.imageCount < 0
    || !Number.isSafeInteger(envelope.maxOutputTokens) || envelope.maxOutputTokens <= 0) {
    throw new AiBudgetError('ai_cost_unbounded');
  }
  let result: unknown;
  try {
    result = await rpc(server, 'reserve_ai_budget', {
      p_id: id, p_provider: envelope.provider, p_model: envelope.model,
      p_input_bytes: envelope.inputBytes, p_images: envelope.imageCount, p_output_tokens: envelope.maxOutputTokens,
    });
  } catch {
    await alert(endpoint, 'counter_unavailable', id).catch(() => undefined);
    throw new AiBudgetError('ai_budget_unavailable');
  }
  const row = result as { allowed?: unknown; reason?: unknown; alert?: unknown } | null;
  if (!row || row.allowed !== true) {
    const reason = row?.reason === 'exhausted' ? 'exhausted' : row?.reason === 'unbounded' ? 'unbounded' : 'unavailable';
    await alert(endpoint, reason, id).catch(() => undefined);
    throw new AiBudgetError(reason === 'exhausted' ? 'ai_budget_exhausted' : reason === 'unbounded' ? 'ai_cost_unbounded' : 'ai_budget_unavailable');
  }
  if (typeof row.alert !== 'boolean') throw new AiBudgetError('ai_budget_unavailable');
  if (row.alert) {
    try { await alert(endpoint, 'threshold', id); }
    catch {
      console.error(JSON.stringify({ event: 'ai_budget_alert_failed_before_send', reservationId: id }));
      throw new AiBudgetError('ai_budget_unavailable'); // Reservation retained; certainly no paid work.
    }
  }
  // Never retry here. Even a failed/aborted send may already have incurred a provider charge.
  let response: Response;
  try { response = await send(); }
  catch (error) {
    await alert(endpoint, 'reservation_retained', id).catch(() => undefined);
    throw error;
  }
  const usage = await completeUsage(response);
  if (usage) {
    try {
      const reconciled = await rpc(server, 'reconcile_ai_budget', { p_id: id, p_input_tokens: usage.input, p_output_tokens: usage.output });
      if (reconciled !== true) await alert(endpoint, 'reservation_retained', id).catch(() => undefined);
    } catch { await alert(endpoint, 'reconciliation_unavailable', id).catch(() => undefined); }
  } else await alert(endpoint, 'reservation_retained', id).catch(() => undefined);
  return response;
}
