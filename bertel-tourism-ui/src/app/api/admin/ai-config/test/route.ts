import { createCallerClient } from '@/lib/supabase-caller.server';
import { NextResponse, type NextRequest } from 'next/server';
import { getServerSupabaseClient } from '@/lib/supabase-server';
import { isSandboxDiscoveryUser, SANDBOX_AI_DETAIL, SANDBOX_EXTERNAL_EFFECTS_ERROR } from '@/lib/sandbox-effects';
import { resolveActiveAiProvider } from '@/lib/ai-provider.server';
import { aiChatCompletionsUrl } from '@/lib/ai-provider-url';
import { isAiOperationEnabled } from '@/lib/ai-provider-policy.server';
import { budgetedAiFetch, aiBudgetFailure } from '@/lib/ai-fetch.server';
import { requirePrivilegedMfa } from '@/lib/privileged-mfa';

export const runtime = 'nodejs';
export const maxDuration = 30;

/** Active configuration may be tested in admin_test mode without opening general AI use. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const server = getServerSupabaseClient();
  if (!server) return NextResponse.json({ ok: false, error: 'server_misconfigured' }, { status: 503 });
  const jwt = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]?.trim();
  if (!jwt) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 });
  try {
    const { data, error } = await server.auth.getUser(jwt);
    if (error || !data?.user) return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 });
    if (isSandboxDiscoveryUser(data.user)) return NextResponse.json(
      { ok: false, error: SANDBOX_EXTERNAL_EFFECTS_ERROR, detail: SANDBOX_AI_DETAIL }, { status: 403 });
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
    if (!url || !anon) return NextResponse.json({ ok: false, error: 'server_misconfigured' }, { status: 503 });
    const caller = createCallerClient(url, anon, jwt);
    const { data: isSu, error: suError } = await caller.schema('api').rpc('is_platform_superuser');
    if (suError || isSu !== true) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
    const mfa = await requirePrivilegedMfa(caller);
    if (!mfa.ok) return NextResponse.json({ ok: false, error: mfa.error }, { status: mfa.status });
    if (!isAiOperationEnabled('admin_test')) return NextResponse.json({ ok: false, error: 'ai_disabled' }, { status: 503 });
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.signal.addEventListener('abort', abort, { once: true });
    if (req.signal.aborted) abort();
    const timeout = setTimeout(abort, 20_000);
    try {
      const provider = await resolveActiveAiProvider(server, controller.signal, 'admin_test');
      if (!provider) return NextResponse.json({ ok: false, error: 'not_configured', detail: 'Aucun fournisseur IA approuvé actif.' }, { status: 503 });
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (provider.apiKey?.trim()) headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
      const response = await budgetedAiFetch(server, provider.config.baseUrl, 'admin_test')(
        aiChatCompletionsUrl(provider.config.baseUrl), {
          method: 'POST', redirect: 'error', headers, signal: controller.signal,
          body: JSON.stringify({ model: provider.config.model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }),
        });
      return NextResponse.json({ ok: response.ok, detail: response.ok ? 'Connexion réussie.' : 'Le fournisseur IA a refusé la connexion.' });
    } catch (error) {
      const failure = aiBudgetFailure(error);
      if (failure) return NextResponse.json({ ok: false, error: failure.error, detail: failure.detail }, { status: failure.status });
      return NextResponse.json({ ok: false, detail: 'Connexion au fournisseur IA impossible.' });
    } finally {
      clearTimeout(timeout);
      req.signal.removeEventListener('abort', abort);
    }
  } catch {
    return NextResponse.json({ ok: false, error: 'provider_unavailable', detail: 'Le service IA est indisponible.' }, { status: 503 });
  }
}
