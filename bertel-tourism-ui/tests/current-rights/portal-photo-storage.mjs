import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

export const managedBucket = 'managed-photos';
const route = '/api/media/photo/';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const loopback = /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/;

// Independently pin the expected family to the registered document and claim.
// Never derive a cleanup prefix from the URL or an enumerated Storage object.
export function approvedPhotoKeys(media, origin, documentId) {
  assert.ok(loopback.test(origin) && uuid.test(documentId) && uuid.test(media.claimId));
  assert.ok(media.linked === true && media.state === 'consumed' && media.ready === true);
  const stem = `portal-approved/${documentId}/${media.claimId}`;
  assert.ok(media.url === origin + route + stem + '.jpg', 'unexpected managed photo URL');
  return [stem + '.jpg', ...['large', 'medium', 'small'].map(size => stem + '/' + size + '.webp')].sort();
}

export async function verifyPrivateFamily(local, origin, keys, authorization, sourceHash) {
  assert.ok(loopback.test(origin));
  for (const key of keys) {
    const format = key.endsWith('.jpg') ? 'jpeg' : 'webp';
    const path = managedBucket + '/' + key;
    for (const [access, headers] of [
      ['public', {}], ['authenticated', local.anonymous], ['authenticated', { ...local.anonymous, authorization }],
    ]) {
      const direct = await local.request('/storage/v1/object/' + access + '/' + path, headers, undefined, 'GET');
      // Storage can wrap a private bucket/object 404 in an HTTP 400 response.
      // A malformed request alone is not evidence that access is restricted.
      const status = direct.status === 400
        ? Number((await direct.json().catch(() => null))?.statusCode)
        : direct.status;
      assert.ok([401, 403, 404].includes(status), 'direct Storage access must be denied');
      if (!direct.bodyUsed) await direct.body?.cancel();
    }
    const stored = await local.request('/storage/v1/object/authenticated/' + path, local.service, undefined, 'GET');
    assert.ok(stored.ok && stored.headers.get('content-type') === 'image/' + format);
    const bytes = Buffer.from(await stored.arrayBuffer());
    if (format === 'jpeg') assert.equal(createHash('sha256').update(bytes).digest('hex'), sourceHash);
    const decoded = await sharp(bytes).metadata();
    assert.ok(decoded.format === format && decoded.width === 8 && decoded.height === 6,
      'expected the original fixture dimensions without upscaling');
    const pixel = await sharp(bytes).extract({ left: 3, top: 2, width: 1, height: 1 }).raw().toBuffer();
    assert.ok(pixel.length === 3 && pixel.every((value, i) => Math.abs(value - [194, 48, 91][i]) <= 8),
      'the derived image must represent the uploaded fixture');
    const served = await fetch(origin + route + key, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
    assert.equal(served.status, 200, 'the published gallery must serve the exact key without a token');
    assert.equal(served.headers.get('content-type'), 'image/' + format);
    assert.match(served.headers.get('cache-control') ?? '', /\bprivate\b.*\bno-store\b/i);
    assert.match(served.headers.get('vary') ?? '', /\bAuthorization\b/i);
    assert.ok(bytes.equals(Buffer.from(await served.arrayBuffer())), 'the managed route must return the stored bytes');
  }
}
