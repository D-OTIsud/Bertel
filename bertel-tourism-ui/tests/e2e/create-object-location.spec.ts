import { expect, test, type Locator } from '@playwright/test';
import { openCreation } from './creation-fixture';

for (const viewport of [
  { width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 720 },
  { width: 640, height: 540 }, // CSS viewport of a 1280 × 1080 display at 200%.
  { width: 1280, height: 900, forcedColors: true },
]) {
  test(`08.3 type focus ${viewport.width}px${viewport.forcedColors ? ' forced colors' : ''}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: viewport.forcedColors ? 'active' : 'none' });
    const dialog = await openCreation(page);
    const radios = dialog.getByRole('radio');
    if (viewport.width < 640) {
      // Étape 1 : le type seul, la catégorie a le focus à l'ouverture.
      const category = dialog.getByRole('combobox', { name: 'Catégorie', exact: true });
      const type = dialog.getByRole('combobox', { name: 'Type de fiche', exact: true });
      const create = dialog.getByRole('button', { name: 'Continuer', exact: true });
      const optionValues = (select: Locator) => select.locator('option').evaluateAll(
        (options) => options.map((option) => (option as HTMLOptionElement).value).filter(Boolean));
      const expectVisibleFocus = async (select: Locator) => {
        await expect(select).toBeFocused();
        await expect(select).toHaveCSS('box-shadow', /0px 0px 0px 2px/);
        await expect.poll(() => select.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          const container = element.closest('.overflow-y-auto')!;
          const scroller = container.getBoundingClientRect();
          const fade = container.nextElementSibling!;
          const bottom = getComputedStyle(fade).opacity === '0' ? scroller.bottom : fade.getBoundingClientRect().top;
          return rect.width > 30 && rect.height > 20 && rect.top - 2 >= scroller.top
            && rect.bottom + 2 <= bottom && rect.left - 2 >= 0 && rect.right + 2 <= window.innerWidth;
        })).toBe(true);
        await expect(create).toBeInViewport({ ratio: 1 });
      };

      await expect(radios).toHaveCount(0);
      await expectVisibleFocus(category);
      await expect(type).toBeDisabled();
      const categories = await optionValues(category);
      expect(categories).toHaveLength(7);
      expect(categories).toContain('HEB');
      let plainTypes = 0;
      for (const [categoryIndex, categoryValue] of categories.entries()) {
        await page.keyboard.press('ArrowDown');
        await expect(category).toHaveValue(categoryValue);
        await expectVisibleFocus(category);
        await expect(type).toBeEnabled();
        const types = await optionValues(type);
        expect(types.length).toBeGreaterThan(0);
        if (categoryValue !== 'HEB') plainTypes += types.length;
        await page.keyboard.press('Tab');
        await expectVisibleFocus(type);
        for (const typeValue of types) {
          await page.keyboard.press('ArrowDown');
          await expect(type).toHaveValue(typeValue);
          await expectVisibleFocus(type);
        }
        if (categoryIndex === 0) await page.screenshot({ path: testInfo.outputPath('focused.png') });
        await page.keyboard.press('Shift+Tab');
        await expectVisibleFocus(category);
      }
      expect(plainTypes).toBe(13);
      return;
    }
    await dialog.getByLabel(/code postal/i).fill('97414');
    const commune = dialog.getByLabel(/^commune/i);
    await expect(commune).toHaveValue('97403');
    await commune.focus();
    await page.keyboard.press('Tab');
    await expect(radios).toHaveCount(13);
    const first = radios.first();
    await expect(first).toBeFocused();
    await expect(first).not.toBeChecked();
    for (let index = 0; index < 13; index++) {
      const radio = radios.nth(index);
      if (index > 0) await page.keyboard.press('ArrowRight');
      await expect(radio).toBeFocused();
      const label = radio.locator('..');
      await expect(label).toHaveCSS('outline-style', 'solid');
      await expect(label).toHaveCSS('outline-width', '2px');
      await expect(label).toHaveCSS('outline-offset', '2px');
      await expect.poll(() => label.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const container = element.closest('.overflow-y-auto')!;
        const scroller = container.getBoundingClientRect();
        const fade = container.nextElementSibling!;
        const bottom = getComputedStyle(fade).opacity === '0' ? scroller.bottom : fade.getBoundingClientRect().top;
        return rect.width > 30 && rect.height > 20 && rect.top - 4 >= scroller.top
          && rect.bottom + 4 <= bottom && rect.left - 4 >= 0 && rect.right + 4 <= window.innerWidth;
      })).toBe(true);
      if (index === 0) {
        await page.screenshot({ path: testInfo.outputPath('focused.png') });
        await page.keyboard.press('Space');
        await expect(radio).toBeChecked();
        await page.keyboard.press('Tab');
        await expect(dialog.getByRole('button', { name: /Voir des exemples/ }).first()).toBeFocused();
        await expect(label).toHaveCSS('outline-style', 'none');
        await page.keyboard.press('Shift+Tab');
        await expect(radio).toBeFocused();
      }
      await expect(radio).toBeChecked();
    }
  });
}

/** Canaux 0–255. Chrome écrit un color-mix() en color(srgb r g b), de 0 à 1. */
function channels(css: string): number[] {
  const scale = css.startsWith('color(srgb') ? 255 : 1;
  return css.match(/[\d.]+/g)!.slice(0, 3).map((part) => Math.round(Number(part) * scale));
}

function luminance(css: string): number {
  const [r, g, b] = channels(css).map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const computedColors = (element: Element) => {
  const style = getComputedStyle(element);
  return { color: style.color, background: style.backgroundColor };
};

async function submitContrast(button: Locator) {
  const { color, background } = await button.evaluate(computedColors);
  const [a, b] = [luminance(color), luminance(background)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function expectBackground(button: Locator, expected: number[], message: string) {
  await expect.poll(async () => channels((await button.evaluate(computedColors)).background), message).toEqual(expected);
}

test('08.4 create label remains legible across all seven archetypes', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const dialog = await openCreation(page);
  const submit = dialog.getByRole('button', { name: 'Créer la fiche', exact: true });
  await expect(submit).toBeEnabled();
  const dimensions = () => submit.evaluate((element) => {
    if (!(element instanceof HTMLButtonElement)) throw new Error('Expected the creation submit button');
    return [element.offsetWidth, element.offsetHeight];
  });
  const size = await dimensions();
  expect(await submitContrast(submit)).toBeGreaterThanOrEqual(4.5);
  // Audit 13 : « Créer » garde la couleur de l'organisation, la même pour les sept types.
  const organisation = channels(await submit.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--teal)';
    element.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }));
  expect(organisation).toEqual([15, 104, 133]); // Démo OTi du Sud, bleu pétrole #0F6885.
  for (const name of ['Restaurant', 'Fête / manifestation', 'Activité', 'Itinéraire', 'Patrimoine', 'Commerce', 'Hôtel']) {
    if (name === 'Hôtel') {
      await dialog.getByRole('button', { name: 'Hôtellerie', exact: true }).click();
      await dialog.getByRole('button', { name: 'Hôtel', exact: true }).click();
    } else {
      const radio = dialog.getByRole('radio', { name, exact: true });
      await radio.locator('..').click();
      await expect(radio).toBeChecked();
    }
    expect(await dimensions()).toEqual(size);
    expect(await submitContrast(submit), name).toBeGreaterThanOrEqual(4.5);
    await expectBackground(submit, organisation, name);
    if (name === 'Restaurant' || name === 'Fête / manifestation') {
      await page.screenshot({ path: testInfo.outputPath(name === 'Restaurant' ? 'restaurant.png' : 'event.png') });
    }
    await submit.hover();
    await expectBackground(submit, organisation, `${name} hover`);
    expect(await submitContrast(submit), `${name} hover`).toBeGreaterThanOrEqual(4.5);
    await page.mouse.down();
    expect(await submitContrast(submit), `${name} pressed`).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);
    await page.mouse.up();
  }
});

// Audit 3.3 : même police de titre et même voile que les autres fenêtres de l'application.
test('08.5 the creation dialog shares the application dialog look', async ({ page }) => {
  const dialog = await openCreation(page);
  const look = await dialog.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.fontFamily = 'var(--font-display)';
    document.body.append(probe);
    const display = getComputedStyle(probe).fontFamily;
    probe.remove();
    const overlay = element.previousElementSibling!;
    return {
      title: getComputedStyle(element.querySelector('h2')!).fontFamily,
      display,
      overlay: getComputedStyle(overlay).backgroundColor,
    };
  });
  expect(look.title).toContain(look.display); // Tailwind ajoute les replis système.
  expect(look.overlay).toBe('rgba(24, 49, 59, 0.38)');
});

test('creation requires an address and derives the commune from a postal code', async ({ page }, testInfo) => {
  let requestedEditor = '';
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/objects\/DEMO-RES-\d+\/edit/.test(path)) requestedEditor = path;
  });
  const dialog = await openCreation(page);
  const postcode = dialog.getByLabel(/code postal/i);
  const commune = dialog.getByLabel(/^commune/i);
  await expect(postcode).toHaveAttribute('required', '');
  await expect(commune).toHaveAttribute('required', '');
  await expect(postcode).toHaveAttribute('inputmode', 'numeric');
  await expect(postcode).toHaveAttribute('aria-invalid', 'false');
  await dialog.getByLabel(/nom de la fiche/i).fill('Restaurant de la création');
  const restaurant = dialog.getByRole('radio', { name: /^Restaurant$/i });
  await restaurant.focus();
  await page.keyboard.press('Space');
  await expect(restaurant).toBeChecked();
  await dialog.getByRole('button', { name: /^Créer/i }).click();
  await expect(postcode).toBeFocused();
  await expect(page).toHaveURL(/\/explorer/);

  await postcode.fill('97418');
  await expect(commune.locator('option:checked')).toHaveText('Le Tampon');
  await postcode.fill('97414');
  await expect(commune.locator('option:checked')).toHaveText('Entre-Deux');
  await page.screenshot({ path: testInfo.outputPath('create-object-location-desktop.png') });
  await dialog.getByRole('button', { name: /^Créer/i }).click();
  await expect(dialog).toBeHidden();
  // Demo IDs have no persisted workspace. Verify the successful creation's
  // editor navigation without depending on that unrelated demo read fallback.
  await expect.poll(() => requestedEditor).toMatch(/\/objects\/DEMO-RES-\d+\/edit/);
});

// Audit 3.3 : deux étapes sur téléphone, commandes entières et saisies conservées.
for (const width of [320, 390]) {
  test(`08.6 two steps keep errors, actions and input at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
    const dialog = await openCreation(page);
    const fitsViewport = async (name: string) => {
      const box = (await dialog.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.x, name).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, name).toBeLessThanOrEqual(width);
      expect(box.height, name).toBeGreaterThanOrEqual(44);
    };
    const category = dialog.getByRole('combobox', { name: 'Catégorie', exact: true });
    const type = dialog.getByRole('combobox', { name: 'Type de fiche', exact: true });
    const name = dialog.getByLabel(/nom de la fiche/i);
    await expect(dialog.getByText('Étape 1 sur 2', { exact: false })).toBeVisible();
    await expect(name).toBeHidden();
    await dialog.getByRole('button', { name: 'Continuer', exact: true }).click();
    await expect(category).toBeFocused();
    await expect(dialog.getByRole('alert')).toBeInViewport();
    await fitsViewport('Annuler');
    await fitsViewport('Continuer');
    await category.selectOption('RES');
    await type.selectOption('RES');
    await page.screenshot({ path: testInfo.outputPath('step-1.png') });
    await type.focus();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');

    await expect(dialog.getByText('Étape 2 sur 2', { exact: false })).toBeVisible();
    await expect(name).toBeFocused();
    await expect(type).toBeHidden();
    await dialog.getByRole('button', { name: 'Créer la fiche', exact: true }).click();
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await name.fill('Restaurant en deux étapes');
    await dialog.getByLabel(/code postal/i).fill('97414');
    await fitsViewport('Retour');
    await fitsViewport('Créer la fiche');
    await page.screenshot({ path: testInfo.outputPath('step-2.png') });

    await dialog.getByRole('button', { name: 'Retour', exact: true }).click();
    await expect(type).toBeFocused();
    await expect(type).toHaveValue('RES');
    await dialog.getByRole('button', { name: 'Continuer', exact: true }).click();
    await expect(name).toHaveValue('Restaurant en deux étapes');

    // Plus large (paysage) : tout sur une page. Retour au portrait : même étape, saisies gardées.
    await page.setViewportSize({ width: 800, height: 600 });
    await expect(dialog.getByRole('radio', { name: 'Restaurant', exact: true })).toBeChecked();
    await expect(name).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Retour', exact: true })).toHaveCount(0);
    await page.setViewportSize({ width, height: 844 });
    await expect(dialog.getByRole('button', { name: 'Retour', exact: true })).toBeVisible();
    await expect(name).toHaveValue('Restaurant en deux étapes');
    await expect(dialog.getByLabel(/^commune/i)).toHaveValue('97403');
  });
}

