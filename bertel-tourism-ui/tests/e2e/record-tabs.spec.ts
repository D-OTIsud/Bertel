import { expect, test } from '@playwright/test';

// Audit 3.4 : les onglets restent en vue, le premier est actif à l'ouverture, et l'onglet suit la section lue.
for (const viewport of [{ width: 375, height: 812 }, { width: 1440, height: 900 }]) {
  test(`garde les onglets en vue et suit la section lue à ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/explorer?fiche=HOTRUN0000000001');
    const tabs = page.getByRole('navigation', { name: 'Sections de la fiche' });
    const overview = tabs.getByRole('button', { name: /^Aperçu/ });
    const pricing = tabs.getByRole('button', { name: /^Tarifs/ });
    await expect(overview).toHaveAttribute('aria-current', 'true');
    // Une seule ligne d'onglets, même sur téléphone, sans élargir la fiche.
    expect((await tabs.boundingBox())!.height).toBeLessThanOrEqual(52);
    expect(await page.locator('.drawer__content').evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);

    await pricing.click();
    await expect(pricing).toHaveAttribute('aria-current', 'true');
    await expect(overview).not.toHaveAttribute('aria-current', 'true');
    const content = page.locator('.drawer__content');
    await expect.poll(async () => {
      const [bar, box] = [await tabs.boundingBox(), await content.boundingBox()];
      return Math.abs(bar!.y - box!.y);
    }).toBeLessThanOrEqual(1);
    // La section visée n'est pas masquée sous la barre.
    const section = page.locator('#detail-section-pricing');
    await expect.poll(async () => (await section.boundingBox())!.y - (await tabs.boundingBox())!.y).toBeGreaterThan(30);
    await expect(section).toBeInViewport();

    await content.evaluate((element) => element.scrollTo({ top: 0 }));
    await expect(overview).toHaveAttribute('aria-current', 'true');
  });
}
