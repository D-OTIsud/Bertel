import { expect, test, type Locator, type Page } from '@playwright/test';
import { openAllSections, openSection } from './helpers/editor';

// The editor's PDF is its own screen printed: what a reader outside the team must not get, and
// the commands that mean nothing on paper, stay on screen only. Every value here is invented and
// stays in the browser's draft of the demo record.

const commands =
  /^(Ajouter|\+|Modifier|Supprimer|Déplacer|Détacher|Retirer|Valider|Choisir|Publier|Archiver|Définir|Géocoder|Ouvrir|Lier|Aide|Détails|Visibilité|Titre|Gras|Zoom)/;

async function openEditor(page: Page, objectId = 'HOTRUN0000000001') {
  await page.goto(`/objects/${objectId}/edit`);
  await expect(page.locator('#section-22')).toBeVisible();
}

/** What a print does: the browser announces it, then applies the print styles. */
async function toPaper(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
}

async function backToScreen(page: Page) {
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
}

async function addChannel(page: Page, add: string, field: string, value: string, internal: boolean) {
  await page.getByRole('button', { name: add }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: field }).fill(value);
  if (internal) await dialog.getByRole('button', { name: 'Visible publiquement' }).click();
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test('the editor PDF leaves out reserved values and pending changes, and keeps the public ones', async ({ page }) => {
  await openEditor(page);
  await openAllSections(page);
  const contact = ['+ Ajouter un canal de contact', 'Valeur du contact'] as const;
  const web = ['+ Ajouter un réseau ou canal', 'Adresse du réseau ou canal'] as const;
  await addChannel(page, ...contact, '+262 692 00 00 99', true);
  await addChannel(page, ...contact, '+262 262 00 00 11', false);
  await addChannel(page, ...web, 'https://exemple.invalid/reserve-equipe', true);
  await addChannel(page, ...web, 'https://exemple.invalid/page-publique', false);

  await page.getByRole('button', { name: '+ Ajouter un document' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Référence du document' }).fill('REF-RESERVEE-0001');
  await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const spa = page.locator('#section-05 .media-tile', { hasText: 'Spa' });
  await spa.getByRole('button', { name: 'Modifier le média Spa' }).click();
  await dialog.getByRole('group', { name: 'Visibilité' }).getByRole('button', { name: 'Interne' }).click();
  await dialog.getByRole('button', { name: /^(Appliquer|Ajouter)$/ }).click();
  await expect(dialog).toHaveCount(0);

  const reserved = [
    page.getByText('+262 692 00 00 99'),
    page.getByText('https://exemple.invalid/reserve-equipe'),
    page.getByText('REF-RESERVEE-0001'),
    // Instructions for the form, not data.
    page.getByText(/On enregistre le type/),
    spa,
    page.getByText('lieu_dit · Bras-Long -> Bras Long'),
    page.locator('.pending-value--proposed'),
    page.locator('.prov--pending-review'),
  ];
  const kept = [
    page.getByText('+262 262 10 10 10'),
    page.getByText('+262 262 00 00 11'),
    page.getByText('resa@basalte-lagon.re'),
    page.getByText('https://exemple.invalid/page-publique'),
    page.locator('#section-05 .media-tile', { hasText: 'Facade' }),
    page.locator('.pending-value--current'),
    page.locator('#section-18').getByRole('heading', { name: 'Juridique' }),
    page.getByText('Chambre standard'),
  ];
  for (const locator of [...reserved, ...kept]) await expect(locator).toBeVisible();

  await toPaper(page);
  for (const locator of reserved) await expect(locator).toBeHidden();
  for (const locator of kept) await expect(locator).toBeVisible();

  // Nothing changed on screen.
  await backToScreen(page);
  for (const locator of [...reserved, ...kept]) await expect(locator).toBeVisible();
});

test('the editor PDF carries no editing command', async ({ page }) => {
  await openEditor(page);
  const sheet = page.locator('.edit-main');
  // The nature of the record is read from its own chooser button.
  const buttons = sheet.getByRole('button', { name: commands }).and(page.locator(':not(.identity-taxo-trigger)'));
  const controls = sheet.locator(
    '.rep-add, .del, .rep-edit, .rep-row__handle, button.btn, button.icbtn, .md-editor__toolbar, .media-tile__act, .sync-row__btn, .maplibregl-ctrl-group, .lifecycle-actions, .lang-tabs button:not(.is-on), .char-count, .sust-cat__chev',
  ).filter({ visible: true });
  await expect(page.locator('.maplibregl-ctrl-group')).toBeVisible();
  expect(await buttons.count()).toBeGreaterThan(20);

  await toPaper(page);
  await expect(controls).toHaveCount(0);
  await expect(buttons).toHaveCount(0);
  await expect(sheet.locator('.identity-taxo-trigger')).toBeVisible();
  // Nor the instructions that only make sense next to those commands.
  await expect(sheet.getByText(/glisser pour réordonner|bouton ci-/).filter({ visible: true })).toHaveCount(0);

  await backToScreen(page);
  expect(await controls.count()).toBeGreaterThan(20);
});

test('the editor PDF leaves a pending media removal and the tile ranks on screen', async ({ page }) => {
  await openEditor(page);
  const media = page.locator('#section-05');
  const facade = media.locator('.media-tile', { hasText: 'Facade' });
  await facade.getByRole('button', { name: /^Plus d’options pour/ }).click();
  await facade.getByRole('button', { name: /^Retirer le média/ }).click();
  // The banner names the photo, even a reserved one.
  const banner = media.locator('.media-removal');
  const aids = media.locator('.media-tile__position, .media-tile__handle').filter({ visible: true });
  await expect(banner).toBeVisible();
  expect(await aids.count()).toBeGreaterThan(0);

  await toPaper(page);
  await expect(banner).toBeHidden();
  await expect(aids).toHaveCount(0);
});

test('the editor PDF keeps the content of folded sections and panels', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Rapide', exact: true }).click();
  const folded = [
    page.locator('#section-05 .media-tile').first(),
    page.locator('#section-22').getByText('api-974-HOT-1001'),
  ];
  for (const locator of folded) await expect(locator).toHaveCount(0);

  await toPaper(page);
  for (const locator of folded) await expect(locator).toBeVisible();
  // Panels that are closed on screen: the hours of a period, the accessibility equipment.
  await expect(page.locator('#section-14 .opC__row-detail').first()).toBeVisible();
  await expect(page.locator('#section-09 .sust-cat__body').first()).toBeVisible();

  await backToScreen(page);
  for (const locator of folded) await expect(locator).toHaveCount(0);
});

test('a restaurant PDF leaves out the internal validity dates of its capacities', async ({ page }) => {
  // Wide enough for the column headings; narrower, each row is a card with its own labels.
  await page.setViewportSize({ width: 1707, height: 900 });
  await openEditor(page, 'RESRUN0000000002');
  await openAllSections(page);
  await page.getByRole('button', { name: /Détails de capacité/ }).click();
  // The demo restaurant has no capacity metric to add; SectionCapacity.test.tsx covers the date
  // fields. A card row written like theirs checks the labels the style sheet draws.
  const rows = page.locator('.cap-rows');
  await rows.evaluate((table) => {
    const row = document.createElement('div');
    row.className = 'rep-row';
    for (const label of ['Depuis', "Jusqu'au"]) {
      const cell = document.createElement('div');
      cell.className = 'rep-field';
      cell.dataset.cellLabel = label;
      cell.textContent = '—';
      row.appendChild(cell);
    }
    table.appendChild(row);
  });
  const internal = [
    rows.getByText('Depuis', { exact: true }),
    rows.getByText("Jusqu'au", { exact: true }),
    rows.locator('[data-cell-label="Depuis"]'),
    rows.locator('[data-cell-label="Jusqu\'au"]'),
    page.getByText(/dates de validité sont internes/),
  ];
  for (const locator of internal) await expect(locator).toBeVisible();

  await toPaper(page);
  for (const locator of internal) await expect(locator).toBeHidden();
  await expect(rows.getByText('Métrique', { exact: true })).toBeVisible();
});

/** Where the middle of each point sits on its map, in percent of the map's own box. */
async function places(points: Locator, map: Locator, anchor: 'center' | 'bottom') {
  const frame = (await map.boundingBox())!;
  const boxes = await Promise.all((await points.all()).map((point) => point.boundingBox()));
  return boxes.map((box) => [
    ((box!.x + box!.width / 2 - frame.x) / frame.width) * 100,
    ((box!.y + box!.height / (anchor === 'center' ? 2 : 1) - frame.y) / frame.height) * 100,
  ]);
}

test('an itinerary PDF prints its maps with their background, route, points and credits', async ({ page }) => {
  await openEditor(page, 'ITIRUN000000003');
  const route = page.locator('#section-06 .map-still');
  const start = page.locator('#section-02 .map-still');
  // A still is taken once the map is idle; on screen it stays out of sight.
  for (const still of [route, start]) {
    await expect(still.locator('.map-still__image')).toBeAttached({ timeout: 30_000 });
    await expect(still).toBeHidden();
  }
  const onScreen = await places(page.locator('#section-06 .maplibregl-marker'), page.locator('#section-06 .maplibregl-canvas'), 'center');
  const startOnScreen = await places(page.locator('#section-02 .maplibregl-marker'), page.locator('#section-02 .maplibregl-canvas'), 'bottom');

  await toPaper(page);
  for (const still of [route, start]) {
    await expect(still).toBeVisible();
    await expect(still).toContainText('OpenStreetMap');
  }
  await expect(page.locator('.maplibregl-canvas').filter({ visible: true })).toHaveCount(0);
  await expect(route.locator('.iti-trace-point')).toHaveText(['1', '2', '3']);
  // Dark numbers on a white disc, kept when the browser prints without background graphics:
  // otherwise it greys the white numbers of the screen disc.
  for (const disc of await route.locator('.iti-trace-point').all()) {
    await expect(disc).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(disc).toHaveCSS('border-top-style', 'solid');
    await expect(disc).toHaveCSS('print-color-adjust', 'exact');
    const [red, green, blue] = await disc.evaluate((node) => {
      const context = document.createElement('canvas').getContext('2d')!;
      // White first: an ink the canvas cannot read stays white and fails.
      context.fillStyle = '#fff';
      context.fillStyle = getComputedStyle(node).color;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), (value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
    });
    expect(1.05 / (0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05)).toBeGreaterThan(7);
  }

  // The points keep their places on the sheet, whatever its width.
  const onPaper = await places(route.locator('.iti-trace-point'), route.locator('.map-still__image'), 'center');
  const startOnPaper = await places(start.locator('.editor-map-pin'), start.locator('.map-still__image'), 'bottom');
  [...onScreen, ...startOnScreen].forEach(([x, y], index) => {
    const [paperX, paperY] = [...onPaper, ...startOnPaper][index];
    expect(Math.abs(paperX - x)).toBeLessThan(1);
    expect(Math.abs(paperY - y)).toBeLessThan(1);
  });

  // Not an empty sheet: a map has many colours, among them the one of the route.
  const sample = await route.locator('.map-still__image').evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const colours = new Set<number>();
    let line = 0;
    for (let i = 0; i < data.length; i += 4) {
      colours.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
      // TYPE_COLORS.ITI (#4f6f28), give or take the JPEG.
      if (Math.abs(data[i] - 0x4f) < 24 && Math.abs(data[i + 1] - 0x6f) < 24 && Math.abs(data[i + 2] - 0x28) < 24) line += 1;
    }
    return { colours: colours.size, line };
  });
  expect(sample.colours).toBeGreaterThan(20);
  expect(sample.line).toBeGreaterThan(200);

  await backToScreen(page);
  // Printed from a folded section (the usual state): the screen folds it again.
  await expect(page.locator('#section-06 [data-section-toggle]')).toHaveAttribute('aria-expanded', 'false');
  await openSection(page, '06');
  await expect(route).toBeHidden();
  await expect(page.locator('#section-06 .maplibregl-canvas')).toBeVisible();
});

test('an itinerary PDF carries no empty-field prompt', async ({ page }) => {
  await openEditor(page, 'ITIRUN000000003');
  await openAllSections(page);
  const prompt = page.getByText('Ajouter des pratiques');
  await expect(prompt).toBeVisible();
  await toPaper(page);
  await expect(prompt).toBeHidden();
});
