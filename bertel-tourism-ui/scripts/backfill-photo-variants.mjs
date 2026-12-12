import { appendFile, readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { MAX_DIMENSION_PX, MAX_INPUT_BYTES, processPhotoSet } from '../src/app/api/media/upload/process-image.ts';
import {
  managedPhotoFamily, managedPhotoFromPublicUrl, photoVariantKey, photoVariantMetadata, OLD_PHOTO_BUCKET, OLD_PUBLIC_PHOTO_PREFIX,
  PHOTO_BACKFILL_ATTEMPT_METADATA_KEY, PHOTO_BUCKET, PHOTO_SOURCE_SHA256_METADATA_KEY,
  PHOTO_VARIANT_SIZES, PHOTO_VARIANT_WIDTHS, PUBLIC_PHOTO_PREFIX,
} from '../src/lib/photo-storage-path.ts';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PAGE_SIZE = 200;
// Imported filenames are flat. The media bucket always uses namespaced keys.
function familyForKey(key) {
  return managedPhotoFamily(key) ?? managedPhotoFamily(key, OLD_PHOTO_BUCKET);
}

// Bound concurrent downloads/encodes. Wait for in-flight work to finish on error.
async function forEachPhoto(items, workers, processItem) {
  for (let i = 0; i < items.length; i += workers) {
    const results = await Promise.allSettled(items.slice(i, i + workers).map(processItem));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}
const SOURCES = [
  { table: 'media', column: 'url', fields: 'id,url,place_id,media_type_id,kind,visibility,is_published,rights_expires_at,extra,parent:object!media_object_id_fkey(status,is_test,commercial_visibility)' },
  { table: 'object', column: 'cached_main_image_url', fields: 'id,cached_main_image_url' },
  { table: 'object_list', column: 'cover_url', fields: 'id,cover_url' },
];

function isMissing(error) {
  return error.status === 404 || ['404', 'NoSuchKey', 'NotFound'].includes(error.statusCode);
}

async function info(bucket, key) {
  const { data, error } = await bucket.info(key);
  if (error && !isMissing(error)) throw new Error('storage_info_failed');
  return data ?? null;
}

function revision(file) {
  if (!file?.id || !(file.version || file.etag || file.lastModified)) return null;
  return JSON.stringify([file.id, file.version, file.etag, file.lastModified, file.size]);
}

function variantProof(file) {
  const version = revision(file);
  if (!version || file.contentType !== 'image/webp') return null;
  const { sourceSha256, backfillAttempt } = photoVariantMetadata(file);
  return JSON.stringify([version, sourceSha256, backfillAttempt]);
}

function isAttemptFile(entry, file) {
  const metadata = photoVariantMetadata(file);
  if (!revision(file) || metadata.backfillAttempt !== entry.marker
    || metadata.sourceSha256 !== entry.sourceSha256) return false;
  return !entry.id || (file.id === entry.id && revision(file) === entry.variantRevision);
}

const reunionDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Indian/Reunion' });

function isEligiblePhoto(row, family, photoTypeId) {
  // The current public inventory consists only of root gallery photos. Do not
  // infer authority for a missing parent, place, test record or mixed family.
  if (row.parent?.status !== 'published' || row.parent.is_test !== false || row.parent.commercial_visibility !== 'active') return false;
  if (row.place_id !== null || row.media_type_id !== photoTypeId || row.kind === 'logo' || row.is_published !== true
    || (row.visibility !== null && row.visibility !== 'public')) return false;
  // rights_expires_at is an inclusive PostgreSQL date. Missing data fails closed.
  const end = row.rights_expires_at;
  if (end !== null && (typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < reunionDay.format())) return false;
  return family.kind !== 'portal' || (row.visibility === 'public' && row.extra?.portal_document_id === family.documentId);
}

async function loadInventory(client, storageUrl, photoTypeId) {
  const candidates = new Map();
  const external = new Map();
  const unsupported = new Map();
  const preserved = new Map();
  const origin = new URL(storageUrl).origin;
  let duplicateReferences = 0;
  for (const source of SOURCES) {
    let after;
    for (;;) {
      let query = client.from(source.table).select(source.fields).not(source.column, 'is', null);
      if (source.table === 'media') query = query.eq('media_type_id', photoTypeId);
      if (after) query = query.gt('id', after);
      const { data, error } = await query.order('id').limit(PAGE_SIZE);
      if (error || !Array.isArray(data)) throw new Error(`inventory_failed:${source.table}`);
      for (const row of data) {
        const url = row[source.column];
        if (typeof url !== 'string' || !url) continue;
        const family = managedPhotoFromPublicUrl(url, storageUrl);
        if (!family) {
          let category = external;
          try {
            const parsed = new URL(url);
            if (parsed.origin === origin) {
              category = (parsed.pathname.startsWith(PUBLIC_PHOTO_PREFIX) || parsed.pathname.startsWith(OLD_PUBLIC_PHOTO_PREFIX))
                && !parsed.search && !parsed.hash
                ? unsupported : preserved;
            }
          } catch { /* Malformed external reference. */ }
          category.set(url, { table: source.table, id: row.id });
          continue;
        }
        let candidate = candidates.get(family.canonicalKey);
        if (candidate) duplicateReferences += 1;
        else {
          candidate = { family, urls: new Set(), published: false, blocked: false };
          candidates.set(family.canonicalKey, candidate);
        }
        candidate.urls.add(url);
        // A cache or list cover is useful for inventory, never for permission.
        if (source.table === 'media') {
          if (isEligiblePhoto(row, family, photoTypeId)) candidate.published = true;
          else candidate.blocked = true;
        }
      }
      if (data.length < PAGE_SIZE) break;
      after = data.at(-1).id;
    }
  }
  const managed = new Map();
  const excluded = new Map();
  for (const [key, candidate] of candidates) {
    if (candidate.published && !candidate.blocked) managed.set(key, candidate);
    else excluded.set(key, candidate);
  }
  return { managed, external, unsupported, preserved, excluded, duplicateReferences };
}

async function hasCurrentReference(client, candidate, photoTypeId) {
  // Check all current rows, including late arrivals and type changes. Refuse
  // truncated results rather than overlooking a restricted reference.
  const media = SOURCES[0];
  const current = await client.from(media.table).select(media.fields, { count: 'exact' }).in(media.column, [...candidate.urls]);
  if (current.error || !Array.isArray(current.data)) throw new Error('reference_check_failed:media');
  return current.data.length > 0 && current.count === current.data.length
    && current.data.every((row) => isEligiblePhoto(row, candidate.family, photoTypeId));
}

async function readBytes(bucket, key, file, summary) {
  if (typeof file.size !== 'number' || file.size < 1 || file.size > MAX_INPUT_BYTES) throw Error('invalid_asset_size');
  const { data, error } = await bucket.download(key);
  if (!data || error) throw Error('storage_download_failed');
  if (data.size !== file.size || data.size > MAX_INPUT_BYTES) throw Error('asset_changed');
  summary.bytesDownloaded += data.size;
  return Buffer.from(await data.arrayBuffer());
}

function expectedGeometry(metadata, size) {
  const { width, height } = metadata.autoOrient ?? metadata;
  const scale = Math.min(1, PHOTO_VARIANT_WIDTHS[size] / width, MAX_DIMENSION_PX / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function inspectVariant(bucket, key, file, expected, maxWidth, summary) {
  const bytes = await readBytes(bucket, key, file, summary);
  try {
    const image = sharp(bytes);
    const shape = await image.metadata();
    // A new family was encoded from the input, while the verifier sees the
    // rounded dimensions of its canonical JPEG. Permit a one-pixel difference.
    if (shape.format !== 'webp' || !shape.width || !shape.height || shape.width > maxWidth
      || shape.height > MAX_DIMENSION_PX || shape.exif || shape.iptc || shape.xmp
      || Math.abs(shape.width - expected.width) > 1 || Math.abs(shape.height - expected.height) > 1) return false;
    await image.stats(); // Decode the pixels as well as reading the dimensions.
    return true;
  } catch {
    return false;
  }
}

export async function inspectOrWritePhoto(candidate, { bucket, client, photoTypeId, apply, journal, budget, summary }) {
  const { family } = candidate;
  const key = family.canonicalKey;
  if (!await hasCurrentReference(client, candidate, photoTypeId)) return 'changed';
  const source = await info(bucket, key);
  if (!source) return 'missing';
  const sourceRevision = revision(source);
  if (source.contentType !== 'image/jpeg' || !sourceRevision || typeof source.size !== 'number'
    || source.size < 1 || source.size > MAX_INPUT_BYTES) return 'unsupportedSource';
  const variants = new Map();
  for (const size of PHOTO_VARIANT_SIZES) {
    const variantKey = photoVariantKey(family, size);
    variants.set(size, { key: variantKey, file: await info(bucket, variantKey) });
  }
  const sourceIsCurrent = async () => revision(await info(bucket, key)) === sourceRevision
    && await hasCurrentReference(client, candidate, photoTypeId);
  const signature = [sourceRevision, ...[...variants.values()].map(({ file }) => variantProof(file))];
  // Only resume an apply batch from receipts. Dry runs and --verify must
  // download and decode every file even if the previous revision matches.
  if (apply && signature.every(Boolean) && journal.verified.get(key) === JSON.stringify(signature)) {
    return await sourceIsCurrent() ? 'complete' : 'changed';
  }
  if (budget.remaining === 0) return 'deferred';
  budget.remaining -= 1;

  const input = { buffer: await readBytes(bucket, key, source, summary), mimeType: 'image/jpeg' };
  const sourceSha256 = createHash('sha256').update(input.buffer).digest('hex');
  let sourceMetadata;
  try {
    const image = sharp(input.buffer);
    sourceMetadata = await image.metadata();
    if (sourceMetadata.format !== 'jpeg') return 'unsupportedSource';
    await image.stats();
  } catch {
    return 'corrupt';
  }
  const missingWidths = {};
  for (const [size, variant] of variants) {
    if (!variant.file) missingWidths[size] = PHOTO_VARIANT_WIDTHS[size];
    else {
      // Older mutable paths need proof of the exact source JPEG, not just
      // matching dimensions. New families are written together before reference.
      if (!variantProof(variant.file)
        || (family.kind !== 'new' && photoVariantMetadata(variant.file).sourceSha256 !== sourceSha256)) return 'conflict';
      if (!await inspectVariant(bucket, variant.key, variant.file, expectedGeometry(sourceMetadata, size), PHOTO_VARIANT_WIDTHS[size], summary)) return 'conflict';
    }
  }
  const hasMissing = Object.keys(missingWidths).length > 0;
  if (hasMissing && !apply) return 'pending';
  for await (const image of processPhotoSet(input, missingWidths)) {
    const size = image.filename.slice(0, -'.webp'.length);
    const variantKey = photoVariantKey(family, size);
    const previous = journal.attempts.get(variantKey);
    const entry = previous?.kind === 'intent' && previous.sourceRevision === sourceRevision && previous.sourceSha256 === sourceSha256
      ? previous
      : { kind: 'intent', canonicalKey: key, variantKey, marker: randomUUID(), sourceRevision, sourceSha256 };
    if (entry !== previous) await journal.record(entry); // Durable before issuing the write.
    if (!await sourceIsCurrent()) return 'changed';
    let response;
    try {
      response = await bucket.upload(variantKey, image.buffer, {
        upsert: false, contentType: 'image/webp', cacheControl: family.kind === 'portal' ? '3600' : '31536000',
        metadata: { [PHOTO_SOURCE_SHA256_METADATA_KEY]: sourceSha256, [PHOTO_BACKFILL_ATTEMPT_METADATA_KEY]: entry.marker },
      });
    } catch { /* The write might have reached Storage despite a lost response. */ }
    const file = await info(bucket, variantKey);
    if (!isAttemptFile(entry, file) || (response?.data?.id && response.data.id !== file.id)) throw Error('create_variant_failed');
    summary.bytesWritten += image.buffer.byteLength;
    await journal.record({ ...entry, kind: 'created', id: file.id, variantRevision: revision(file) });
    if (!variantProof(file)
      || !await inspectVariant(bucket, variantKey, file, expectedGeometry(sourceMetadata, size), PHOTO_VARIANT_WIDTHS[size], summary)) return 'conflict';
    variants.get(size).file = file;
  }
  const finalSignature = [sourceRevision];
  for (const variant of variants.values()) {
    const proof = variantProof(await info(bucket, variant.key));
    if (!proof || proof !== variantProof(variant.file)) return 'changed';
    finalSignature.push(proof);
  }
  if (!await sourceIsCurrent()) return 'changed';
  await journal.record({ kind: 'verified', canonicalKey: key, signature: JSON.stringify(finalSignature) });
  return 'complete';
}

async function openJournal(logPath, origin) {
  const attempts = new Map();
  const verified = new Map();
  const add = (entry) => {
    if (!entry || typeof entry !== 'object') throw Error('invalid_log_entry');
    if (entry.kind === 'check' || entry.kind === 'unmanaged') return;
    if (typeof entry.canonicalKey !== 'string') throw Error('invalid_log_key');
    const family = familyForKey(entry.canonicalKey);
    if (!family) throw Error('invalid_log_key');
    if (entry.kind === 'verified' && typeof entry.signature === 'string') verified.set(entry.canonicalKey, entry.signature);
    else if (['intent', 'created', 'removed'].includes(entry.kind)
      && PHOTO_VARIANT_SIZES.some((size) => photoVariantKey(family, size) === entry.variantKey)
      && typeof entry.sourceRevision === 'string' && /^[a-f0-9-]{36}$/.test(entry.marker)
      && /^[a-f0-9]{64}$/.test(entry.sourceSha256)) {
      if (entry.kind === 'removed') {
        if (attempts.get(entry.variantKey)?.marker === entry.marker) attempts.delete(entry.variantKey);
      } else {
        if (entry.kind === 'created' && (typeof entry.id !== 'string' || typeof entry.variantRevision !== 'string')) {
          throw Error('invalid_created_entry');
        }
        attempts.set(entry.variantKey, entry);
      }
    } else throw Error('invalid_log_entry');
  };
  let tail = Promise.resolve();
  const write = (entry) => {
    if (logPath) tail = tail.then(() => appendFile(logPath, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600, flush: true }));
    return tail;
  };
  if (logPath) {
    let raw = '';
    try { raw = await readFile(logPath, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (raw) {
      const [header, ...entries] = raw.trim().split('\n').map((line) => JSON.parse(line));
      if (header.type !== 'bertel-photo-backfill' || header.version !== 2 || header.origin !== origin) {
        throw Error('log_target_mismatch');
      }
      for (const entry of entries) add(entry);
    } else {
      await write({ type: 'bertel-photo-backfill', version: 2, origin });
    }
  }
  return { attempts, verified, record: async (entry) => { await write(entry); add(entry); } };
}

// A historical receipt can establish who created a derivative. It cannot
// prevent concurrent reattachment. Reconciliation is always report-only.
export async function reconcilePhotoJournal(bucket, journal, currentInventory, currentReference, workers = 1) {
  let stale = 0;
  await forEachPhoto([...journal.attempts.values()], workers, async (entry) => {
    const candidate = currentInventory.managed.get(entry.canonicalKey);
    if (candidate && revision(await info(bucket, entry.canonicalKey)) === entry.sourceRevision
      && await currentReference(candidate)) return;
    const file = await info(bucket, entry.variantKey);
    if (file && isAttemptFile(entry, file)) {
      stale += 1;
      await journal.record({ kind: 'check', canonicalKey: entry.canonicalKey, status: 'manual_review', variantKey: entry.variantKey });
    }
  });
  return { removed: 0, stale };
}

async function main() {
  const { values } = parseArgs({ options: {
    apply: { type: 'boolean' }, verify: { type: 'boolean' }, help: { type: 'boolean' }, limit: { type: 'string' }, workers: { type: 'string' },
    log: { type: 'string' }, 'confirm-origin': { type: 'string' }, kind: { type: 'string' }, 'after-key': { type: 'string' },
  } });
  if (values.help) {
    console.log('node scripts/backfill-photo-variants.mjs [--limit 25] [--workers 1] [--kind legacy|portal|new|imported] [--after-key <canonical-key>] [--log <private-file>] [--verify | --apply --confirm-origin <origin>]');
    console.log('--limit bounds raster processing. Inventory and metadata checks still paginate all matching references.');
    console.log('--apply only creates missing derivatives. Stale and excluded variants require manual review. No mode deletes files.');
    console.log('--verify downloads and decodes each eligible file without using cached receipts. Only this read-only mode can report ready.');
    return;
  }
  if (values.verify && (values.apply || values.kind || values['after-key'])) throw Error('verify_requires_full_read_only_scope');
  const limit = values.limit === undefined ? (values.verify ? Infinity : 25) : Number(values.limit);
  const workers = Number(values.workers ?? 1);
  if (!Number.isInteger(workers) || workers < 1 || workers > 12) throw Error('invalid_workers');
  if (values.limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 5000)) {
    throw Error('limit_must_be_between_1_and_5000');
  }
  if (values.apply && (!values.log || !values['confirm-origin'])) throw Error('apply_requires_log_and_exact_origin');
  const storageUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!storageUrl || !secret) throw Error('supabase_configuration_missing');
  const target = new URL(storageUrl);
  if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password || target.search || target.hash) {
    throw Error('invalid_supabase_url');
  }
  const origin = target.origin;
  if (values.kind && !['legacy', 'portal', 'new', 'imported'].includes(values.kind)) throw Error('invalid_kind');
  if (values['after-key'] && !familyForKey(values['after-key'])) throw Error('invalid_after_key');
  const logPath = values.log ? resolve(values.log) : null;
  if (logPath) {
    const inRepo = relative(REPO_ROOT, logPath);
    if (!isAbsolute(inRepo) && inRepo !== '..' && !inRepo.startsWith(`..${sep}`)) {
      throw Error('log_must_be_outside_checkout');
    }
  }
  if (values.apply && (!logPath || values['confirm-origin'] !== origin)) throw Error('apply_requires_log_and_exact_origin');

  const journal = await openJournal(logPath, origin);
  const client = createClient(storageUrl, secret, { auth: { autoRefreshToken: false, persistSession: false } });
  const standard = client.storage.from(PHOTO_BUCKET);
  const imported = client.storage.from(OLD_PHOTO_BUCKET);
  const bucketFor = (family) => family.kind === 'imported' ? imported : standard;
  const { data: photoType, error } = await client.from('ref_code').select('id')
    .eq('domain', 'media_type').eq('code', 'photo').single();
  if (error || !photoType?.id) throw Error('photo_type_unavailable');
  const inventory = await loadInventory(client, storageUrl, photoType.id);
  const inScope = (family) => (!values.kind || family.kind === values.kind)
    && (!values['after-key'] || family.canonicalKey > values['after-key']);
  const budget = { remaining: limit };
  const counts = { complete: 0, pending: 0, deferred: 0, missing: 0, corrupt: 0, unsupportedSource: 0, conflict: 0, changed: 0, failed: 0 };
  const summary = { bytesDownloaded: 0, bytesWritten: 0 };
  await forEachPhoto([...inventory.managed.keys()].sort(), workers, async (key) => {
    const candidate = inventory.managed.get(key);
    const bucket = bucketFor(candidate.family);
    if (!inScope(candidate.family)) {
      counts.deferred += 1;
      return;
    }
    try {
      const result = await inspectOrWritePhoto(candidate, { bucket, client, photoTypeId: photoType.id, apply: values.apply, journal, budget, summary });
      counts[result] += 1;
      if (result !== 'complete' && result !== 'deferred') await journal.record({ kind: 'check', canonicalKey: key, status: result });
    } catch (error) {
      counts.failed += 1;
      await journal.record({ kind: 'check', canonicalKey: key, status: 'failed',
        reason: error instanceof Error && /^[a-z0-9_:]+$/.test(error.message) ? error.message : 'unresolved_error' });
    }
  });
  const current = await loadInventory(client, storageUrl, photoType.id);
  if (logPath) {
    for (const [status, details] of [['external', current.external], ['unsupported', current.unsupported], ['preserved', current.preserved]]) {
      for (const record of details.values()) await journal.record({ kind: 'unmanaged', status, ...record });
    }
  }
  const addedDuringRun = [...current.managed.keys()].filter((key) => !inventory.managed.has(key)).length;
  const deletedDuringRun = [...inventory.managed.keys()].filter((key) => !current.managed.has(key)).length;
  const cleanup = { removed: 0, stale: 0, excludedVariants: 0 };
  // Count existing public derivatives on ineligible references even if the
  // operator has no historical log. Never download the excluded content.
  await forEachPhoto([...current.excluded.values()].filter(({ family }) => inScope(family)), workers, async ({ family }) => {
    for (const size of PHOTO_VARIANT_SIZES) {
      const variantKey = photoVariantKey(family, size);
      if (await info(bucketFor(family), variantKey)) {
        cleanup.excludedVariants += 1;
        await journal.record({ kind: 'check', canonicalKey: family.canonicalKey, status: 'excluded_variant', variantKey });
      }
    }
  });
  for (const bucket of [standard, imported]) {
    const attempts = [...journal.attempts.values()].filter((entry) => {
      const family = familyForKey(entry.canonicalKey);
      return inScope(family) && !current.excluded.has(entry.canonicalKey) && bucketFor(family) === bucket;
    });
    const result = await reconcilePhotoJournal(bucket, { ...journal, attempts }, current,
      (candidate) => hasCurrentReference(client, candidate, photoType.id), workers);
    cleanup.stale += result.stale;
    cleanup.removed += result.removed;
  }
  let finalChanges = 0;
  if (values.verify && counts.complete === current.managed.size && !addedDuringRun && !deletedDuringRun) {
    // At cutover, recheck every verified revision against the reconciled
    // inventory. A source may have changed while later batches were read.
    await forEachPhoto([...current.managed], workers, async ([key, candidate]) => {
      const bucket = bucketFor(candidate.family);
      const signature = [revision(await info(bucket, key))];
      for (const size of PHOTO_VARIANT_SIZES) {
        signature.push(variantProof(await info(bucket, photoVariantKey(candidate.family, size))));
      }
      if (!signature.every(Boolean) || journal.verified.get(key) !== JSON.stringify(signature)
        || !await hasCurrentReference(client, candidate, photoType.id)) {
        finalChanges += 1;
        await journal.record({ kind: 'check', canonicalKey: key, status: 'changed_at_cutover' });
      }
    });
  }
  const ready = values.verify === true && counts.complete === current.managed.size && !addedDuringRun && !deletedDuringRun
    && !finalChanges && !current.unsupported.size && !cleanup.stale && !cleanup.excludedVariants;
  console.log(JSON.stringify({
    mode: values.apply ? 'apply' : values.verify ? 'verify' : 'dry-run',
    rasterProcessingLimit: Number.isFinite(limit) ? limit : null, eligibleAtStart: inventory.managed.size,
    currentEligible: current.managed.size, external: current.external.size, unsupported: current.unsupported.size, preserved: current.preserved.size,
    excluded: current.excluded.size, duplicateReferences: current.duplicateReferences,
    addedDuringRun, deletedDuringRun, finalChanges, ...counts, ...summary, ...cleanup,
    ready,
  }, null, 2));
  if (values.verify && !ready) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Photo backfill stopped: ${error instanceof Error && /^[a-z0-9_:]+$/.test(error.message) ? error.message : 'unresolved_error'}`);
    process.exitCode = 1;
  });
}
