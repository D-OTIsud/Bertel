import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { approvedPhotoKeys, verifyPrivateFamily } from './portal-photo-storage.mjs';

const origin = 'http://127.0.0.1:3191';
const documentId = '12345678-0000-4000-8000-000000000001';
const claimId = '12345678-0000-4000-8000-000000000002';
const stem = 'portal-approved/' + documentId + '/' + claimId;
const media = { linked: true, ready: true, state: 'consumed', claimId, url: origin + '/api/media/photo/' + stem + '.jpg' };
const keys = [stem + '.jpg', stem + '/large.webp', stem + '/medium.webp', stem + '/small.webp'];

test('only the exact linked, complete loopback family qualifies for cleanup', () => {
  assert.deepEqual(approvedPhotoKeys(media, origin, documentId), keys);
  for (const change of [{ ready: false }, { linked: false }, { state: 'open' }, { claimId: documentId },
    { url: media.url + '?test' }, { url: media.url.replace('3191', '54321') }]) {
    assert.throws(() => approvedPhotoKeys({ ...media, ...change }, origin, documentId));
  }
  assert.throws(() => approvedPhotoKeys(media, origin, claimId));
  assert.throws(() => approvedPhotoKeys(media, 'https://example.invalid', documentId));
});

test('published bytes must match each private object and direct Storage must remain inaccessible', async t => {
  const jpeg = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#c2305b' } }).jpeg().toBuffer();
  const webp = await sharp(jpeg).webp().toBuffer();
  const hash = createHash('sha256').update(jpeg).digest('hex');
  const served = [];
  let directStatus = 403, wrappedStatus = '404', corrupt = false;
  const asset = (path, bad = false) => new Response(bad ? jpeg : path.endsWith('.jpg') ? jpeg : webp, { headers: {
    'content-type': path.endsWith('.jpg') ? 'image/jpeg' : 'image/webp',
    'cache-control': 'private, no-store', vary: 'Authorization',
  } });
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(options.redirect, 'error');
    served.push(url);
    return asset(url, corrupt);
  });
  const local = {
    anonymous: { authorization: 'Bearer anonymous' }, service: { authorization: 'Bearer service' },
    request(path, headers) {
      assert.match(path, /^\/storage\/v1\/object\/(authenticated|public)\/managed-photos\//);
      if (headers === local.service) return asset(path);
      if (directStatus === 400) return Response.json({ statusCode: wrappedStatus }, { status: 400 });
      return new Response(null, { status: headers.authorization === 'Bearer office' ? directStatus : 403 });
    },
  };
  const verify = () => verifyPrivateFamily(local, origin, keys, 'Bearer office', hash);
  await verify();
  assert.deepEqual(served, keys.map(key => origin + '/api/media/photo/' + key));
  directStatus = 400;
  await verify();
  wrappedStatus = '400';
  for (directStatus of [200, 400, 500]) await assert.rejects(verify(), /direct Storage/);
  directStatus = 403;
  corrupt = true;
  await assert.rejects(verify(), /stored bytes/);
});
