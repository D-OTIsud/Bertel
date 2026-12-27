import { expect, test, type Page } from '@playwright/test';

// Les boutons `.btn` des fenêtres étaient définis par la seule feuille de la page d'édition :
// ouvertes directement depuis le CRM, « Annuler » et « Enregistrer » n'étaient que du texte nu.
// Il faut donc un accès direct au CRM, sans passer par l'éditeur.
async function expectStyledTaskDialogButtons(page: Page, minHeight: number) {
  await page.goto('/crm?tab=taches');
  const create = page.getByRole('button', { name: 'Nouvelle tâche' });
  await expect(create).toBeVisible();
  expect(await create.evaluate((button) => button.offsetHeight)).toBeGreaterThanOrEqual(minHeight);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Nouvelle tâche' });
  await expect(dialog).toBeVisible();

  const cancel = dialog.getByRole('button', { name: 'Annuler', exact: true });
  const border = await cancel.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.borderTopStyle, width: parseFloat(style.borderTopWidth) };
  });
  expect(border.style).toBe('solid');
  expect(border.width).toBeGreaterThan(0);

  for (const button of [cancel, dialog.locator('.ed-record-modal__actions .btn.primary')]) {
    // offsetHeight ignore la mise à l'échelle de l'animation d'ouverture.
    expect(await button.evaluate((element) => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(minHeight);
  }
}

test('CRM ouvert directement : les boutons de « Nouvelle tâche » sont dessinés (40 px)', async ({ page }) => {
  await expectStyledTaskDialogButtons(page, 40);
});

test.describe('écran tactile étroit', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('les boutons de « Nouvelle tâche » font 44 px', async ({ page }) => {
    await expectStyledTaskDialogButtons(page, 44);
  });
});
