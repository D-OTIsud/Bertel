import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { maintainPhotos } from './managed-photo-maintenance.mjs';

const origin = 'https://storage.example';
const appUrl = 'https://app.example';
const options = { appUrl, storageUrl: origin };
const apply = { ...options, apply: true, confirmOrigin: origin };
const document = '12afefed-cc17-4cb7-b804-0bcbd982c2db';
const claim = '3ff7e7e7-cc17-4cb7-b804-0bcbd982c2db';
const object = 'HOTDEM0000000001';
const jpeg = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#eee' } }).jpeg().toBuffer();
const hash = createHash('sha256').update(jpeg).digest('hex');

function fixture(portal = true) {
  const dir = portal ? 'portal-approved/' + document + '/' + claim : object + '/photos/' + claim;
  const key = dir + (portal ? '.jpg' : '/photo.jpg');
  const url = appUrl + '/api/media/photo/' + key;
  const media = { id: 'm', url, object_id: object, place_id: null, media_type_id: 'photo', visibility: 'public',
    rights_expires_at: null, is_published: true, extra: portal ? { portal_document_id: document } : {} };
  const doc = { source: 'portal_photo', public_url: url, approval_claim_id: claim, published_media_id: 'm', object_id: object,
    slot_state: 'consumed', upload_sha256: hash, photo_variants_pending: true };
  const parent = { status: 'published', commercial_visibility: 'active', is_test: false };
  const rows = [media], writes = [];
  const files = new Map([
    [key, { id: 'key', version: 'v1', size: jpeg.length, contentType: 'image/jpeg' }],
    [dir + '/small.webp', { id: 'small', size: 12, contentType: 'image/webp' }],
  ]);
  const bucket = {
    listV2: async () => ({ data: { objects: [{ key, id: 'key', created_at: '2021-01-01' }], hasNext: false } }),
    info: async k => files.has(k) ? { data: files.get(k) } : { error: { status: 404 } },
    download: async k => { assert.equal(k, key); return { data: new Blob([jpeg]) }; },
    upload: async (k, bytes, settings) => {
      assert.equal(files.has(k), false);
      files.set(k, { id: k, size: bytes.length, contentType: settings.contentType });
      writes.push({ k, bytes, settings });
      return { data: { path: k } };
    },
  };
  const client = {
    storage: {
      getBucket: async () => ({ data: { public: false } }),
      from: id => { assert.equal(id, 'managed-photos'); return bucket; },
    },
    from: table => ({
      select() { return this; },
      eq(column, value) {
        if (table === 'media') assert.deepEqual([column, value], ['url', url]);
        if (table === 'object') assert.equal(value, object);
        if (table === 'ref_document') assert.equal(value, document);
        return this;
      },
      single: async () => ({ data: { id: 'photo' } }),
      maybeSingle: async () => ({ data: table === 'object' ? parent : { extra: doc } }),
      limit: async () => ({ data: rows.slice(0, 2), count: rows.length }),
    }),
  };
  return { client, bucket, rows, doc, parent, media, key, dir, writes, files };
}

test('inventory uses metadata only and reports counts without identifiers, including older unlinked drafts', async () => {
  const f = fixture();
  f.bucket.download = f.bucket.upload = () => { throw Error('unexpected'); };
  const stats = await maintainPhotos(f.client, options);
  assert.deepEqual([stats.missingTiers, stats.pendingWithGaps, stats.failed, stats.created], [2, 1, 0, 0]);
  assert.ok(!JSON.stringify(stats).includes(document));
  f.rows.length = 0;
  assert.equal((await maintainPhotos(f.client, apply)).abandonedCandidates, 1);
});

test('repair fills only missing WebPs, is idempotent and keeps canonical and pending metadata unchanged', async () => {
  for (const portal of [true, false]) {
    const f = fixture(portal);
    const result = await maintainPhotos(f.client, apply);
    assert.deepEqual([result.created, result.failed], [2, 0]);
    assert.deepEqual(f.writes.map(w => w.k), [f.dir + '/medium.webp', f.dir + '/large.webp']);
    for (const { bytes, settings } of f.writes) {
      assert.deepEqual(settings, { upsert: false, cacheControl: '0', contentType: 'image/webp', metadata: { bertelPhotoSourceSha256: hash } });
      assert.equal((await sharp(bytes).metadata()).format, 'webp');
    }
    assert.equal((await sharp(f.writes[0].bytes).metadata()).width, 800);
    assert.equal((await maintainPhotos(f.client, apply)).missingTiers, 0);
    assert.equal(f.doc.photo_variants_pending, true);
  }
});

test('unset visibility follows the gallery policy only for a published active parent', async () => {
  const f = fixture(false);
  f.media.visibility = null;
  assert.equal((await maintainPhotos(f.client, options)).missingTiers, 2);
  f.parent.commercial_visibility = 'inactive';
  assert.equal((await maintainPhotos(f.client, apply)).excluded, 1);
  assert.equal(f.writes.length, 0);
});

test('restricted, ambiguous, expired, wrong owner, test and stale portal claims block all repair writes', async () => {
  for (const change of [
    f => { f.media.visibility = 'private'; }, f => { f.media.is_published = false; },
    f => { f.media.rights_expires_at = '2020-01-01'; }, f => { f.parent.is_test = true; },
    f => { f.parent.status = 'draft'; }, f => { f.doc.approval_claim_id = document; },
    f => { f.doc.published_media_id = 'stale'; }, f => { f.doc.object_id = 'other'; },
    f => { f.rows.push({ ...f.media, visibility: 'partners' }); },
  ]) {
    const f = fixture();
    change(f);
    assert.equal((await maintainPhotos(f.client, apply)).excluded, 1);
    assert.equal(f.writes.length, 0);
  }
});

test('stale source, changed permission and ambiguous create are reported without overwrite or deletion', async () => {
  for (const scenario of ['version', 'hash', 'revoked', 'conflict']) {
    const f = fixture();
    const download = f.bucket.download;
    if (scenario === 'hash') f.doc.upload_sha256 = 'a'.repeat(64);
    if (scenario === 'version') f.bucket.download = k => {
      f.files.set(k, { ...f.files.get(k), version: 'v2' });
      return download(k);
    };
    if (scenario === 'conflict') f.bucket.upload = async () => ({ error: { status: 409 } });
    if (scenario === 'revoked') {
      const upload = f.bucket.upload;
      f.bucket.upload = (...args) => { f.media.visibility = 'partners'; return upload(...args); };
    }
    assert.equal((await maintainPhotos(f.client, apply)).failed, 1);
    assert.equal(f.writes.length, scenario === 'revoked' ? 1 : 0);
  }
});

test('bounded page traversal never operates on public buckets and apply needs the exact project origin', async () => {
  const f = fixture();
  for (const args of [{ limit: 0 }, { limit: 101 }, { page: 101 }, { confirmOrigin: appUrl }, { confirmOrigin: undefined }]) {
    await assert.rejects(maintainPhotos(f.client, { ...apply, ...args }));
  }
  const list = f.bucket.listV2;
  f.bucket.listV2 = ({ cursor }) => cursor === 'next' ? list() : { data: { objects: [], hasNext: true, nextCursor: 'next' } };
  assert.equal((await maintainPhotos(f.client, { ...options, page: 2 })).originals, 1);
  f.client.storage.getBucket = async () => ({ data: { public: true } });
  await assert.rejects(maintainPhotos(f.client, apply));
  assert.equal(f.writes.length, 0);
});
