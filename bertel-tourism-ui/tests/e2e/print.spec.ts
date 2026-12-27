import { expect, test, type Page } from '@playwright/test';
import { openPublicList, photoSize, syntheticPhoto, syntheticPng, templates } from './public-list-fixture';

const A4_HEIGHT = 1123;
const sheets = async (page: Page) =>
  (await page.pdf({ format: 'A4' })).toString('latin1').match(/\/Type\s*\/Page\b/g)!.length;

// The print rules of the list template are loaded on every page. They must only hide the
// page when it carries a print portal, or everything else comes out blank.
test('a shared list opened from its link can be printed', async ({ page }) => {
  await openPublicList(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('heading', { name: 'La Table Exemple du Village' })).toBeVisible();

  // What follows the list in the page (notifications…) must not add an empty last sheet.
  const printed = await sheets(page);
  await page.evaluate(() => document.querySelectorAll('body > :not(main)').forEach((node) => node.remove()));
  expect(printed).toBe(await sheets(page));
});

// A list's photos are CSS backgrounds, which a browser leaves out of a print unless asked.
for (const template of templates) {
  test(`a printed list (${template}) keeps its photos with the default print settings`, async ({ page }) => {
    const photo = syntheticPhoto();
    const { width, height } = photoSize;
    await openPublicList(page, template, photo);
    // A photo the browser cannot decode would print nothing, whatever the styles.
    const decoded = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, photo);
    expect(decoded).toEqual([width, height]);
    await page.emulateMedia({ media: 'print' });
    // Chrome embeds the visible part of each photo at the source's resolution, so every crop keeps
    // the width or the height. Two different crops: the hero's and the places'.
    const pdf = (await page.pdf({ format: 'A4' })).toString('latin1');
    const crops = [...pdf.matchAll(/\/Width (\d+)\s*\/Height (\d+)/g)]
      .filter(([, w, h]) => Number(w) === width || Number(h) === height)
      .map(([, w, h]) => `${w}x${h}`);
    expect(new Set(crops).size, `photo crops in the PDF: ${crops.join(' ') || 'none'}`).toBeGreaterThanOrEqual(2);
  });
}

// Photos load as the page scrolls, but Chrome does not wait for those still off screen when it
// prints: without the rest following after display, a long list would print almost without photos.
test('a long shared list loads its photos progressively and prints every one', async ({ page }) => {
  const count = 24;
  const asked = new Set<string>();
  // Very wide pictures: every crop keeps the height, which tells each photo apart in the PDF.
  await page.route('https://photos.supabase.co/**', (route) => {
    const position = Number(route.request().url().match(/(\d+)\.png$/)![1]);
    asked.add(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: syntheticPng(900, 200 + position) });
  });
  await openPublicList(page, 'carnet', (position) => `https://photos.supabase.co/${position}.png`, null, count);
  expect(asked.size).toBeLessThan(count);
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('img.oti-photo')]
    .filter((image) => image.complete && image.naturalWidth > 0).length), { timeout: 15_000 }).toBeGreaterThanOrEqual(count);
  const pdf = (await page.pdf({ format: 'A4' })).toString('latin1');
  const heights = new Set([...pdf.matchAll(/\/Width (\d+)\s*\/Height (\d+)/g)].map(([, , h]) => Number(h)));
  expect(Array.from({ length: count }, (_, i) => 201 + i).filter((h) => !heights.has(h))).toEqual([]);
});

// A see-through gradient is dropped by some PDF readers, leaving the white title on the raw photo.
test('the printed list keeps a dark veil under its title', async ({ page }) => {
  await openPublicList(page, 'carnet', syntheticPhoto());
  await page.emulateMedia({ media: 'print' });
  const veil = await page.locator('.oti-hero__bg').evaluate((el) => {
    const style = getComputedStyle(el, '::after');
    return [style.backgroundImage, style.backgroundColor];
  });
  expect(veil).toEqual(['none', 'rgba(2, 32, 42, 0.65)']);
});

test('a print portal is printed alone', async ({ page }) => {
  await openPublicList(page);
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="oti-print-portal">Document à imprimer</div>'));
  await expect(page.getByText('Document à imprimer')).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText('Document à imprimer')).toBeVisible();
  await expect(page.getByRole('main')).toBeHidden();
});

test('the PDF export of the record editor goes on to its last section', async ({ page }) => {
  await page.goto('/objects/HOTRUN0000000001/edit');
  const sections = page.locator('.edit-main');
  await expect(sections).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.edit-top')).toBeHidden();
  await expect(page.locator('.app-sidebar')).toBeHidden();

  // The team's follow-up (CRM, internal notes) stays on screen.
  await expect(page.locator('#section-19')).toBeHidden();
  await expect(page.locator('#section-01')).toBeVisible();

  const { height } = (await sections.boundingBox())!;
  expect(height).toBeGreaterThan(3 * A4_HEIGHT);
  expect(await sheets(page)).toBeGreaterThanOrEqual(Math.floor(height / A4_HEIGHT));
});

