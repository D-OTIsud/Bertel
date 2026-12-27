import { test, expect } from '@playwright/test';
import { openSection } from './helpers/editor';

/**
 * Smoke test for the full-page object editor (/objects/[objectId]/edit).
 * Requires demo mode (NEXT_PUBLIC_ENABLE_DEMO_MODE=true) — see playwright.config.ts.
 */
test('full-page editor renders edit-flat shell and split-pane layout', async ({ page }) => {
  await page.goto('/objects/HOTRUN0000000001/edit');
  await expect(page.locator('.edit-flat.object-editor')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.edit-top')).toBeVisible();
  await expect(page.locator('.edit-nav')).toBeVisible();
  await expect(page.locator('.edit-nav__root-title')).toHaveText(/Sections de la fiche/);
  await expect(page.locator('#section-01')).toBeVisible();
  await expect(page.locator('.edit-side')).toBeVisible();
});

test('aperçu fiche opens drawer without leaving edit route', async ({ page }) => {
  await page.goto('/objects/HOTRUN0000000001/edit');
  await expect(page.locator('.edit-flat.object-editor')).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Aperçu fiche' }).first().click();
  await expect(page.locator('.drawer-panel')).toBeVisible({ timeout: 10000 });
  await expect(page).toHaveURL(/\/objects\/HOTRUN0000000001\/edit/);
});

test('an addressless fiche keeps its commune and GPS fields', async ({ page }) => {
  await page.goto('/objects/HOTRUN0000000001/edit');
  const location = page.locator('#section-02');
  const noStreet = location.getByRole('checkbox', { name: 'Ce lieu n’a pas d’adresse postale' });
  await expect(noStreet).toBeVisible({ timeout: 15000 });
  await noStreet.check();

  await expect(location.getByRole('combobox', { name: 'Adresse', exact: true })).toHaveCount(0);
  await expect(location.getByLabel('Commune', { exact: true })).toBeVisible();
  await expect(location.getByLabel('Latitude', { exact: true })).toBeVisible();
  await expect(location.getByLabel('Longitude', { exact: true })).toBeVisible();

  await noStreet.uncheck();
  await expect(location.getByRole('combobox', { name: 'Adresse', exact: true })).toBeVisible();
});

test('the commercial name error focuses the missing field from both correction actions', async ({ page }) => {
  await page.goto('/objects/HOTRUN0000000001/edit');
  await openSection(page, '01');
  const field = page.locator('#section-01').getByRole('textbox', { name: /Nom commercial/ });
  await expect(field).toBeVisible({ timeout: 15000 });
  await field.fill('');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  const error = /nom commercial est obligatoire/i;
  const sidebar = page.locator('.edit-side').getByRole('button', { name: error });
  await sidebar.focus();
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();

  const review = page.locator('.edit-top').getByRole('button', { name: /blocage/i });
  const dialog = page.getByRole('dialog', { name: /avant publication/ });
  await review.click();
  const correction = dialog.getByRole('button', { name: /Nom commercial manquant/ });
  await correction.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();
  await expect(field).toHaveValue('');

  await review.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(field).not.toBeFocused();
});

// CM-10. These are the three detailed records bundled with the demo.
// Keep the acceptance order independent from makeSections and the renderer.
const journeys = [
  ['HOTRUN0000000001', '01 02 03 04 05 06 08 09 10 11 13 14 15 16 17 18 19 21 22'],
  ['RESRUN0000000002', '01 02 03 04 05 06 07 08 09 10 11 13 14 15 16 17 18 19 21 22'],
  ['ITIRUN000000003', '01 02 03 04 05 06 09 13 16 15 08 10 11 17 18 19 21 22'],
] as const;
for (const [id, order] of journeys) {
  test('editor navigation and keyboard scrolling match the cards for ' + id, async ({ page }) => {
    await page.goto('/objects/' + id + '/edit');
    const nav = page.locator('.edit-nav [data-section-link]');
    const cards = page.locator('.edit-main section.fs[data-section]');
    const numbers = order.split(' ');
    const checkOrder = async () => {
      await expect.poll(() => nav.evaluateAll(els => els.map(el => (el as HTMLElement).dataset.sectionLink)))
        .toEqual(numbers);
      await expect.poll(() => cards.evaluateAll(els => els.map(el => el.id)))
        .toEqual(numbers.map(num => 'section-' + num));
    };
    await expect(page.locator('.edit-nav')).toBeVisible({ timeout: 15000 });
    const full = page.getByRole('button', { name: 'Complet', exact: true });
    const rapid = page.getByRole('button', { name: 'Rapide', exact: true });
    const target = page.locator('#section-08');
    const link = page.locator('.edit-nav [data-section-link="08"]');
    await full.click();
    await expect(full).toHaveAttribute('aria-pressed', 'true');
    await checkOrder();
    await expect(target.locator('.fs__body')).toHaveCount(1);
    await rapid.click();
    await expect(rapid).toHaveAttribute('aria-pressed', 'true');
    await checkOrder();
    await expect(target).toHaveClass(/fs--rapide-folded/);
    await expect(target.locator('.fs__body')).toHaveCount(0);
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(target.locator('[data-section-title]')).toBeFocused();
    await expect(target).toBeInViewport();
    await full.click();
    await checkOrder();
    await expect(target.locator('.fs__body')).toBeVisible();
  });
}
