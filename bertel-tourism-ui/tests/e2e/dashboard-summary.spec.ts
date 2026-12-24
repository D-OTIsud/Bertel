import { expect, test } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

test('Dashboard returns keyboard focus from criteria information and reaches the CRM link', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.goto('/dashboard');
  const label = 'Informations sur les actions des critères';
  const trigger = page.getByRole('button', { name: label });
  const panel = page.getByRole('group', { name: label });
  await expect(page.getByRole('complementary', { name: 'Suivi CRM' })).toBeVisible();
  // Give the longest label enough room for two lines without shrinking the values.
  await page.setViewportSize({ width: 1220, height: 920 });
  const values = page.locator('.summary-stat__value');
  await expect(values).toHaveCount(3);
  const rows = await values.evaluateAll(items => items.map(item => item.offsetTop));
  expect(new Set(rows).size).toBe(1);
  await page.setViewportSize({ width: 1440, height: 920 });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Ouvrir dans l’Explorateur', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: /le suivi CRM/ })).toBeFocused();
});

for (const width of [320, 390]) {
  test(`Dashboard keeps the summary readable and CRM reachable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/dashboard');
    const summary = page.getByRole('region', { name: 'Résumé du tableau de bord' });
    await expect(summary.getByText('Remplissage moyen des champs essentiels')).toBeVisible();
    await expect(summary.getByText('Proportion de fiches complètes non disponible.')).toBeVisible();
    await expect(summary.getByText(/Tous les acteurs · Seul le filtre prestataires/)).toBeVisible();
    await expect(summary.locator('dd')).toHaveCount(3);
    const filters = page.getByRole('button', { name: 'Filtres', exact: true });
    await filters.focus();
    await page.keyboard.press('Enter');
    await expect(filters).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Masquer', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(filters).toBeFocused();
    await page.keyboard.press('Tab');
    const crm = summary.getByRole('link', { name: /le suivi CRM/ });
    await expect(crm).toBeFocused();
    await expect(crm).toHaveAttribute('href', '/crm');
    expect(await crm.evaluate(button => button.offsetHeight)).toBeGreaterThanOrEqual(44);
    expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/crm$/);
  });
}
