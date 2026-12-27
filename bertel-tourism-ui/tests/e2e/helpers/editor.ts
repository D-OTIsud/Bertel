import type { Page } from '@playwright/test';

/** Les rubriques terminées s'ouvrent repliées : comme l'utilisateur, on la déplie avant d'y agir. */
export async function openSection(page: Page, num: string): Promise<void> {
  // Le repli se décide à la lecture de la fiche : attendre qu'il soit fait.
  await page.locator('[data-section-toggle][aria-expanded="false"]').first().waitFor({ timeout: 15_000 });
  const toggle = page.locator(`#section-${num} [data-section-toggle]`);
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
}

/** Tout déplier, pour mesurer l’éditeur tel qu’on le voit en travaillant. */
export async function openAllSections(page: Page): Promise<void> {
  const closed = page.locator('[data-section-toggle][aria-expanded="false"]');
  await closed.first().waitFor({ timeout: 15_000 });
  while (await closed.count()) await closed.first().click();
}
