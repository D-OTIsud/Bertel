import { expect, test } from '@playwright/test';
import { openCreation } from './creation-fixture';

// Independent acceptance cases. A demo route proves navigation only, never persistence.
const ordinary = {
  RES: 'Restaurant', ITI: 'Itinéraire', FMA: 'Fête / manifestation', ASC: 'Activité',
  LOI: 'Loisir', PCU: 'Patrimoine', PNA: 'Site naturel', PSV: 'Prestataire',
  SPU: 'Service public', PRD: 'Producteur', VIL: 'Ville', COM: 'Commerce', ACT: 'Activité encadrée',
};
const guided = {
  HOT: ['Hôtellerie', 'Hôtel'],
  HLO: ['Hébergement locatif', 'Meublé de tourisme'],
  HPA: ['Campings et terrains', 'Aire naturelle de camping'],
  CAMP: ['Campings et terrains', 'Camping'],
  RVA: ['Hébergement collectif', 'Résidence de tourisme'],
};

test.describe.configure({ retries: 0 });
for (const [code, choice] of Object.entries({ ...ordinary, ...guided })) {
  test('creation routes to ' + code, async ({ page }) => {
    const dialog = await openCreation(page);
    await dialog.getByLabel(/nom de la fiche/i).fill('Fiche de démonstration ' + code);
    await dialog.getByLabel(/code postal/i).fill('97414');
    await expect(dialog.getByLabel(/^commune/i).locator('option:checked')).toHaveText('Entre-Deux');
    if (typeof choice === 'string') {
      const radio = dialog.getByRole('radio', { name: choice, exact: true });
      await radio.focus();
      await page.keyboard.press('Space');
      await expect(radio).toBeChecked();
    } else {
      for (const name of choice) {
        const button = dialog.getByRole('button', { name, exact: true });
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
      }
    }
    const editor = page.waitForRequest(request =>
      new RegExp('^/objects/DEMO-' + code + '-[0-9]+/edit$').test(new URL(request.url()).pathname));
    await dialog.getByRole('button', { name: /^Créer/i }).click();
    await editor;
  });
}

test('ORG is excluded from object creation', async ({ page }) => {
  const dialog = await openCreation(page);
  await expect(dialog.getByRole('radio')).toHaveCount(13);
  await expect(dialog.getByRole('radio', { name: /organisation/i })).toHaveCount(0);
});
