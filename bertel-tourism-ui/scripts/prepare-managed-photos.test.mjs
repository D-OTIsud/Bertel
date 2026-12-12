import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareBucket } from './prepare-managed-photos.mjs';

const origin = 'https://storage.example.test';
const approved = { create: true, confirmOrigin: origin };
function fixture(initial) {
  let current = initial;
  return {
    creates: 0,
    async listBuckets() { return { data: current ? [current] : [] }; },
    async createBucket(id, opts) {
      this.creates++;
      current = { id, public: opts.public, file_size_limit: opts.fileSizeLimit, allowed_mime_types: opts.allowedMimeTypes };
      assert.equal(current.public, false);
      return { data: { id } };
    },
    async getBucket() { return { data: current }; },
  };
}

test('inspection never creates, and setup requires the exact project and verifies the result', async () => {
  const client = fixture();
  assert.equal((await prepareBucket(client, origin)).ready, false);
  await assert.rejects(prepareBucket(client, origin, { create: true }), /unconfirmed/);
  await assert.rejects(prepareBucket(client, origin, { create: true, confirmOrigin: origin + '.other' }), /unconfirmed/);
  assert.equal(client.creates, 0);
  assert.equal((await prepareBucket(client, origin, approved)).ready, true);
  assert.equal((await prepareBucket(client, origin, approved)).ready, true);
  assert.equal(client.creates, 1);
});

test('rejects a public or incompatible existing bucket without changing it', async () => {
  for (const patch of [{ public: true }, { allowed_mime_types: ['image/jpeg'] }, { file_size_limit: null }]) {
    const client = fixture({ id: 'managed-photos', public: false, file_size_limit: 20971520,
      allowed_mime_types: ['image/jpeg', 'image/webp'], ...patch });
    await assert.rejects(prepareBucket(client, origin, approved), /incompatible_bucket/);
    assert.equal(client.creates, 0);
  }
});
