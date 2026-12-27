import { expect, test, type Page } from '@playwright/test';
import { routeOfflineMap } from './helpers/offline-map';

// Audit 3.2 : aucune commande de la vue tableau sous 24 px à la souris, 44 px au doigt.
const undersized = (page: Page, minimum: number) =>
  page.locator('.results-table').evaluate((table, min) => [...table.querySelectorAll('button, a[href], input, select')]
    .map((element) => {
      // Une case à cocher vaut par son libellé cliquable.
      const target = element.matches('input') ? element.closest('label') ?? element : element;
      const rect = target.getBoundingClientRect();
      return { name: element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '', width: Math.round(rect.width), height: Math.round(rect.height) };
    })
    .filter(({ width, height }) => width > 0 && (width < min || height < min)), minimum);

async function openTable(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/explorer');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.locator('.results-table tbody tr').first()).toBeVisible();
}

test('tableau des résultats : aucune cible sous 24 px', async ({ page }) => {
  await openTable(page);
  expect(await undersized(page, 24)).toEqual([]);
});

test.describe('au doigt', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('tableau des résultats : aucune cible sous 44 px', async ({ page }) => {
    await openTable(page);
    expect(await undersized(page, 44)).toEqual([]);
  });
});

test.describe('au doigt, sur téléphone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  // La zone tactile compte la pseudo-zone `::after` (étiquettes, repères). Le nom d'une fiche
  // n'est pas mesuré : toute la carte de résultat ouvre la fiche.
  const small = (page: Page) => page.locator('main').evaluate((main) => [...main.querySelectorAll('button:not(.explorer-result-card__open), a[href], input, select')]
    .filter((element) => (element as HTMLElement).offsetParent !== null || element.closest('.maplibregl-marker'))
    .map((element) => {
      const target = element.matches('input') ? element.closest('label') ?? element : element;
      const rect = target.getBoundingClientRect();
      const after = getComputedStyle(element, '::after');
      const hit = after.content !== 'none' && after.position === 'absolute';
      const grow = (side: string) => (hit ? Math.max(0, -parseFloat(side)) : 0);
      return { name: element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '', width: Math.round(rect.width + 2 * grow(after.left)), height: Math.round(rect.height + 2 * grow(after.top)) };
    })
    .filter(({ width, height }) => width > 0 && (width < 44 || height < 44)));

  test('liste de l’Exploreur : aucune cible sous 44 px', async ({ page }) => {
    await page.goto('/explorer');
    await expect(page.locator('article.explorer-result-card').first()).toBeVisible();
    expect(await small(page)).toEqual([]);
  });

  test('carte de l’Exploreur : aucune cible sous 44 px', async ({ page }, testInfo) => {
    await routeOfflineMap(page, new URL(testInfo.project.use.baseURL as string).origin);
    await page.goto('/explorer');
    // Les fiches affichées prouvent l’hydratation : un clic plus tôt resterait sans effet.
    await expect(page.locator('article.explorer-result-card').first()).toBeVisible();
    await page.getByRole('button', { name: 'Carte', exact: true }).click();
    await expect(page.locator('.map-marker-pin, .map-cluster-pin').first()).toBeVisible({ timeout: 20_000 });
    expect(await small(page)).toEqual([]);
  });
});