test('a shared postal code requires a commune selection and the dialog fits a narrow viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openCreation(page);
  const postcode = dialog.getByLabel(/code postal/i);
  const commune = dialog.getByLabel(/^commune/i);
  await dialog.getByRole('combobox', { name: 'Catégorie', exact: true }).selectOption('RES');
  await dialog.getByRole('combobox', { name: 'Type de fiche', exact: true }).selectOption('RES');
  await dialog.getByRole('button', { name: 'Continuer', exact: true }).click();
  await dialog.getByLabel(/nom de la fiche/i).fill('Restaurant mobile');
  await postcode.fill('99998');
  await expect(commune).toHaveValue('');
  await commune.selectOption('97403');
  await expect(commune.locator('option:checked')).toHaveText('Entre-Deux');
  expect(await commune.evaluate((element) => {
    const styles = getComputedStyle(element);
    const available = element.clientHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom);
    return available >= parseFloat(styles.fontSize) * 1.2;
  })).toBe(true);
  const create = dialog.getByRole('button', { name: /^Créer/i });
  expect(await create.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return [0.25, 0.5, 0.75].every((fraction) =>
      element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height * fraction)));
  })).toBe(true);
  const bounds = (await dialog.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(391);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(845);
  await page.screenshot({ path: testInfo.outputPath('create-object-location-mobile.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Créer une fiche', exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel(/code postal/i)).toHaveValue('');
  await expect(page.getByRole('dialog').getByLabel(/^commune/i)).toHaveValue('');
});
