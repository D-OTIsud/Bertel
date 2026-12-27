import { expect, test, type Page } from '@playwright/test';
import { openSection } from './helpers/editor';

const hotel = 'Hotel Basalte & Lagon';

async function openEditor(page: Page) {
  await page.getByRole('button', { name: hotel, exact: true }).click();
  const drawer = page.locator('.drawer-panel');
  // Sur téléphone, « Modifier » est rangé dans le menu de la fiche (audit 3.4).
  await drawer.getByRole('button', { name: 'Actions de la fiche' }).click();
  await drawer.getByRole('button', { name: /modifier/i }).click();
  await expect(page.locator('#section-01')).toBeVisible({ timeout: 20000 });
}

/** L'identité terminée s'ouvre repliée : on la déplie, comme l'utilisateur, avant de saisir. */
async function identityName(page: Page) {
  await openSection(page, '01');
  const field = page.locator('#section-01').getByRole('textbox', { name: /Nom commercial/ });
  await expect(field).toBeVisible();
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
    await openEditor(page);
    const field = await identityName(page);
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
    await openEditor(page);
    await expect(page.getByText('Modifications locales retrouvées.')).toBeVisible();
    // Une rubrique modifiée ne se replie pas : la saisie retrouvée se voit sans geste.
    await expect(page.locator('#section-01 [data-section-toggle]')).toHaveAttribute('aria-expanded', 'true');
    await expect(await identityName(page)).toHaveValue(hotel + ' Sud');
    await page.getByRole('button', { name: "Retour à l'Explorer" }).click();
    await dialog.getByRole('button', { name: 'Quitter vers l’Explorer' }).click();
    await expect(result).toBeVisible();
    expect(nativeDialogs).toEqual([]);
  });

  test('une correction annulée ne laisse aucune étape artificielle dans l’historique', async ({ page }) => {
    await page.goto('/explorer');
    await openEditor(page);
    const field = await identityName(page);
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
