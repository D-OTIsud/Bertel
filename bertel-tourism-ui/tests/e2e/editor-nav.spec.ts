import { test, expect, type Locator } from '@playwright/test';

/** Vrai quand l’entrée active est entièrement dans la partie visible du menu. */
const activeIsVisible = (nav: Locator) => nav.evaluate((menu) => {
  const item = menu.querySelector('[aria-current="location"]')?.getBoundingClientRect();
  const box = menu.getBoundingClientRect();
  // Le défilement est arrondi au pixel : une fraction de pixel peut dépasser.
  return !!item && item.top >= box.top - 1 && item.bottom <= box.bottom + 1;
});

test('the side menu keeps the current section in view while the record scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/objects/HOTRUN0000000001/edit');
  const nav = page.locator('.edit-nav');
  await expect(nav.locator('[data-section-link="01"]')).toHaveAttribute('aria-current', 'location', { timeout: 15000 });

  // Au bout de la page, la dernière rubrique : les rubriques repliées ne montent plus jusqu’en haut.
  const main = page.locator('.edit-main');
  for (const [num, to] of [['22', 'end'], ['01', 'start']] as const) {
    await main.evaluate((element, target) => { element.scrollTop = target === 'end' ? element.scrollHeight : 0; }, to);
    await expect(nav.locator(`[data-section-link="${num}"]`)).toHaveAttribute('aria-current', 'location');
    await expect.poll(() => activeIsVisible(nav)).toBe(true);
  }
  // Seul le menu a bougé : la page elle-même ne défile pas.
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

for (const hasTouch of [false, true]) {
  test.describe(hasTouch ? 'au doigt' : 'à la souris', () => {
    test.use({ hasTouch });
    test('les états et les noms de rubriques restent lisibles à chaque largeur du menu', async ({ page }) => {
      await page.goto('/objects/HOTRUN0000000001/edit');
      const nav = page.getByRole('navigation', { name: 'Sections de la fiche' });
      await expect(nav.getByText('Facultatif', { exact: true }).first()).toBeVisible({ timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);
      const minHeight = hasTouch ? 44 : 40;
      for (const width of [1440, 1024, 820]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(nav).toBeVisible();
        const issues = await nav.evaluate((menu, size) => {
          const errors: string[] = [];
          for (const item of menu.querySelectorAll('button')) {
            const label = item.querySelector('.label')!;
            if (item.offsetHeight < size || item.scrollWidth > item.clientWidth + 1) errors.push(item.innerText);
            const status = item.querySelector('.edit-nav__stat')?.getBoundingClientRect();
            if (!status) continue;
            // Mesurer le texte lui-même, sans le complément réservé aux lecteurs d’écran.
            const range = document.createRange();
            range.selectNodeContents(label.firstChild!);
            for (const line of range.getClientRects()) {
              if (line.bottom > status.top && line.top < status.bottom && line.right + 2 > status.left) {
                errors.push(item.innerText);
              }
            }
          }
          return errors;
        }, minHeight);
        expect(issues, `Menu à ${width} px`).toEqual([]);
        const titles = nav.locator('.edit-nav__title');
        expect(await titles.evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth + 1)
          .map((item) => item.textContent))).toEqual([]);
        const toggle = page.locator('.fs__toggle').first();
        await expect(toggle).toBeVisible();
        expect(await toggle.evaluate((button) => Math.min(button.offsetHeight, button.offsetWidth))).toBeGreaterThanOrEqual(minHeight);
        const controls = page.locator('.edit-top__back, .edit-top button.edit-top__validation, .edit-top .mode-tog button');
        expect(await controls.evaluateAll((buttons, min) => buttons.filter((button) =>
          button.offsetHeight < min || button.offsetWidth < min).map((button) => button.outerHTML), minHeight)).toEqual([]);
      }
      await page.setViewportSize({ width: 390, height: 844 });
      const select = page.getByRole('combobox', { name: 'Aller à la section' });
      await expect(select).toBeVisible();
      expect(await select.evaluate((element) => element.offsetHeight)).toBeGreaterThanOrEqual(minHeight);
    });
  });
}
