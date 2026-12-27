import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { supabaseServerFetch } from './supabase-fetch.server';
import { parsePublisher, type ListPublisher } from '@/features/lists/list-publisher';

export interface PublicListPreview {
  name: string;
  coverUrl: string | null;
  publisher: ListPublisher | null;
}

/**
 * Lecture anonyme, par la même RPC que la page publique, pour l'onglet et l'aperçu d'un lien
 * partagé : nom, couverture et identité publique seulement. Toute erreur rend `null`.
 */
export async function readPublicListPreview(token: string): Promise<PublicListPreview | null> {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
  if (!url || !anonKey || !token) return null;
  try {
    const client = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: supabaseServerFetch },
    });
    const { data, error } = await client.schema('api').rpc('get_public_list_by_token', { p_token: token });
    if (error || !data || typeof data !== 'object') return null;
    const row = data as Record<string, unknown>;
    const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
    const name = (row.lang === 'en' && text(row.name_en)) || text(row.name);
    return name ? { name, coverUrl: text(row.cover_url) || null, publisher: parsePublisher(row.publisher) } : null;
  } catch {
    return null;
  }
}
