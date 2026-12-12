import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { MANAGED_PHOTO_BUCKET } from '../src/lib/photo-storage-path.ts';

const maxBytes = 20 * 1024 * 1024;
const formats = ['image/jpeg', 'image/webp'];

// One-time operator preflight. Never convert or change an existing bucket.
export async function prepareBucket(storage, origin, { create = false, confirmOrigin } = {}) {
  const target = new URL(origin);
  if (target.protocol !== 'https:' || target.origin !== origin || (create && confirmOrigin !== origin)) {
    throw Error('unconfirmed_project');
  }
  const buckets = await storage.listBuckets();
  if (buckets.error || !Array.isArray(buckets.data)) throw Error('inventory_failed');
  if (!buckets.data.some(bucket => bucket.id === MANAGED_PHOTO_BUCKET)) {
    if (!create) return { ready: false, reason: 'missing' };
    const created = await storage.createBucket(MANAGED_PHOTO_BUCKET, {
      public: false, fileSizeLimit: maxBytes, allowedMimeTypes: formats,
    });
    if (created.error) throw Error('creation_unconfirmed');
  }
  const { data, error } = await storage.getBucket(MANAGED_PHOTO_BUCKET);
  if (error || data?.id !== MANAGED_PHOTO_BUCKET || data.public !== false ||
      Number(data.file_size_limit) !== maxBytes || data.allowed_mime_types?.length !== formats.length ||
      !formats.every(type => data.allowed_mime_types.includes(type))) throw Error('incompatible_bucket');
  return { ready: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { create: { type: 'boolean' }, 'confirm-origin': { type: 'string' } } });
    const origin = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const client = createClient(origin, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const result = await prepareBucket(client.storage, origin, { create: values.create, confirmOrigin: values['confirm-origin'] });
    console.log(JSON.stringify(result));
    if (!result.ready) process.exitCode = 1;
  } catch {
    console.error('Private photo bucket not confirmed. Check the target, privacy and allowed file types before release.');
    process.exitCode = 1;
  }
}
