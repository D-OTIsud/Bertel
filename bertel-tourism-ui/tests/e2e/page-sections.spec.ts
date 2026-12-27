import { expect, test } from '@playwright/test';

const pages = [
  ['/dashboard', '.dashboard-tabs', 'aria-selected'],
  ['/crm?tab=taches', '.crm-tabs', 'aria-current'],
  ['/listes', '[aria-label="Espaces de listes"]', 'aria-selected'],
] as const;

for (const [url, selector, attribute] of pages) {
  test(`${url} : une seule section active, lisible au clavier et sur petit écran`, async ({ page }) => {
    await page.goto(url);
    const menu = page.locator(selector);
    await expect(menu.locator('button')).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready);
    const active = menu.locator(`button[${attribute}="true"]`);
    await expect(active).toHaveCount(1);
    const last = menu.locator('button').last();
    await last.focus();
    await page.keyboard.press('Enter');
    await expect(last).toHaveAttribute(attribute, 'true');
    await expect(active).toHaveCount(1);
    await expect(last).toBeFocused();
    const indicator = () => last.evaluate((tab) => {
      const style = getComputedStyle(tab, '::after');
      return [style.borderBottomStyle, style.borderBottomWidth];
    });
    await expect.poll(indicator).toEqual(['solid', '3px']);
    await expect.poll(() => last.evaluate((tab) => getComputedStyle(tab, '::after').borderBottomColor))
      .toBe('rgb(15, 104, 133)');
    await page.emulateMedia({ forcedColors: 'active' });
    expect(await indicator()).toEqual(['solid', '3px']);
    await page.emulateMedia({ forcedColors: 'none' });

    for (const [width, scale] of [[1707, 100], [820, 100], [390, 100], [320, 100], [320, 200]]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate((percent) => { document.documentElement.style.fontSize = percent + '%'; }, scale);
      const minimum = width <= 390 ? 44 : 40;
      await expect.poll(() => menu.evaluate((group, min) => {
        const issues: string[] = [];
        for (const tab of group.querySelectorAll('button')) {
          const box = tab.getBoundingClientRect();
          if (box.left < -1 || box.right > innerWidth + 1 || box.height < min || tab.scrollWidth > tab.clientWidth + 1) {
            issues.push(tab.innerText);
          }
        }
        return issues;
      }, minimum), { message: `${url} · ${width}px, texte à ${scale} %` }).toEqual([]);
    }
  });
}
