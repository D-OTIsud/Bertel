import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { inspectOrWritePhoto, reconcilePhotoJournal } from './backfill-photo-variants.mjs';
import { managedPhotoFamily, PHOTO_SOURCE_SHA256_METADATA_KEY } from '../src/lib/photo-storage-path.ts';

const key = 'HOTRUN0000000001/53534b6c-cc75-4230-b011-30c18a774e75.jpg';
const family = managedPhotoFamily(key);
const runCommand = promisify(execFile);
const command = fileURLToPath(new URL('./backfill-photo-variants.mjs', import.meta.url));

const published = { media_type_id: 'photo', place_id: null, visibility: 'public', is_published: true, rights_expires_at: null,
  parent: { status: 'published', is_test: false, commercial_visibility: 'active' } };

async function fixture({ canonicalKey = key, bucketName = 'media' } = {}) {
  const originalUrl = 'https://storage.example.test/storage/v1/object/public/' + bucketName + '/' + canonicalKey;
  const files = new Map();
  const journal = {
    attempts: new Map(),
    verified: new Map(),
    async record(entry) {
      if (entry.kind === 'intent' || entry.kind === 'created') this.attempts.set(entry.variantKey, entry);
      if (entry.kind === 'verified') this.verified.set(entry.canonicalKey, entry.signature);
      if (entry.kind === 'removed') this.attempts.delete(entry.variantKey);
    },
  };
  let version = 0;
  const insert = (path, bytes, contentType, metadata) => {
    const id = 'file-' + ++version;
    files.set(path, { bytes, id, version: String(version), size: bytes.length, contentType, metadata });
    return id;
  };
  const source = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#557766' } }).jpeg().toBuffer();
  insert(canonicalKey, source, 'image/jpeg');
  let failedPath;
  let lostResponsePath;
  let unavailableInfoPath;
  let deletedDuringWritePath;
  let mediaRow = { id: 'm1', url: originalUrl, ...published };
  const shared = [];
  let truncated = false;
  const removeSource = () => { mediaRow = null; files.delete(canonicalKey); };
  const uploads = [];
  const bucket = {
    async info(path) {
      if (unavailableInfoPath === path) throw Error('info_connection_lost');
      const file = files.get(path);
      return file ? { data: file, error: null } : { data: null, error: { status: 404 } };
    },
    async download(path) { return { data: new Blob([files.get(path).bytes]), error: null }; },
    async upload(path, bytes, { upsert, contentType, metadata }) {
      assert.equal(upsert, false);
      uploads.push(path);
      if (failedPath === path) return { error: { status: 500 } };
      assert.equal(files.has(path), false);
      const id = insert(path, bytes, contentType, metadata);
      if (deletedDuringWritePath === path) removeSource();
      if (lostResponsePath === path) {
        unavailableInfoPath = path;
        throw Error('upload_response_lost');
      }
      return { data: { id }, error: null };
    },
    async remove(paths) {
      for (const path of paths) files.delete(path);
      return { error: null };
    },
  };
  const query = {
    select: () => query,
    in: async () => {
      const data = mediaRow ? [mediaRow, ...shared] : shared;
      return { data, count: data.length + Number(truncated), error: null };
    },
  };
  const candidate = {
    family: managedPhotoFamily(canonicalKey, bucketName),
    urls: new Set([originalUrl]),
  };
  const summary = { bytesDownloaded: 0, bytesWritten: 0 };
  return {
    files, uploads, journal, bucket, insert,
    sha256: createHash('sha256').update(source).digest('hex'),
    failOn(path) { failedPath = path; },
    loseResponseOn(path) { lostResponsePath = path; unavailableInfoPath = undefined; },
    deleteDuringWriteOn(path) { deletedDuringWritePath = path; },
    replaceMediaFields(fields) { mediaRow = { ...mediaRow, ...fields }; },
    share(fields) { shared.push({ ...mediaRow, id: 'm2', ...fields }); },
    truncate() { truncated = true; },
    removeSource,
    inspect(apply, limit = 1) {
      return inspectOrWritePhoto(candidate, {
        bucket, client: { from: () => query }, journal, summary, apply, photoTypeId: 'photo',
        budget: { remaining: limit },
      });
    },
  };
}

