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
    await dialog.getByLabel(/code postal/i).fill('97414');
    const commune = dialog.getByLabel(/^commune/i);
    await expect(commune).toHaveValue('97403');
    await commune.focus();
    await page.keyboard.press('Tab');
    const radios = dialog.getByRole('radio');
    if (viewport.width < 640) {
      const category = dialog.getByRole('combobox', { name: 'Catégorie', exact: true });
      const type = dialog.getByRole('combobox', { name: 'Type de fiche', exact: true });
      const create = dialog.getByRole('button', { name: 'Créer la fiche', exact: true });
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

async function submitContrast(button: Locator) {
  return button.evaluate((element) => {
    function luminance(rgb: string) {
      const [r, g, b] = rgb.match(/[\d.]+/g)!.map((part) => {
        const c = Number(part) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const style = getComputedStyle(element);
    const foreground = luminance(style.color);
    const background = luminance(style.backgroundColor);
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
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
    if (name === 'Restaurant' || name === 'Fête / manifestation') {
      await expect(submit).toHaveCSS('background-color', 'rgb(147, 80, 31)');
      await page.screenshot({ path: testInfo.outputPath(name === 'Restaurant' ? 'restaurant.png' : 'event.png') });
    }
    await submit.hover();
    expect(await submitContrast(submit), `${name} hover`).toBeGreaterThanOrEqual(4.5);
    await page.mouse.down();
    expect(await submitContrast(submit), `${name} pressed`).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);
    await page.mouse.up();
  }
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

test('a shared postal code requires a commune selection and the dialog fits a narrow viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openCreation(page);
  const postcode = dialog.getByLabel(/code postal/i);
  const commune = dialog.getByLabel(/^commune/i);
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
