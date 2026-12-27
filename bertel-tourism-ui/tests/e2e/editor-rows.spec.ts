import { expect, test, type Page } from '@playwright/test';
import { openAllSections } from './helpers/editor';

/** Champs et boutons qui dépassent de leur ligne : hors écran sur téléphone, coupés sur ordinateur. */
async function controlsOutsideTheirRow(page: Page): Promise<string[]> {
  return page.locator('.object-editor .repeater > .rep-row').evaluateAll((rows) => rows.flatMap((row) => {
    const box = row.getBoundingClientRect();
    return Array.from(row.querySelectorAll('button, input, select'))
      .filter((control) => control.getBoundingClientRect().right > box.right + 1)
      .map((control) => `${row.closest('[id^="section-"]')?.id}: ${control.getAttribute('aria-label') ?? control.textContent}`);
  }));
}

test.describe('Lignes des rubriques de l’éditeur', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await page.route('**/*', (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  });

  for (const width of [320, 390, 820, 1440]) {
    test(`restent entières à ${width} px, avec « Supprimer » visible`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/objects/HOTRUN0000000001/edit');
      await openAllSections(page);
      const relations = page.locator('#section-15');
      await relations.getByRole('button', { name: '+ Lier vers une fiche…' }).click({ timeout: 20000 });
      await relations.getByRole('textbox', { name: 'Rechercher une fiche à lier' }).fill('Comptoir');
      await relations.getByRole('button', { name: /Le Comptoir des Epices.*Lier cette fiche/ }).click();

      const name = relations.getByRole('textbox', { name: 'Fiche liée', exact: true });
      await expect(name).toHaveValue('Le Comptoir des Epices');
      expect(await name.evaluate((input) => input.scrollWidth - input.clientWidth)).toBeLessThanOrEqual(0);
      await expect(relations.getByRole('button', { name: 'Supprimer le lien vers Le Comptoir des Epices' })).toBeVisible();
      expect(await controlsOutsideTheirRow(page)).toEqual([]);
      // En cartes, chaque valeur porte son libellé : la ligne d’en-têtes n’a plus lieu d’être.
      expect(await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.rep-table'))
        .filter((table) => table.clientWidth <= 680)
        .flatMap((table) => Array.from(table.querySelectorAll<HTMLElement>(':scope > .rep-table__head')))
        .filter((head) => head.offsetParent !== null).length)).toBe(0);
      // La barre du haut ne doit jamais pouvoir sortir de l’écran.
      expect(await page.locator('.edit-flat').evaluate((root) => root.scrollHeight - root.clientHeight)).toBeLessThanOrEqual(1);
    });
  }
});
