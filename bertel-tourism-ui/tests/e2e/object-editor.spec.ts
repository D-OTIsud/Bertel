import { test, expect } from '@playwright/test';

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
