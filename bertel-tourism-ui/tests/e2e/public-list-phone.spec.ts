import { expect, test, type Page } from '@playwright/test';
import { renderListEmailHtml } from '../../src/emails/ListEmail';
import { items, mapPlaces, openPublicList, templates, type Template } from './public-list-fixture';

// A shared list is opened from a message, mostly on a phone. jsdom ignores media
// queries, so its layout can only be checked in a real browser.
const layout: Record<Template, { card: string; photo: string; text: string }> = {
  carnet: { card: '.oti-poi--carnet', photo: '.oti-poi__media', text: '.oti-poi__body' },
  grille: { card: '.oti-card', photo: '.oti-card__media', text: '.oti-card__body' },
  itineraire: { card: '.oti-stop__card', photo: '.oti-stop__media', text: '.oti-stop__body' },
};

/** For each place: is the photo above the text, and how wide is the text? */
function measure(page: Page, { card, photo, text }: { card: string; photo: string; text: string }) {
  return page.locator(card).evaluateAll((cards, [photoSelector, textSelector]) => cards.map((node) => {
    const image = node.querySelector(photoSelector)!.getBoundingClientRect();
    const body = node.querySelector(textSelector)!.getBoundingClientRect();
    return { photoAbove: image.bottom <= body.top, textWidth: Math.round(body.width) };
  }), [photo, text]);
}

const fitsTheScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const width of [320, 390]) {
  for (const template of templates) {
    test(`a shared list (${template}) reads in one column at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openPublicList(page, template, null, null, items.length, { name: 'Office Fictif' });
      const places = await measure(page, layout[template]);
      expect(places).toHaveLength(items.length);
      for (const { photoAbove, textWidth } of places) {
        expect(photoAbove).toBe(true);
        expect(textWidth).toBeGreaterThanOrEqual(width * 0.6);
      }
      // Buttons: nothing cut, easy to touch.
      for (const name of ['Voir sur la carte', '0262 00 00 00']) {
        const button = page.getByRole('link', { name }).first();
        expect(await button.locator('.oti-cbtn__t').evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(await fitsTheScreen(page)).toBe(true);
      // The office's name in the header stays on one line.
      expect((await page.locator('.oti-logochip').boundingBox())!.height).toBeLessThan(40);
    });
  }

  test(`the e-mail of a list fits a phone at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.setContent(renderListEmailHtml({
      name: 'Week-end en famille', intro: 'Voici quelques idées pour votre séjour.', advisorName: 'Camille Exemple', advisorEmail: null,
      advisorAvatarUrl: null, publicUrl: 'https://liste.example/l/synthetic', accentInk: '#006883', lang: 'fr', coverUrl: null, totalCount: 5,
      items: items.map(({ card, contacts, note_fr }) => ({
        name: card.name, typeLabel: 'Hébergement', city: card.location.city, note: note_fr, ...contacts,
        image: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="800" height="600"/%3E',
      })),
    }));
    const places = await measure(page, { card: 'tr:has(> .place-photo)', photo: '.place-photo', text: '.place-text' });
    expect(places).toHaveLength(items.length);
    for (const { photoAbove, textWidth } of places) {
      expect(photoAbove).toBe(true);
      expect(textWidth).toBeGreaterThanOrEqual(width * 0.8);
    }
    expect((await page.getByRole('link', { name: '0262 00 00 00' }).first().boundingBox())!.height).toBeGreaterThanOrEqual(30);
    expect(await fitsTheScreen(page)).toBe(true);
  });
}

test('a shared list keeps its two columns on a wide screen and on paper', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 844 });
  await openPublicList(page);
  const sideBySide = items.map(() => false);
  expect((await measure(page, layout.carnet)).map(({ photoAbove }) => photoAbove)).toEqual(sideBySide);
  // Printing from a phone must not switch to the phone layout.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ media: 'print' });
  expect((await measure(page, layout.carnet)).map(({ photoAbove }) => photoAbove)).toEqual(sideBySide);
});

test('the printed map of a list keeps the framing it had on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPublicList(page, 'carnet', null, mapPlaces);
  await expect(page.locator('.oti-map__printshot img')).toBeAttached({ timeout: 30_000 });
  // Print from the phone, then lay the page out on A4 (10 mm margins).
  await page.emulateMedia({ media: 'print' });
  await page.setViewportSize({ width: 718, height: 1047 });

  const pins = await page.locator('.oti-map').evaluate(async (frame) => {
    const image = frame.querySelector<HTMLImageElement>('.oti-map__printshot img')!;
    await image.decode();
    // Where object-fit: cover puts the captured picture, to read what lies under each number.
    const box = image.getBoundingClientRect();
    const scale = Math.max(box.width / image.naturalWidth, box.height / image.naturalHeight);
    const left = box.left + (box.width - image.naturalWidth * scale) / 2;
    const top = box.top + (box.height - image.naturalHeight * scale) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return [...frame.querySelectorAll('.oti-map__printshot .oti-map__pin')].map((pin) => {
      const { left: pinLeft, top: pinTop, width, height } = pin.getBoundingClientRect();
      const x = Math.round((pinLeft + width / 2 - left) / scale);
      const y = Math.round((pinTop + height / 2 - top) / scale);
      const [red, green, blue] = context.getImageData(x, y, 1, 1).data;
      return { number: pin.textContent, onItsDot: red > 180 && green < 120 && blue > 180 };
    });
  });
  expect(pins).toEqual(['1', '2', '3'].map((number) => ({ number, onItsDot: true })));
});
