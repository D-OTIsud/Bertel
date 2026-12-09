import type { SupabaseClient } from '@supabase/supabase-js';

/** Use only a caller-scoped client, after identity and role authorization. */
export async function requirePrivilegedMfa(caller: SupabaseClient, strict = true): Promise<
  { ok: true } | { ok: false; status: 403; error: string }
> {
  try {
    const { data, error } = await caller.schema('api').rpc('privileged_mfa_allowed', { p_strict: strict });
    if (!error && data === true) return { ok: true };
  } catch { /* Missing migration/network failures must fail closed. */ }
  return { ok: false, status: 403, error: 'mfa_required' };
}
