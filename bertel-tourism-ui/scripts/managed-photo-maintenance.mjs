import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { MAX_INPUT_BYTES, processPhotoSet } from '../src/app/api/media/upload/process-image.ts';
import {
  MANAGED_PHOTO_BUCKET, PHOTO_ROUTE, PHOTO_SOURCE_SHA256_METADATA_KEY,
  PHOTO_VARIANT_WIDTHS, managedPhotoFamily, photoVariantKey,
} from '../src/lib/photo-storage-path.ts';

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Indian/Reunion' });
function requireOk(condition) { if (!condition) throw Error('photo_check_failed'); }
function origin(value) {
  const url = new URL(value);
  requireOk(url.protocol === 'https:' && [url.origin, url.origin + '/'].includes(value));
  return url.origin;
}
async function checkPrivate(client) {
  const { data, error } = await client.storage.getBucket(MANAGED_PHOTO_BUCKET);
  requireOk(!error && data?.public === false);
}
async function info(bucket, key) {
  const { data, error } = await bucket.info(key);
  if (error?.status === 404 || ['404', 'NoSuchKey', 'NotFound'].includes(error?.statusCode)) return null;
  requireOk(!error && data?.id && data.size > 0);
  return data;
}

// Null means no gallery reference. Ambiguous, restricted and stale references fail closed.
async function owner(client, family, url, type) {
  const { data, error, count } = await client.from('media')
    .select('id,object_id,place_id,media_type_id,kind,visibility,is_published,rights_expires_at,extra', { count: 'exact' })
    .eq('url', url).limit(2);
  requireOk(!error && Array.isArray(data) && data.length === count);
  if (!count) return null;
  const [row] = data;
  const end = row.rights_expires_at;
  if (count !== 1 || !row.id || !row.object_id || row.place_id !== null || row.media_type_id !== type
    || row.kind === 'logo' || row.is_published !== true || (row.visibility !== 'public' && row.visibility !== null)
    || !(end === null || (/^\d{4}-\d\d-\d\d$/.test(end) && end >= today.format()))) return false;
  const parent = await client.from('object').select('status,is_test,commercial_visibility').eq('id', row.object_id).maybeSingle();
  requireOk(!parent.error);
  if (parent.data?.status !== 'published' || parent.data.is_test !== false || parent.data.commercial_visibility !== 'active') return false;
  if (family.kind === 'new') {
    if (!family.canonicalKey.startsWith(row.object_id + '/') || row.extra?.portal_document_id) return false;
    return { id: row.id, object: row.object_id };
  }
  if (row.extra?.portal_document_id !== family.documentId) return false;
  const doc = await client.from('ref_document').select('extra').eq('id', family.documentId).maybeSingle();
  requireOk(!doc.error);
  const proof = doc.data?.extra;
  // A completed publication retains the claim ID. The temporary approval deadline no longer applies.
  if (proof?.source !== 'portal_photo' || proof.object_id !== row.object_id || proof.public_url !== url
    || proof.published_media_id !== row.id || proof.approval_claim_id !== family.claimId
    || proof.slot_state !== 'consumed' || !/^[a-f0-9]{64}$/.test(proof.upload_sha256)) return false;
  return { id: row.id, object: row.object_id, hash: proof.upload_sha256, pending: proof.photo_variants_pending === true };
}