test('an open record is printed alone and in full, even after a visit to the editor', async ({ page }) => {
  // The editor's own print rules stay loaded once it has been opened.
  await page.goto('/objects/HOTRUN0000000001/edit');
  await expect(page.locator('.edit-main')).toBeVisible();
  await page.locator('.app-sidebar a[href="/explorer"]').click();
  await page.getByRole('button', { name: 'Hotel Basalte & Lagon', exact: true }).click();
  const record = page.locator('.drawer-panel .object-detail-view');
  await expect(record).toBeVisible();
  // The list composer keeps its own document ready to print; the record on top of it comes first.
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="oti-print-portal">Liste</div>'));

  await page.emulateMedia({ media: 'print' });
  await expect(record).toBeVisible();
  await expect(page.locator('.app-shell')).toBeHidden();
  await expect(page.getByText('Liste', { exact: true })).toBeHidden();
  await expect(page.getByText('Imprimer', { exact: true })).toBeHidden();

  const { height } = (await record.boundingBox())!;
  expect(height).toBeGreaterThan(A4_HEIGHT);
  expect(await sheets(page)).toBeGreaterThan(1);
});

// A record is printed for people outside the team: the photo must be seen, the team's own
// sections must stay out of it.
test('a printed record shows the main photo and leaves out the internal sections', async ({ page }) => {
  await page.goto('/explorer');
  await page.getByRole('button', { name: 'Hotel Basalte & Lagon', exact: true }).click();
  const record = page.locator('.drawer-panel .object-detail-view');
  await expect(record).toBeVisible();
  const notes = record.getByRole('heading', { name: 'Informations équipe' });
  const veil = record.locator('.detail-hero__veil');
  await expect(notes).toBeVisible();
  await expect(veil).toBeVisible();
  // What the demo record does not show on its own: the "+N" over the last thumbnail (more than
  // four photos), the "someone is typing" line and a pop-up message.
  await page.evaluate(() => {
    document.querySelector('.detail-hero__thumb')!.insertAdjacentHTML('beforeend', '<span class="detail-hero__thumb-more">+3</span>');
    document.querySelector('.drawer-status-row')!.insertAdjacentHTML('beforeend', '<div class="inline-alert">Camille écrit une note…</div>');
    document.body.insertAdjacentHTML('beforeend', '<section data-sonner-toaster>Enregistré</section>');
  });
  const documents = record.locator('.detail-documents-card');
  await expect(documents).toBeVisible();

  await page.emulateMedia({ media: 'print' });
  await expect(record.locator('img.detail-hero__img')).toBeVisible();
  // Printed without backgrounds, the veil's gradient becomes a solid white box over the photo.
  await expect(veil).toBeHidden();
  await expect(record.locator('.detail-hero__thumb-more')).toBeHidden();
  await expect(notes).toBeHidden();
  await expect(documents).toBeHidden();
  await expect(page.getByText('Camille écrit une note…')).toBeHidden();
  await expect(page.locator('[data-sonner-toaster]').last()).toBeHidden();
});

// A live map does not print reliably: like the editor, the record prints a still of each map.
test('a printed record keeps its maps: background, route and numbered stages', async ({ page }) => {
  for (const [name, frame, numbers] of [
    ['Sentier des Trois Cascades', '.detail-itinerary-hero', ['1', '2', '3']],
    ['Hotel Basalte & Lagon', '.detail-map-card', []],
  ] as const) {
    await page.goto('/explorer');
    await page.getByRole('button', { name, exact: true }).click();
    const record = page.locator('.drawer-panel .object-detail-view');
    const still = record.locator(`${frame} .map-still`);
    await expect(still.locator('.map-still__image')).toBeAttached({ timeout: 30_000 });
    await expect(still).toBeHidden();

    await page.emulateMedia({ media: 'print' });
    await expect(still).toBeVisible();
    await expect(still).toContainText('OpenStreetMap');
    await expect(record.locator(`${frame} .maplibregl-canvas`).filter({ visible: true })).toHaveCount(0);
    if (numbers.length) await expect(still.locator('.detail-itinerary-hero__marker')).toHaveText([...numbers]);
    else await expect(still.locator('.detail-map-pin')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
  }
});

// The record goes to people outside the team: the commands of the screen stay on the screen.
test('a printed record carries no on-screen command', async ({ page }) => {
  for (const [name, commands] of [
    ['Hotel Basalte & Lagon', ['.detail-section__link', '.detail-map-card__actions', '.detail-contact-row__copy']],
    ['Sentier des Trois Cascades', ['.detail-section__link', '.detail-itinerary-hero__download']],
  ] as const) {
    await page.goto('/explorer');
    await page.getByRole('button', { name, exact: true }).click();
    const record = page.locator('.drawer-panel .object-detail-view');
    for (const command of commands) await expect(record.locator(command).first()).toBeVisible();

    await page.emulateMedia({ media: 'print' });
    for (const command of commands) await expect(record.locator(command).filter({ visible: true })).toHaveCount(0);
    // The coordinates themselves stay.
    if (name === 'Hotel Basalte & Lagon') await expect(record.getByText('resa@basalte-lagon.re')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
  }
});
