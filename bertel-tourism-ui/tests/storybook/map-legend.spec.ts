import { expect, test, webkit, devices } from '@playwright/test';

const storyPath = '/iframe.html?id=explorer-map-legend--default&viewMode=story';

test('legend stays compact, opens on hover and stays reachable until dismissed', async ({ page }) => {
  await page.goto(storyPath);
  const trigger = page.getByRole('button', { name: 'Légende', exact: true });
  const panel = page.getByRole('tooltip', { name: 'Légende des types' });
  await expect(trigger).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  await trigger.hover();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('listitem')).toHaveCount(7);
  const buttonBounds = (await trigger.boundingBox())!;
  const panelBounds = (await panel.boundingBox())!;
  expect(panelBounds.y + panelBounds.height).toBeLessThanOrEqual(buttonBounds.y);
  expect(Math.abs(panelBounds.x - buttonBounds.x)).toBeLessThan(2);

  // Cross the gap slowly: its transparent bridge must keep the panel hoverable.
  await page.mouse.move(buttonBounds.x + 20, buttonBounds.y - 4);
  await page.waitForTimeout(350);
  await expect(panel).toBeVisible();
  await panel.hover();
  await page.waitForTimeout(350);
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Avant la carte' }).hover();
  await expect(panel).toBeHidden();

  await trigger.hover();
  await expect(panel).toBeVisible();
  await trigger.click(); // A click after hover must show, rather than toggle closed.
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('keyboard focus reveals the legend without moving focus into it', async ({ page }) => {
  await page.goto(storyPath);
  const trigger = page.getByRole('button', { name: 'Légende', exact: true });
  const panel = page.getByRole('tooltip', { name: 'Légende des types' });
  await page.getByRole('button', { name: 'Avant la carte' }).focus();
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Après la carte' }).click();
  await expect(panel).toBeHidden();
});

test('mobile WebKit supports tap, fallback positioning and light dismiss', async ({ baseURL }) => {
  const browser = await webkit.launch();
  const context = await browser.newContext({ ...devices['iPhone 13'], baseURL });
  const page = await context.newPage();
  try {
    await page.goto(storyPath);
    // Exercise the fixed fallback even if this WebKit build supports anchors.
    await page.addStyleTag({ content: '.map-legend__panel { position-anchor: none !important; left: var(--map-legend-left) !important; bottom: var(--map-legend-bottom) !important; }' });
    const trigger = page.getByRole('button', { name: 'Légende', exact: true });
    const panel = page.getByRole('tooltip', { name: 'Légende des types' });
    await expect(panel).toBeHidden();
    await trigger.tap();
    await expect(panel).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const buttonBounds = (await trigger.boundingBox())!;
    const panelBounds = (await panel.boundingBox())!;
    expect(buttonBounds.height).toBeGreaterThanOrEqual(44);
    expect(panelBounds.y + panelBounds.height).toBeLessThanOrEqual(buttonBounds.y);
    expect(Math.abs(panelBounds.x - buttonBounds.x)).toBeLessThan(2);
    expect(panelBounds.x + panelBounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await trigger.tap();
    await expect(panel).toBeVisible();
    await page.getByRole('button', { name: 'Après la carte' }).tap();
    await expect(panel).toBeHidden();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  } finally {
    await context.close();
    await browser.close();
  }
});