test('imported JPEGs keep their original and use the full filename for create-only variants', async () => {
  const original = '1a2bc3ef.Path.063124.f10.webp';
  const run = await fixture({ canonicalKey: original, bucketName: 'old_media' });
  const source = run.files.get(original);
  assert.equal(await run.inspect(true), 'complete');
  assert.equal(await run.inspect(true), 'complete');
  assert.equal(run.files.get(original), source);
  assert.deepEqual(run.uploads, ['small', 'medium', 'large'].map((size) => 'photos/' + original + '/' + size + '.webp'));
  run.replaceMediaFields({ visibility: 'private' });
  assert.equal(await run.inspect(true), 'changed');
});

test('dry run writes nothing and apply resumes an interrupted set with create-only writes', async () => {
  const testRun = await fixture();
  assert.equal(await testRun.inspect(false), 'pending');
  assert.equal(testRun.uploads.length, 0);

  testRun.failOn(family.directory + '/medium.webp');
  await assert.rejects(testRun.inspect(true), /create_variant_failed/);
  assert.equal(testRun.journal.attempts.size, 2);
  testRun.failOn(undefined);
  assert.equal(await testRun.inspect(true), 'complete');
  assert.equal(await testRun.inspect(true, 0), 'complete');
  assert.equal(testRun.uploads.filter((path) => path.endsWith('small.webp')).length, 1);
  assert.equal(testRun.files.get(key).contentType, 'image/jpeg');
  const variant = testRun.files.get(family.directory + '/large.webp');
  const geometry = await sharp(variant.bytes).metadata();
  assert.equal(geometry.format, 'webp');
  assert.equal(geometry.width, 1200);
});

test('both portal layouts require a matching published document and keep claim-specific variants isolated', async () => {
  const documentId = 'c179379b-1e4b-404b-8227-d9f13e2d71a1';
  const claimId = '9ba77a7b-8abc-49f3-a764-661388dd7cb2';
  for (const directory of [`portal-approved/${documentId}`, `portal-approved/${documentId}/${claimId}`]) {
    const testRun = await fixture({ canonicalKey: `${directory}.jpg` });
    testRun.replaceMediaFields({ is_published: false, extra: { portal_document_id: documentId } });
    assert.equal(await testRun.inspect(true), 'changed');
    testRun.replaceMediaFields({ is_published: true, extra: { portal_document_id: claimId } });
    assert.equal(await testRun.inspect(true), 'changed');
    assert.equal(testRun.uploads.length, 0);
    testRun.replaceMediaFields({ extra: { portal_document_id: documentId } });
    assert.equal(await testRun.inspect(true), 'complete');
    assert.deepEqual(testRun.uploads, ['small', 'medium', 'large'].map(size => `${directory}/${size}.webp`));
  }
});

test('a stale snapshot cannot authorize removal even if this journal created the variants', async () => {
  const testRun = await fixture();
  assert.equal(await testRun.inspect(true), 'complete');
  const replaced = family.directory + '/small.webp';
  testRun.files.get(replaced).metadata.bertelPhotoBackfillAttempt = 'a-different-owner';
  const current = { managed: new Map() };
  assert.deepEqual(await reconcilePhotoJournal(testRun.bucket, testRun.journal, current, async () => true), { removed: 0, stale: 2 });
  assert.equal(testRun.files.size, 4);
  assert.equal(testRun.journal.attempts.size, 3);
});

test('restricted, unpublished, expired, mixed or incomplete current references cannot authorize a write', async () => {
  for (const fields of [{ place_id: 'place' }, { place_id: undefined }, { visibility: 'private' }, { visibility: 'partners' }, { kind: 'logo' }, { media_type_id: 'video' },
    { parent: null }, { parent: { status: 'draft', is_test: false } }, { parent: { status: 'archived', is_test: false } },
    { parent: { status: 'hidden', is_test: false } }, { parent: { status: 'published', is_test: true } },
    { parent: { status: 'published', is_test: false, commercial_visibility: 'lapsed' } },
    { visibility: null, is_published: false }, { is_published: undefined }, { rights_expires_at: '2000-01-01' },
    { rights_expires_at: 'invalid' }, { rights_expires_at: undefined }]) {
    const testRun = await fixture();
    testRun.share(fields);
    assert.equal(await testRun.inspect(true), 'changed');
    assert.equal(testRun.uploads.length, 0);
  }
  const truncated = await fixture();
  truncated.truncate();
  assert.equal(await truncated.inspect(true), 'changed');
  assert.equal(truncated.uploads.length, 0);
});

