import { expect, test } from '@playwright/test';

// Audit 3.12 : sur grand écran toutes les rubriques se voient ; au téléphone, une ligne qui
// défile avec un fondu (sans barre) ; les titres de groupes ressortent dans la longue page.
test('ordinateur : les rubriques passent à la ligne, les titres de groupes ressortent', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/aide');
  const chips = page.getByRole('group', { name: "Rubriques de l'aide" });
  await expect(chips.getByRole('button').first()).toBeVisible();
  const layout = await chips.evaluate((group) => ({
    overflow: group.scrollWidth - group.clientWidth,
    hidden: [...group.querySelectorAll('button')].filter((chip) => {
      const box = chip.getBoundingClientRect();
      const frame = group.getBoundingClientRect();
      return box.left < frame.left - 1 || box.right > frame.right + 1;
    }).length,
  }));
  expect(layout).toEqual({ overflow: 0, hidden: 0 });

  const title = page.getByRole('heading', { level: 2 }).first();
  const style = await title.evaluate((heading) => {
    const computed = getComputedStyle(heading);
    return { size: parseFloat(computed.fontSize), weight: Number(computed.fontWeight), line: parseFloat(computed.borderBottomWidth) };
  });
  expect(style.size).toBeGreaterThanOrEqual(20);
  expect(style.weight).toBeGreaterThanOrEqual(700);
  expect(style.line).toBeGreaterThanOrEqual(2);
});

test('téléphone : une ligne qui défile avec un fondu, la dernière rubrique reste lisible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/aide');
  const chips = page.getByRole('group', { name: "Rubriques de l'aide" });
  await expect(chips.getByRole('button').first()).toBeVisible();
  const phone = await chips.evaluate((group) => {
    const computed = getComputedStyle(group);
    return {
      scrolls: group.scrollWidth > group.clientWidth,
      bar: computed.scrollbarWidth,
      fade: computed.maskImage.includes('gradient'),
    };
  });
  expect(phone).toEqual({ scrolls: true, bar: 'none', fade: true });
  const last = chips.getByRole('button').last();
  await last.focus();
  const clear = await last.evaluate((chip) => {
    const group = chip.parentElement as HTMLElement;
    return group.getBoundingClientRect().right - chip.getBoundingClientRect().right;
  });
  // Au bout du défilement, la dernière rubrique sort entièrement de la zone estompée (32 px).
  expect(clear).toBeGreaterThanOrEqual(31);
});
