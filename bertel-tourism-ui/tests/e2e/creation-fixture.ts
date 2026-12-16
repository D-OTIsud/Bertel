import { expect, test, type Page } from '@playwright/test';

// Keep the synthetic, intercepted API within the application's existing CSP.
const referenceOrigin = 'https://creation-reference.supabase.co';
const communes = [
  { insee_code: '97403', name: 'Entre-Deux', is_active: true, thesaurus_lifecycle: 'active', thesaurus_assignable: true, thesaurus_valid_today: true },
  { insee_code: '97422', name: 'Le Tampon', is_active: true, thesaurus_lifecycle: 'active', thesaurus_assignable: true, thesaurus_valid_today: true },
];
const postcodes = [
  { postcode: '97414', insee_code: '97403' },
  { postcode: '97418', insee_code: '97422' },
  { postcode: '97430', insee_code: '97422' },
  { postcode: '99998', insee_code: '97403' },
  { postcode: '99998', insee_code: '97422' },
];

export async function openCreation(page: Page) {
  const image = process.env.BERTEL_IMAGE_TEST === '1';
  const base = new URL(test.info().project.use.baseURL!);
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password) {
    throw new Error('Creation fixtures require a loopback demo');
  }
  if (!image) {
    await page.addInitScript(({ origin }) => {
      window.__APP_CONFIG__ = {
        NEXT_PUBLIC_ENABLE_DEMO_MODE: 'true',
        NEXT_PUBLIC_SUPABASE_URL: origin,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-public-key',
      };
    }, { origin: referenceOrigin });
  }
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base.origin && ['GET', 'HEAD'].includes(route.request().method())) {
      return route.continue();
    }
    if (url.origin !== referenceOrigin || !url.pathname.startsWith('/rest/v1/')) return route.abort();
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (url.pathname.endsWith('/rpc/thesaurus_generation')) {
      await route.fulfill({ headers, json: 1 });
    } else if (url.pathname.endsWith('/rpc/thesaurus_reference_snapshot')) {
      await route.fulfill({ headers, json: { meta: { vocabulary_release: 1 }, refCodeByDomain: {}, tables: { ref_commune: communes } } });
    } else if (url.pathname.endsWith('/ref_commune_postcode')) {
      await route.fulfill({ headers, json: postcodes });
    } else {
      // Demo creation must never send a mutation to a real service.
      await route.abort();
    }
  });
  let hydrationError = false;
  page.on('pageerror', error => { if (/hydrat/i.test(error.message)) hydrationError = true; });
  await page.goto('/explorer');
  const launcher = page.getByRole('button', { name: 'Créer une fiche', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Créer une fiche' });
  try {
    await launcher.click();
    await expect(dialog).toBeVisible();
  } catch (error) {
    await test.info().attach('first-click', { contentType: 'application/json',
      body: JSON.stringify({ hydrationError, enabled: await launcher.isEnabled({ timeout: 500 }).catch(() => false) }) });
    throw error;
  }
  if (image) {
    // The image must populate the global itself via the actual entrypoint template.
    const loaded = await page.evaluate(({ origin, fixture }) => {
      const config = window.__APP_CONFIG__;
      return config?.NEXT_PUBLIC_ENABLE_DEMO_MODE === 'true' &&
        config.NEXT_PUBLIC_SUPABASE_URL === origin && config.NEXT_PUBLIC_SUPABASE_ANON_KEY === fixture;
    }, { origin: referenceOrigin, fixture: process.env.BERTEL_IMAGE_FIXTURE });
    expect(loaded).toBe(true);
  }
  await expect(dialog.getByLabel(/code postal/i)).toBeEnabled();
  await expect(dialog.getByLabel(/^commune/i)).toHaveAttribute('aria-busy', 'false');
  await expect(dialog.getByText('Impossible de charger les communes.', { exact: false })).toBeHidden();
  return dialog;
}
