import { expect, test, type Page } from '@playwright/test';

const hotel = 'Hotel Basalte & Lagon';

async function openEditor(page: Page) {
  await page.getByRole('button', { name: hotel, exact: true }).click();
  await page.locator('.drawer-panel').getByRole('button', { name: /modifier/i }).click();
  const field = page.locator('#section-01').getByRole('textbox', { name: /Nom commercial/ });
  await expect(field).toBeVisible({ timeout: 20000 });
  return field;
}

test.describe('Retour depuis l’éditeur de démonstration', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test.beforeEach(async ({ page, baseURL }) => {
    await page.route('**/*', (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  });

  test('Précédent puis Échap garde la saisie, le retour confirmé retrouve la carte filtrée', async ({ page }) => {
    const nativeDialogs: string[] = [];
    page.on('dialog', async (dialog) => { nativeDialogs.push(dialog.type()); await dialog.dismiss(); });
    await page.goto('/explorer?search=Basalte');
    const field = await openEditor(page);
    const length = await page.evaluate(() => history.length);
    await field.fill(hotel + ' Sud');
    await expect(page.getByRole('button', { name: 'Enregistrer', exact: true })).toBeEnabled();
    await page.goBack();
    const dialog = page.getByRole('dialog', { name: 'Quitter l’éditeur ?' });
    await expect(dialog.getByRole('button', { name: 'Rester dans l’éditeur' })).toBeFocused();
    await expect(dialog.getByText(hotel + ' Sud')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(hotel + ' Sud');
    expect(await page.evaluate(() => history.length)).toBe(length);

    await page.goBack();
    await dialog.getByRole('button', { name: 'Quitter vers l’Explorer' }).click();
    await expect(page).toHaveURL(/\/explorer\?.*search=Basalte/);
    const result = page.getByRole('button', { name: hotel, exact: true });
    await expect(result).toBeFocused();
    await expect(page.getByText('Modifications non enregistrées', { exact: true })).toBeVisible();
    const restored = await openEditor(page);
    await expect(restored).toHaveValue(hotel + ' Sud');
    await expect(page.getByText('Modifications locales retrouvées.')).toBeVisible();
    await page.getByRole('button', { name: "Retour à l'Explorer" }).click();
    await dialog.getByRole('button', { name: 'Quitter vers l’Explorer' }).click();
    await expect(result).toBeVisible();
    expect(nativeDialogs).toEqual([]);
  });

  test('une correction annulée ne laisse aucune étape artificielle dans l’historique', async ({ page }) => {
    await page.goto('/explorer');
    const field = await openEditor(page);
    const length = await page.evaluate(() => history.length);
    await field.fill(hotel + ' Sud');
    await field.fill(hotel);
    await expect(page.getByRole('button', { name: 'Enregistrer', exact: true })).toBeDisabled();
    expect(await page.evaluate(() => history.length)).toBe(length);
    await page.goBack();
    await expect(page).toHaveURL(/\/explorer/);
    await expect(page.getByRole('button', { name: hotel, exact: true })).toBeVisible();
  });
});
