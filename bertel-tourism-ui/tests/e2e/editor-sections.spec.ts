import { test, expect, type Page } from '@playwright/test';

const toggle = (page: Page, num: string) => page.locator(`#section-${num} [data-section-toggle]`);
const title = (page: Page, num: string) => page.locator(`#section-${num} [data-section-title]`);
const body = (page: Page, num: string) => page.locator(`#section-${num} .fs__body`);

/** Le brouillon fictif de démonstration : Identité complète, Localisation à compléter. */
async function openRecord(page: Page, hash = '') {
  await page.goto('/objects/HOTRUN0000000001/edit' + hash);
  await expect(toggle(page, '01')).toBeVisible({ timeout: 15000 });
}

test('finished sections start folded and never fold while someone types', async ({ page }) => {
  await openRecord(page);
  await expect(toggle(page, '01')).toHaveAttribute('aria-expanded', 'false');
  await expect(body(page, '01')).toBeHidden();
  await expect(toggle(page, '02')).toHaveAttribute('aria-expanded', 'true');

  const location = page.locator('#section-02');
  await location.getByLabel('Commune', { exact: true }).fill('Saint-Pierre');
  const postcode = location.getByRole('textbox', { name: /Code postal/ });
  await postcode.pressSequentially('97410');
  await expect(location.locator('.fs__head .fs-pill').first()).toHaveText('Complet');
  await expect(toggle(page, '02')).toHaveAttribute('aria-expanded', 'true');
  await expect(postcode).toBeFocused();
});

test('menu, correction links and #section addresses reopen a section and take the keyboard there', async ({ page }) => {
  await openRecord(page, '#section-13');
  await expect(toggle(page, '13')).toHaveAttribute('aria-expanded', 'true');
  await expect(title(page, '13')).toBeFocused();

  await expect(toggle(page, '14')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.edit-nav [data-section-link="14"]').click();
  await expect(toggle(page, '14')).toHaveAttribute('aria-expanded', 'true');
  await expect(title(page, '14')).toBeFocused();
  await expect(page.locator('#section-14')).toBeInViewport();

  await page.evaluate(() => { window.location.hash = '#section-21'; });
  await expect(toggle(page, '21')).toHaveAttribute('aria-expanded', 'true');
  await expect(title(page, '21')).toBeFocused();

  // Une rubrique repliée à la main : le lien de correction la rouvre et vise le champ.
  await toggle(page, '04').click();
  await expect(body(page, '04')).toBeHidden();
  await page.locator('.edit-side').getByRole('button', { name: /accroche|description/i }).first().click();
  await expect(toggle(page, '04')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#section-04 [data-correction-field] [contenteditable="true"]:focus')).toHaveCount(1);
});

test('printing shows folded sections and the screen comes back as it was', async ({ page }) => {
  await openRecord(page);
  await expect(body(page, '01')).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(body(page, '01')).toBeVisible();
  await expect(toggle(page, '01')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(body(page, '01')).toBeHidden();
  await expect(toggle(page, '01')).toHaveAttribute('aria-expanded', 'false');
});