test('unpublished archive imports are ineligible even with null visibility', async () => {
  const run = await fixture({ canonicalKey: '1a2bc3ef.Path.063124.f10.webp', bucketName: 'old_media' });
  run.replaceMediaFields({ visibility: null, is_published: false });
  assert.equal(await run.inspect(true), 'changed');
  assert.equal(run.uploads.length, 0);
  run.replaceMediaFields({ is_published: true, rights_expires_at: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Indian/Reunion' }).format() });
  assert.equal(await run.inspect(true), 'complete');
});

test('a provider accepting invalid WebP bytes does not earn a verified receipt', async () => {
  const run = await fixture();
  const upload = run.bucket.upload;
  run.bucket.upload = (path, _bytes, options) => upload(path, Buffer.from('bad'), options);
  assert.equal(await run.inspect(true), 'conflict');
  assert.equal(run.journal.verified.size, 0);
  assert.equal(run.uploads.length, 1);
});

test('a complete receipt does not bypass fresh byte verification', async () => {
  const run = await fixture();
  assert.equal(await run.inspect(true), 'complete');
  const file = run.files.get(family.directory + '/small.webp');
  file.bytes = Buffer.alloc(file.size);
  assert.equal(await run.inspect(false), 'conflict');
  assert.equal(run.uploads.length, 3);
});

test('an unproven, mismatched, or invalid existing tier blocks a partial set', async () => {
  const valid = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#557766' } }).webp().toBuffer();
  for (const [bytes, marker] of [[valid, undefined], [valid, 'wrong'], [Buffer.from('bad'), 'current']]) {
    const testRun = await fixture();
    testRun.insert(family.directory + '/small.webp', bytes, 'image/webp',
      { [PHOTO_SOURCE_SHA256_METADATA_KEY]: marker === 'current' ? testRun.sha256 : marker });
    assert.equal(await testRun.inspect(true), 'conflict');
    assert.equal(testRun.uploads.length, 0);
  }
});

test('an unacknowledged write is resumed from its durable matching intent', async () => {
  const testRun = await fixture();
  const small = family.directory + '/small.webp';
  testRun.loseResponseOn(small);
  await assert.rejects(testRun.inspect(true), /info_connection_lost/);
  assert.equal(testRun.journal.attempts.get(small).kind, 'intent');
  testRun.loseResponseOn(undefined);
  assert.equal(await testRun.inspect(true), 'complete');
  assert.equal(testRun.uploads.filter((path) => path === small).length, 1);
  testRun.removeSource();
  assert.deepEqual(await reconcilePhotoJournal(testRun.bucket, testRun.journal, { managed: new Map() }), { removed: 0, stale: 3 });
});

test('a source deleted during writes stops further writes and reports the orphan for manual review', async () => {
  const testRun = await fixture();
  testRun.deleteDuringWriteOn(family.directory + '/small.webp');
  assert.equal(await testRun.inspect(true), 'changed');
  assert.deepEqual(await reconcilePhotoJournal(testRun.bucket, testRun.journal, { managed: new Map() }), { removed: 0, stale: 1 });
  assert.equal(testRun.files.size, 1);
});

test('CLI rejects live writes with missing log, mismatched target or verify', async () => {
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: 'https://storage.example.test', SUPABASE_SERVICE_ROLE_KEY: 'test-secret' };
  for (const [args, reason] of [
    [['--apply'], /apply_requires_log_and_exact_origin/],
    [['--apply', '--confirm-origin', 'https://other.example.test', '--log', join(tmpdir(), 'test-backfill.jsonl')], /apply_requires_log_and_exact_origin/],
    [['--apply', '--confirm-origin', 'https://storage.example.test', '--log', 'test-backfill.jsonl'], /log_must_be_outside_checkout/],
    [['--apply', '--verify'], /verify_requires_full_read_only_scope/],
    [['--workers', '13'], /invalid_workers/],
  ]) {
    await assert.rejects(runCommand(process.execPath, [command, ...args], { env, windowsHide: true }), { code: 1, stderr: reason });
  }
});

test('CLI verify reports incomplete coverage with a nonzero exit and no writes', async (t) => {
  const methods = [];
  const lookups = [];
  const server = createServer((request, response) => {
    methods.push(request.method);
    const { pathname: path, searchParams } = new URL(request.url, 'http://localhost');
    response.setHeader('content-type', 'application/json');
    if (path === '/rest/v1/ref_code' && searchParams.get('domain') === 'eq.media_type'
      && searchParams.get('code') === 'eq.photo') response.end(JSON.stringify({ id: 'photo' }));
    else if (path === '/rest/v1/media') {
      const address = 'http://127.0.0.1:' + server.address().port;
      if (searchParams.get('url')?.startsWith('in.')) response.setHeader('content-range', '0-0/1');
      response.end(JSON.stringify([
        { id: 'm1', url: address + '/storage/v1/object/public/media/' + key, ...published },
        { id: 'm2', url: address + '/storage/v1/object/public/old_media/1a2bc3ef.Path.063124.jpg', ...published, visibility: null },
        { id: 'm3', url: address + '/storage/v1/object/public/old_media/1a2bc3ef.Path.063125.jpg', ...published, visibility: 'private' },
      ].filter((row) => !searchParams.get('url')?.startsWith('in.') || searchParams.get('url').includes(row.url))));
    } else if (path.startsWith('/rest/v1/')) response.end('[]');
    else {
      lookups.push(path);
      response.statusCode = 404;
      response.end(JSON.stringify({ statusCode: '404', message: 'not found' }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:' + server.address().port, SUPABASE_SERVICE_ROLE_KEY: 'test-secret' };
  await assert.rejects(runCommand(process.execPath, [command, '--verify', '--workers', '2'], { env, windowsHide: true }), (error) => {
    assert.equal(error.code, 1);
    assert.equal(JSON.parse(error.stdout).ready, false);
    assert.equal(JSON.parse(error.stdout).missing, 2);
    assert.equal(JSON.parse(error.stdout).excluded, 1);
    return true;
  });
  assert.deepEqual(lookups.sort(), ['/storage/v1/object/info/media/' + key, '/storage/v1/object/info/old_media/1a2bc3ef.Path.063124.jpg',
    ...['large', 'medium', 'small'].map((size) => '/storage/v1/object/info/old_media/photos/1a2bc3ef.Path.063125.jpg/' + size + '.webp')]);
  assert.equal(methods.some((method) => method !== 'GET'), false);
});

test('CLI reports excluded variants without a journal and never sweeps other scopes on apply', async (t) => {
  const methods = [];
  const lookups = [];
  const staged = await fixture();
  assert.equal(await staged.inspect(true), 'complete');
  const archive = '1a2bc3ef.Path.063124.jpg';
  const server = createServer((request, response) => {
    methods.push(request.method);
    const { pathname } = new URL(request.url, 'http://localhost');
    const address = 'http://127.0.0.1:' + server.address().port;
    response.setHeader('content-type', 'application/json');
    if (pathname === '/rest/v1/ref_code') response.end(JSON.stringify({ id: 'photo' }));
    else if (pathname === '/rest/v1/media') {
      const url = address + '/storage/v1/object/public/old_media/' + archive;
      response.end(JSON.stringify([
        { id: 'm1', url, ...published, visibility: null },
        { id: 'm2', url, ...published, visibility: null, is_published: false },
      ]));
    } else if (pathname === '/rest/v1/object_list') {
      response.end(JSON.stringify([{ id: 'l1', cover_url: address + '/storage/v1/object/public/old_media/1a2bc3ef.Path.063125.jpg' }]));
    } else if (pathname.startsWith('/rest/v1/')) response.end('[]');
    else {
      lookups.push(pathname);
      if (pathname.includes(archive)) response.end(JSON.stringify({ id: 'existing' }));
      else {
        response.statusCode = 404;
        response.end(JSON.stringify({ statusCode: '404', message: 'not found' }));
      }
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: 'test-secret' };
  await assert.rejects(runCommand(process.execPath, [command, '--verify'], { env, windowsHide: true }), (error) => {
    const report = JSON.parse(error.stdout);
    assert.equal(report.ready, false);
    assert.equal(report.currentEligible, 0);
    assert.equal(report.excluded, 2);
    assert.equal(report.excludedVariants, 3);
    assert.equal(report.bytesDownloaded, 0);
    return true;
  });
  assert.equal(lookups.length, 6);
  assert.ok(lookups.every((p) => p.startsWith('/storage/v1/object/info/old_media/photos/')));
  const temp = await mkdtemp(join(tmpdir(), 'bertel-photo-audit-'));
  const log = join(temp, 'journal.jsonl');
  t.after(async () => {
    await rm(log, { force: true });
    await rmdir(temp);
  });
  const entries = [{ type: 'bertel-photo-backfill', version: 2, origin }, ...staged.journal.attempts.values()];
  await writeFile(log, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  for (const scope of [['--kind', 'imported'], ['--after-key', key]]) {
    lookups.length = 0;
    const { stdout } = await runCommand(process.execPath, [command, '--apply', '--confirm-origin', origin, '--log', log, ...scope],
      { env, windowsHide: true });
    const report = JSON.parse(stdout);
    assert.equal(report.removed, 0);
    assert.equal(report.ready, false);
    assert.ok(lookups.every((p) => p.startsWith('/storage/v1/object/info/old_media/photos/')));
  }
  assert.ok(methods.every((m) => m === 'GET'));
});

test('CLI cutover verifies bytes, then rechecks authority before reporting ready', async (t) => {
  const testRun = await fixture();
  assert.equal(await testRun.inspect(true), 'complete');
  let liveChecks = 0;
  const methods = [];
  const server = createServer((request, response) => {
    methods.push(request.method);
    const url = new URL(request.url, 'http://localhost');
    const storage = /^\/storage\/v1\/object\/(info\/)?media\/(.+)$/.exec(url.pathname);
    if (storage) {
      const file = testRun.files.get(storage[2]);
      if (!storage[1]) {
        response.setHeader('content-type', file.contentType);
        response.end(file.bytes);
      } else {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ id: file.id, version: file.version, size: file.size,
          content_type: file.contentType, metadata: file.metadata }));
      }
      return;
    }
    response.setHeader('content-type', 'application/json');
    if (url.pathname === '/rest/v1/ref_code') response.end(JSON.stringify({ id: 'photo' }));
    else if (url.pathname === '/rest/v1/media') {
      const address = 'http://127.0.0.1:' + server.address().port;
      const finalCheck = url.searchParams.get('url')?.startsWith('in.') && ++liveChecks === 6;
      response.setHeader('content-range', '0-0/1');
      response.end(JSON.stringify([{ id: 'm1', url: address + '/storage/v1/object/public/media/' + key,
        ...published, visibility: finalCheck ? 'private' : 'public' }]));
    } else response.end('[]');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:' + server.address().port, SUPABASE_SERVICE_ROLE_KEY: 'test-secret' };
  const { stdout } = await runCommand(process.execPath, [command, '--verify'], { env, windowsHide: true });
  const good = JSON.parse(stdout);
  assert.equal(good.ready, true);
  assert.equal(good.bytesDownloaded, [...testRun.files.values()].reduce((sum, file) => sum + file.size, 0));
  assert.equal(liveChecks, 3);
  await assert.rejects(runCommand(process.execPath, [command, '--verify'], { env, windowsHide: true }), (error) => {
    const report = JSON.parse(error.stdout);
    assert.equal(error.code, 1);
    assert.equal(report.complete, 1);
    assert.equal(report.finalChanges, 1);
    assert.equal(report.ready, false);
    return true;
  });
  assert.equal(liveChecks, 6);
  assert.equal(methods.some((method) => method !== 'GET'), false);
});
