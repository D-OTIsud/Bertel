// Exercise the compiled editor with synthetic upload responses. No request can reach
// Auth, Storage, an upload handler, or a mutation endpoint.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const app = createRequire(new URL('../../bertel-tourism-ui/package.json', import.meta.url));
const { chromium, expect } = app('@playwright/test');
const sharp = app('sharp');
const [origin, flag, mode] = process.argv.slice(2);
assert.match(origin, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.ok(['true', 'false'].includes(flag));
assert.ok(mode === undefined || (mode === '--local-fixture' && !process.env.CI));
const editor = '/objects/HOTRUN0000000001/edit';
const id = '53534b6c-cc75-4230-b011-30c18a774e75';
const storage = '/storage/v1/object/public/';
const legacy = storage + 'media/HOTRUN0000000001/';
const imported = storage + 'old_media/';
const archive = '1a2bc3ef.Path.063124.jpg';
const managed = '/api/media/photo/HOTRUN0000000001/photos/' + id + '/';
const pixel = sharp({ create: { width: 2, height: 2, channels: 3, background: '#126863' } });
const jpeg = await pixel.clone().jpeg().toBuffer();
const webp = await pixel.clone().webp().toBuffer();
const browser = await chromium.launch({ channel: process.env.PHOTO_TEST_CHANNEL });
try {
  const page = await browser.newPage({
    serviceWorkers: 'block', viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [{ origin, localStorage: [{
      // The demo editor mounts the picker only with a session. This fixture is
      // scoped to the loopback Supabase client, never to an actual project.
      name: 'sb-127-auth-token', value: JSON.stringify({
        access_token: 'fixture-only', refresh_token: 'fixture-only', user: { id: 'fixture' },
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      }),
    }] }] },
  });
  page.setDefaultTimeout(15000);
  const reads = [];
  let upload;
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const request = route.request();
    const { origin: host, pathname } = new URL(request.url());
    if (host !== origin) return route.abort();
    // A configured Supabase client requests vocabulary data even in demo mode.
    if (pathname === '/rest/v1/rpc/thesaurus_generation') return route.fulfill({ json: 1 });
    if (pathname === '/rest/v1/rpc/thesaurus_reference_snapshot') {
      return route.fulfill({ json: { meta: { vocabulary_release: 1 }, refCodeByDomain: {}, tables: {} } });
    }
    if (request.method() === 'POST' && pathname === '/api/media/upload' && upload) {
      const url = origin + upload;
      upload = undefined;
      return route.fulfill({ json: { url, width: 2, height: 2, mimeType: 'image/jpeg' } });
    }
    if (request.method() !== 'GET') return route.abort();
    if (pathname === '/runtime-config.js') {
      // Simulate a slow configuration response. If the compiled client snapshots
      // its build defaults before this script executes, the on/off checks must fail.
      await new Promise(resolve => setTimeout(resolve, 500));
      if (!mode) return route.continue();
      return route.fulfill({ contentType: 'application/javascript', body:
        'window.__APP_CONFIG__ = ' + JSON.stringify({
          NEXT_PUBLIC_ENABLE_DEMO_MODE: 'true', NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS: flag,
          NEXT_PUBLIC_SUPABASE_URL: origin, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture-only',
        }) + ';' });
    }
    if (pathname.startsWith(storage) || pathname.startsWith(managed)) {
      const auth = request.headers().authorization;
      reads.push([pathname, Boolean(auth)]);
      if (pathname.startsWith(managed) && auth !== 'Bearer fixture-only') return route.fulfill({ status: 401 });
      if (pathname.startsWith(legacy) && pathname.endsWith('.webp')) return route.fulfill({ status: 404 });
      return route.fulfill(pathname.endsWith('.webp')
        ? { body: webp, contentType: 'image/webp' } : { body: jpeg, contentType: 'image/jpeg' });
    }
    if (pathname === editor || pathname.startsWith('/_next/static/') || pathname.startsWith('/fonts/')) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto(origin + editor, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /Ajouter un média/ }).click();
  const config = await page.evaluate(() => window.__APP_CONFIG__);
  assert.equal(config.NEXT_PUBLIC_ENABLE_DEMO_MODE, 'true');
  assert.equal(config.NEXT_PUBLIC_SUPABASE_URL, origin);
  assert.equal(config.NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS, flag);
  const picker = page.getByLabel('Choisir un fichier', { exact: true });
  const preview = page.locator('img.ed-modal__preview');
  async function check(canonical, expected) {
    reads.length = 0;
    upload = canonical;
    await picker.setInputFiles({ name: 'fixture.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await expect.poll(() => reads, { timeout: 10000 }).toEqual(expected);
    await expect(preview).toHaveJSProperty('naturalWidth', 2);
    await expect(preview).toBeVisible();
    assert.deepEqual(reads, expected);
  }
  const old = legacy + id + '.jpg';
  await check(old, flag === 'true'
    ? [[legacy + 'photos/' + id + '/medium.webp', false], [old, false]] : [[old, false]]);
  await check(imported + archive, [[flag === 'true'
    ? imported + 'photos/' + archive + '/medium.webp' : imported + archive, false]]);
  const tier = managed + 'medium.webp';
  await check(managed + 'photo.jpg', [[tier, false], [tier, true]]);
  console.log((mode ?? 'image') + ' photo browser passed for legacy reads = ' + flag);
} finally {
  await browser.close();
}
