import { expect, test, type Page } from '@playwright/test';

// Audit 3.14 : une seule taille de titre d'une rubrique à l'autre, des boutons de 40 px
// (44 au toucher), et rien qui défile sur le côté au téléphone.
async function openAsSuperAdmin(page: Page) {
  await page.goto('/settings?section=session');
  await page.getByRole('button', { name: 'Super-administrateur', exact: true }).click();
  await expect(page.locator('.settings-rail__item', { hasText: 'Diagnostic' }).or(page.locator('.settings-rail__item', { hasText: 'Organisations' })).first()).toBeVisible();
}

interface Measured { section: string; title: string; short: string[]; overflow: number }

async function measureSections(page: Page, minHeight: number, width: number): Promise<Measured[]> {
  const results: Measured[] = [];
  const count = await page.locator('.settings-rail__item').count();
  for (let index = 0; index < count; index += 1) {
    await page.setViewportSize({ width: 1180, height: 900 });
    const item = page.locator('.settings-rail__item').nth(index);
    const section = (await item.innerText()).split('\n')[0].trim();
    await item.click();
    await page.setViewportSize({ width, height: 900 });
    const panel = page.locator('.settings-panel');
    await expect(panel.locator('.settings-pane, .panel-card').first()).toBeVisible();
    const data = await panel.evaluate((root, min) => {
      const title = root.querySelector('h2:not(.sr-only)');
      return {
        title: title ? getComputedStyle(title).fontSize : '',
        short: [...root.querySelectorAll<HTMLElement>('.primary-button, .ghost-button')]
          .filter((button) => button.offsetHeight > 0 && button.offsetHeight < min)
          .map((button) => `${button.textContent?.trim()} (${button.offsetHeight})`),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    }, minHeight);
    results.push({ section, ...data });
  }
  return results;
}

test('ordinateur : un seul style de titre et des boutons de 40 px', async ({ page }) => {
  test.setTimeout(120000);
  await openAsSuperAdmin(page);
  const results = await measureSections(page, 40, 1180);
  expect(results.filter((entry) => entry.short.length > 0)).toEqual([]);
  expect(new Set(results.map((entry) => entry.title).filter(Boolean))).toEqual(new Set(['19px']));
});

test.describe('écran tactile', () => {
  test.use({ viewport: { width: 1180, height: 900 }, hasTouch: true, isMobile: true });

  test('téléphone : boutons de 44 px et aucun défilement horizontal', async ({ page }) => {
    test.setTimeout(120000);
    await openAsSuperAdmin(page);
    const results = await measureSections(page, 44, 390);
    expect(results.filter((entry) => entry.short.length > 0)).toEqual([]);
    expect(results.filter((entry) => entry.overflow > 0)).toEqual([]);
  });
});