export async function maintainPhotos(client, { appUrl, storageUrl, apply = false, confirmOrigin, limit = 25, page = 1 }) {
  const prefix = origin(appUrl) + PHOTO_ROUTE;
  requireOk(Number.isInteger(limit) && limit >= 1 && limit <= 100 && Number.isInteger(page) && page >= 1 && page <= 100);
  requireOk(typeof apply === 'boolean' && (!apply || confirmOrigin === origin(storageUrl)));
  await checkPrivate(client);
  const bucket = client.storage.from(MANAGED_PHOTO_BUCKET);
  const type = await client.from('ref_code').select('id').eq('domain', 'media_type').eq('code', 'photo').single();
  requireOk(!type.error && type.data?.id);
  // One flat page per invocation. Never print object keys, cursors, IDs or provider errors.
  let list;
  for (let n = 1; n <= page; n++) {
    const { data, error } = await bucket.listV2({ limit, with_delimiter: false, cursor: list?.nextCursor });
    requireOk(!error && Array.isArray(data?.objects) && data.objects.length <= limit && typeof data.hasNext === 'boolean');
    requireOk(n === page || (data.hasNext && data.nextCursor && data.nextCursor !== list?.nextCursor));
    list = data;
  }
  const stats = { apply, page, hasNext: list.hasNext, objects: list.objects.length, originals: 0,
    unreferenced: 0, abandonedCandidates: 0, excluded: 0, missingTiers: 0, pendingWithGaps: 0, created: 0, failed: 0 };
  for (const entry of list.objects) {
    const family = managedPhotoFamily(entry.key ?? entry.name);
    if (!(family?.kind === 'new' || (family?.kind === 'portal' && family.claimId))) continue;
    stats.originals++;
    try {
      const key = family.canonicalKey;
      const current = () => owner(client, family, prefix + key, type.data.id);
      const initial = await current();
      if (initial === null) {
        stats.unreferenced++;
        if (Date.parse(entry.created_at) < Date.now() - 86400000) stats.abandonedCandidates++;
        continue;
      }
      if (!initial) { stats.excluded++; continue; }
      const missing = {};
      for (const [tier, width] of Object.entries(PHOTO_VARIANT_WIDTHS)) {
        const existing = await info(bucket, photoVariantKey(family, tier));
        if (!existing) { missing[tier] = width; stats.missingTiers++; }
        else requireOk(existing.contentType === 'image/webp');
      }
      if (!Object.keys(missing).length) continue;
      if (initial.pending) stats.pendingWithGaps++;
      if (!apply) continue;
      const source = await info(bucket, key);
      requireOk(source?.id === entry.id && source.version && source.contentType === 'image/jpeg' && source.size <= MAX_INPUT_BYTES);
      const file = await bucket.download(key);
      requireOk(!file.error && file.data?.size === source.size);
      const buffer = Buffer.from(await file.data.arrayBuffer());
      const hash = createHash('sha256').update(buffer).digest('hex');
      requireOk(!initial.hash || initial.hash === hash);
      const recheck = async () => {
        await checkPrivate(client);
        const live = await info(bucket, key);
        requireOk(live?.id === source.id && live.version === source.version && live.size === source.size
          && JSON.stringify(await current()) === JSON.stringify(initial));
      };
      for await (const image of processPhotoSet({ buffer, mimeType: 'image/jpeg' }, missing)) {
        await recheck();
        const result = await bucket.upload(family.directory + '/' + image.filename, image.buffer, {
          upsert: false, cacheControl: '0', contentType: 'image/webp', metadata: { [PHOTO_SOURCE_SHA256_METADATA_KEY]: hash },
        });
        requireOk(!result.error && result.data);
        stats.created++;
        await recheck();
      }
    } catch { stats.failed++; }
  }
  return stats;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      apply: { type: 'boolean' }, 'confirm-origin': { type: 'string' }, limit: { type: 'string' }, page: { type: 'string' },
    } });
    const storageUrl = origin(process.env.NEXT_PUBLIC_SUPABASE_URL);
    const client = createClient(storageUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const stats = await maintainPhotos(client, { storageUrl, appUrl: process.env.NEXT_PUBLIC_APP_URL,
      apply: values.apply, confirmOrigin: values['confirm-origin'], limit: Number(values.limit ?? 25), page: Number(values.page ?? 1) });
    console.log(JSON.stringify(stats));
    if (stats.failed) process.exitCode = 1;
  } catch {
    console.error('Managed photo maintenance stopped. Check configuration, permissions and arguments.');
    process.exitCode = 1;
  }
}
