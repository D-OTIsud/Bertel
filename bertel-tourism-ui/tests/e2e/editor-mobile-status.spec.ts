import { expect, test, type Locator } from '@playwright/test';

// The demo hotel has three publication blockers (commune, description and
// accroche) and one advisory about description length. No save is submitted.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/objects/HOTRUN0000000001/edit');
  await expect(page.locator('#section-01')).toBeVisible({ timeout: 15_000 });
});

async function bounds(locator: Locator) {
  await expect(locator).toBeInViewport({ ratio: 1 });
  const box = await locator.boundingBox();
  if (!box) throw new Error('Missing bounds for ' + locator);
  return box;
}

for (const width of [320, 390]) {
  test.describe('Phone editor at ' + width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true });

    test('keeps the draft status, review and actions reachable while editing', async ({ page }) => {
      const header = page.locator('.edit-top');
      const review = header.getByRole('button', { name: /3 blocages/i });
      const save = header.getByRole('button', { name: 'Enregistrer', exact: true });
      const publish = header.getByRole('button', { name: 'Publier', exact: true });
      await expect(header.getByText('Brouillon', { exact: true })).toBeInViewport();
      await expect(save).toBeDisabled();
      expect((await bounds(review)).height).toBeGreaterThanOrEqual(44);

      await review.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Publication impossible' });
      await expect(dialog.getByRole('button', { name: /obligatoire avant publication/i })).toHaveCount(3);
      await expect(dialog.getByRole('heading', { name: /non bloquantes|conseils?/i })).toBeVisible();
      await expect(dialog.getByRole('button', { name: /descriptif est court/i })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(review).toBeFocused();

      const name = page.locator('#section-01').getByRole('textbox', { name: /Nom commercial/ });
      await name.press('End');
      await page.keyboard.type(' Test');
      await expect(name).toHaveValue(/ Test$/);
      await expect(save).toBeEnabled();
      await expect(save).toHaveAccessibleDescription(/non enregistrée/i);
      const unsaved = header.getByRole('status').filter({ hasText: /non enregistrée/i });
      await expect(unsaved).toBeInViewport();
      await expect(header).not.toContainText(/Publier pour enregistrer/i);

      // Navigate with the native section picker. The bottom bar must reserve
      // its own space even when the last editable section is scrolled into view.
      await page.getByRole('combobox', { name: 'Aller à la section' }).press('End');
      const last = page.locator('#section-22').getByRole('button', { name: /Lier un nouvel identifiant/ });
      const lastBox = await bounds(last);
      const left = await bounds(publish);
      const right = await bounds(save);
      expect(Math.min(left.height, right.height)).toBeGreaterThanOrEqual(44);
      expect(left.x + left.width).toBeLessThanOrEqual(right.x);
      expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
      expect(lastBox.y + lastBox.height).toBeLessThanOrEqual((await bounds(unsaved)).y);
      await publish.press('Tab');
      await expect(save).toBeFocused();
      await expect(name).toHaveValue(/ Test$/);
    });

    test('keeps the active field clear of the footer when the viewport shrinks', async ({ page }) => {
      const field = page.locator('#section-01').getByRole('textbox', { name: /Nom commercial/ });
      await field.press('End');
      await page.keyboard.type(' Test');

      // Simulate the height change caused by an on-screen keyboard without
      // refocusing or clicking the input, which would scroll it into view.
      await page.setViewportSize({ width, height: 420 });
      await expect(field).toBeFocused();
      await expect(field).toBeInViewport({ ratio: 1 });
      await expect.poll(() => field.evaluate(input => {
        const { x, y, width, height } = input.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2) === input;
      })).toBe(true);
      await page.keyboard.type('s');
      await expect(field).toHaveValue(/ Tests$/);
      await expect(field).toBeInViewport({ ratio: 1 });
    });
  });
}

test.describe('Desktop editor', () => {
  test.use({ viewport: { width: 1440, height: 940 } });

  test('the title keeps its space next to the unsaved changes indicator', async ({ page }) => {
    const header = page.locator('.edit-top');
    const title = header.getByRole('heading', { level: 1 });
    const save = header.getByRole('button', { name: 'Enregistrer', exact: true });
    await page.locator('#section-01').getByRole('textbox', { name: /Nom commercial/ }).fill('Hotel des Hauts');
    await expect(save).toBeEnabled();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1025, 1121, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(title, 'title at ' + width + 'px').toBeVisible();
      const overflow = await title.evaluate(el => el.scrollWidth - el.clientWidth);
      expect(overflow, 'title at ' + width + 'px').toBeLessThanOrEqual(1);
      await expect(save).toBeInViewport({ ratio: 1 });
    }
  });

  test('keeps the advice separate from the live publication blocker count', async ({ page }) => {
    const rail = page.getByRole('complementary', { name: 'Suivi de la fiche' });
    const header = page.locator('.edit-top');
    await expect(header.getByRole('button', { name: 'Enregistrer' })).toBeInViewport();
    await expect(rail.getByText('Brouillon', { exact: true })).toBeInViewport();
    const advice = rail.getByRole('heading', { name: /Conseils\s*1/i });
    await expect(advice).toBeVisible();
    await expect(rail.getByRole('button', { name: /descriptif est court/i })).toBeVisible();
    await expect(rail.getByRole('heading', { name: /À corriger avant publication\s*3/i })).toBeVisible();

    await page.locator('#section-01').getByRole('textbox', { name: /Nom commercial/ }).fill('');
    await expect(header.getByRole('button', { name: /4 blocages/i })).toBeVisible();
    await expect(rail.getByRole('heading', { name: /À corriger avant publication\s*4/i })).toBeVisible();
    await expect(advice).toBeVisible();
  });
});
