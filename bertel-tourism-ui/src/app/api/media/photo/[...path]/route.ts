import type { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getCanonicalAppOrigin } from '@/lib/canonical-app-origin.server';
import { getServerSupabaseClient } from '@/lib/supabase-server';
import { createCallerClient } from '@/lib/supabase-caller.server';
import { supabaseServerFetch } from '@/lib/supabase-fetch.server';
import { MANAGED_PHOTO_BUCKET, parsePhotoRequest, PHOTO_ROUTE } from '@/lib/managed-photo';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization', 'X-Content-Type-Options': 'nosniff' };
const missing = () => new Response(null, { status: 404, headers });
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Indian/Reunion' });

// A stable URL for exports. The files are never promoted to a public bucket. Every
// request goes through the current gallery policies, including after a visibility change.
export async function GET(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const key = (await context.params).path.join('/');
  const photo = parsePhotoRequest(key);
  const origin = getCanonicalAppOrigin();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!photo || !origin || !url || !anon || req.nextUrl.pathname !== PHOTO_ROUTE + key) return missing();
  const { family, size } = photo;
  const canonical = origin + PHOTO_ROUTE + family.canonicalKey;
  const auth = req.headers.get('authorization');
  const jwt = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  try {
    const server = getServerSupabaseClient();
    if (!server) return missing();
    const reader = jwt ? createCallerClient(url, anon, jwt) : createClient(url, anon, {
      global: { fetch: supabaseServerFetch }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const objectId = family.kind === 'new' ? family.canonicalKey.split('/')[0] : null;
    const query = reader.from('media').select('id,object_id,media_type_id,visibility,is_published,rights_expires_at,parent:object!media_object_id_fkey(status,is_test,commercial_visibility)')
      .eq('url', canonical).is('place_id', null);
    const scoped = family.kind === 'portal'
      ? query.eq('extra->>portal_document_id', family.documentId)
      : query.eq('object_id', objectId);
    const { data: row, error } = await scoped.maybeSingle();
    if (error) return missing();
    const bucket = server.storage.from(MANAGED_PHOTO_BUCKET);
    if (row) {
      // media_object_id_fkey is many-to-one. The untyped SDK otherwise infers an array.
      const related: unknown = row.parent;
      const parent = related && typeof related === 'object' && !Array.isArray(related)
        ? related as Record<string, unknown> : null;
      if (row.rights_expires_at && row.rights_expires_at < today.format()) return missing();
      const published = row.is_published === true && (row.visibility === null || row.visibility === 'public')
        && parent?.status === 'published' && parent.is_test === false;
      if (!published || parent?.commercial_visibility !== 'active') {
        if (!jwt) return missing();
        const user = await server.auth.getUser(jwt);
        if (user.error || !user.data.user) return missing();
        if (parent?.commercial_visibility === 'active') {
          // A linked provider can see the media row through extended RLS.
          // Only the team's authorized readers may fetch nonpublic images.
          const actor = await reader.schema('api').rpc('is_actor_persona');
          if (actor.error || actor.data !== false) return missing();
        } else {
          // The normal media policy does not inspect commercial visibility.
          if (!row.object_id) return missing();
          const staff = await reader.schema('api').rpc('can_read_object_for_correction', { p_object_id: row.object_id });
          if (staff.error) return missing();
          if (staff.data !== true) {
            // A linked partner may still manage a lapsed listing's online album.
            if (staff.data !== false || !published || !row.id || parent?.commercial_visibility !== 'lapsed') return missing();
            const album = await reader.schema('api').rpc('list_my_portal_photos', { p_object_id: row.object_id });
            if (album.error || !Array.isArray(album.data)
              || !album.data.some(item => item?.id === row.id && item.url === canonical)) return missing();
          }
        }
      }
      if (family.kind === 'portal') {
        const doc = await server.from('ref_document').select('extra').eq('id', family.documentId).maybeSingle();
        const proof = doc.data?.extra;
        if (doc.error || !row.id || !row.object_id || proof?.source !== 'portal_photo'
          || proof.object_id !== row.object_id || proof.published_media_id !== row.id || proof.public_url !== canonical
          || proof.approval_claim_id !== family.claimId || proof.slot_state !== 'consumed') return missing();
      }
      const type = await server.from('ref_code').select('id').eq('domain', 'media_type').eq('code', 'photo').single();
      if (type.error || !type.data?.id || type.data.id !== row.media_type_id) return missing();
    } else {
      // Only the original uploader may preview a short-lived, unsaved draft. An
      // invisible or revoked saved row cannot be treated as an unsaved draft.
      if (!jwt || !objectId) return missing();
      const user = await server.auth.getUser(jwt);
      if (user.error || !user.data.user) return missing();
      const edit = await reader.schema('api').rpc('user_can_write_object_canonical', { p_object_id: objectId });
      if (edit.error || edit.data !== true) return missing();
      const info = await bucket.info(family.canonicalKey);
      const meta = info.data?.metadata;
      if (info.error || meta?.uploadedBy !== user.data.user.id || !(Number(meta.previewUntil) > Date.now())) return missing();
      const saved = await server.from('media').select('id').eq('url', canonical).limit(1);
      if (saved.error || saved.data?.length !== 0) return missing();
    }
    const asset = await bucket.download(key);
    const mime = size ? 'image/webp' : 'image/jpeg';
    if (asset.error || !asset.data?.size || asset.data.type !== mime) return missing();
    return new Response(asset.data, { headers: { ...headers, 'Content-Type': mime } });
  } catch {
    return missing();
  }
}
