import { expect, test } from '@playwright/test';

// 3.1-a — le menu dit ce que chaque icône ouvre, sans survol.
test('le menu latéral montre un libellé entier sous chaque icône, sans s’élargir au survol', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/explorer');
  const menu = page.getByRole('complementary', { name: 'Navigation principale' });
  const panel = menu.locator('.app-sidebar__panel');
  const labels = menu.locator('.app-sidebar__label');
  await expect(labels.filter({ hasText: 'Modération' })).toBeVisible();

  const widthAtRest = (await panel.boundingBox())!.width;
  await panel.hover();
  await page.waitForTimeout(300);
  expect((await panel.boundingBox())!.width).toBe(widthAtRest);

  const faults = await labels.evaluateAll((items) =>
    items.flatMap((item) => {
      const style = getComputedStyle(item);
      const faults = [];
      if (style.opacity !== '1') faults.push(`${item.textContent}: invisible`);
      if (parseFloat(style.fontSize) < 12) faults.push(`${item.textContent}: ${style.fontSize}`);
      if (item.scrollWidth > item.clientWidth + 1) faults.push(`${item.textContent}: coupé`);
      return faults;
    }),
  );
  expect(faults).toEqual([]);
  expect(await panel.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
});
