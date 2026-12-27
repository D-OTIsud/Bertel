import { expect, test } from '@playwright/test';

// 3.1-c — chaque onglet du navigateur se nomme d'après son écran.
const PAGES: Array<[string, string]> = [
  ['/explorer', 'Explorer · Bertel'],
  ['/dashboard', 'Tableau de bord · Bertel'],
  ['/crm', 'CRM · Bertel'],
  ['/moderation', 'Modération · Bertel'],
  ['/listes', 'Listes · Bertel'],
  ['/aide', 'Aide · Bertel'],
  ['/settings', 'Paramètres · Bertel'],
  ['/login', 'Connexion · Bertel'],
];

for (const [path, title] of PAGES) {
  test(`${path} : l'onglet se nomme « ${title} »`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveTitle(title);
  });
}

test('la fiche ouverte nomme l’onglet, puis la page reprend son nom', async ({ page }) => {
  await page.goto('/explorer');
  await page.getByRole('button', { name: 'Hotel Basalte & Lagon', exact: true }).click();
  await expect(page).toHaveTitle('Hotel Basalte & Lagon · Fiche · Bertel');
  await page.getByRole('dialog', { name: 'Fiche objet' }).getByRole('button', { name: 'Fermer', exact: true }).click();
  await expect(page).toHaveTitle('Explorer · Bertel');
});
