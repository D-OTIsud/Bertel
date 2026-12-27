import { expect, test, type Page } from '@playwright/test';

// UX-07 — < 768px, `.app-shell` gardait ses deux colonnes de grille
// (`var(--sidebar-w) minmax(0, 1fr)`) alors que la Sidebar est masquée : le
// contenu se plaçait tout seul dans la première colonne, restée à la largeur du rail.
const SIDEBAR_WIDTH = 88;
const MOBILE_WIDTHS = [320, 390, 767];
const TOLERANCE_PX = 2;

async function mainWidth(page: Page): Promise<number> {
  const box = await page.locator('#main-content').boundingBox();
  if (!box) throw new Error('#main-content introuvable');
  return box.width;
}

for (const width of MOBILE_WIDTHS) {
  test(`Explorer : le main egale la largeur d'ecran (+/-${TOLERANCE_PX}px) a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/explorer');
    expect(Math.abs((await mainWidth(page)) - width)).toBeLessThanOrEqual(TOLERANCE_PX);
    const header = page.locator('header').first();
    await expect(header.getByRole('button', { name: 'Créer une fiche' })).toBeVisible();
    const headerSize = await header.evaluate((element) => ({
      client: element.clientWidth,
      scroll: element.scrollWidth,
    }));
    expect(headerSize.scroll).toBeLessThanOrEqual(headerSize.client + TOLERANCE_PX);
    const title = page.getByRole('heading', { name: 'Hotel Basalte & Lagon', exact: true });
    await expect(title).toBeVisible();
    const titleBox = await title.boundingBox();
    expect(titleBox?.height).toBeGreaterThanOrEqual(17);
    const pick = page.getByRole('checkbox', { name: 'Sélectionner Hotel Basalte & Lagon', exact: true });
    const actions = page.getByRole('toolbar', { name: 'Actions de sélection' });
    await expect(actions).toHaveCount(0);
    const cards = page.locator('article.explorer-result-card');
    const order = () => cards.evaluateAll((items) => items.map((item) => item.id));
    const initial = await order();
    expect(initial.indexOf('result-card-HOTRUN0000000001')).toBeGreaterThan(0);
    // Leave room for the first appearance of the dock. A check must not move
    // the card to the top or put a different checkbox under the user's finger.
    await pick.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const before = await pick.boundingBox();
    await pick.check();
    const clear = actions.getByRole('button', { name: 'Vider', exact: true });
    await expect(clear).toBeInViewport({ ratio: 1 });
    expect(await order()).toEqual(initial);
    expect(Math.abs((await pick.boundingBox())!.y - before!.y)).toBeLessThanOrEqual(TOLERANCE_PX);
    if (width <= 390) {
      const create = actions.getByRole('button', { name: 'Créer une liste', exact: true });
      await expect(create).toBeInViewport({ ratio: 1 });
      const dock = await actions.boundingBox();
      expect(dock!.height).toBeLessThanOrEqual(104 + TOLERANCE_PX);
      const secondaryRow = (await clear.boundingBox())!.y;
      expect((await create.boundingBox())!.y + 44).toBeLessThanOrEqual(secondaryRow);
      for (const name of ['Imprimer', 'Excel', 'E-mails', 'Vider']) {
        const action = actions.getByRole('button', { name, exact: true });
        await expect(action).toBeInViewport({ ratio: 1 });
        const box = await action.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(Math.abs(box!.y - secondaryRow)).toBeLessThanOrEqual(TOLERANCE_PX);
        expect(await action.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
      await expect(actions.locator('button[tabindex="0"]')).toHaveCount(1);
      await create.focus();
      await page.keyboard.press('ArrowRight');
      await expect(actions.getByRole('button', { name: 'Imprimer', exact: true })).toBeFocused();
    }
    const last = cards.last().getByRole('checkbox');
    await last.scrollIntoViewIfNeeded();
    await last.check();
    await expect(last).toBeChecked();
    await expect(last).toBeInViewport({ ratio: 1 });
    expect(await order()).toEqual(initial);
    await clear.click();
    await expect(pick).not.toBeChecked();
    await expect(last).not.toBeChecked();
    await expect(actions).toHaveCount(0);
    // At the lower edge, the newly opened dock may cover a previously visible
    // checkbox. The list should scroll only far enough to reveal that checkbox.
    const edge = cards.nth(-3).getByRole('checkbox');
    await edge.evaluate((node) => {
      node.scrollIntoView({ block: 'end', behavior: 'instant' });
      node.closest('.overflow-y-auto')!.scrollTop += 20;
    });
    await expect(edge).toBeInViewport({ ratio: 1 });
    const target = (await edge.boundingBox())!;
    await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
    await expect(edge).toBeChecked();
    await expect(edge).toBeInViewport({ ratio: 1 });
    expect(await order()).toEqual(initial);
    const revealed = await edge.boundingBox();
    const gap = (await actions.boundingBox())!.y - (revealed!.y + revealed!.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(32);
  });
}

// Second module (pas seulement Explorer) : le blocage de grille était global au shell,
// pas propre à une page — la régression doit le couvrir sur le CRM aussi.
test("CRM : le main egale la largeur d'ecran (+/-2px) a 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/crm');
  expect(Math.abs((await mainWidth(page)) - 390)).toBeLessThanOrEqual(TOLERANCE_PX);
});

for (const width of [320, 375]) {
  test(`Aide, Tableau de bord et CRM restent dans le viewport à ${width}px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 812 });
    for (const [route, heading] of [['/aide', 'Aide'], ['/dashboard', 'Tableau de bord'], ['/crm', 'CRM']]) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { level: 1, name: heading })).toHaveCount(1);
      const workspace = page.locator('#main-content');
      await expect.poll(() => workspace.evaluate((element) => element.scrollWidth <= element.clientWidth), { message: route }).toBe(true);
    }

    const navigation = page.getByRole('navigation', { name: 'Vues CRM' });
    for (const name of [/Acteurs/, /Tâches et relances/, /Historique/]) {
      await expect(navigation.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    }
    const directory = page.getByRole('list', { name: 'Annuaire des acteurs' });
    await expect(directory.getByRole('button').first()).toBeVisible();
    expect(await directory.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(page.getByRole('button', { name: 'Nouvel acteur', exact: true })).toHaveCount(1);
    const filters = page.getByRole('button', { name: 'Filtres', exact: true });
    await filters.click();
    await page.getByLabel('Sujet', { exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(filters).toBeFocused();
    await expect(filters).toHaveAttribute('aria-expanded', 'false');
  });
}

test("CRM s'hydrate sur accès direct et rechargement", async ({ page }) => {
  const issues: string[] = [];
  const capture = (message: string) => {
    if (/hydrat|Minified React error #(418|423|425)/i.test(message)) issues.push(message);
  };
  page.on('pageerror', (error) => capture(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') capture(message.text());
  });
  for (const visit of [() => page.goto('/crm', { waitUntil: 'domcontentloaded' }), () => page.reload({ waitUntil: 'domcontentloaded' })]) {
    const response = await visit();
    const html = await response?.text();
    expect(html).toContain('class="crm-loading-skeleton"');
    expect(html).not.toContain('class="pill-mini crm-readonly-pill"');
    await expect(page.getByRole('table', { name: 'Annuaire des acteurs' })).toBeVisible();
  }
  expect(issues).toEqual([]);
});

test("Explorer : le main egale largeur - rail (88px) au seuil bureau 768px", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 844 });
  await page.goto('/explorer');
  expect(Math.abs((await mainWidth(page)) - (768 - SIDEBAR_WIDTH))).toBeLessThanOrEqual(TOLERANCE_PX);
});

// UX-01 — sous 768px la Sidebar (seule à porter Profil/Notifications) est masquée ;
// le tiroir de navigation mobile doit offrir les deux mêmes points d'accès.
test('la navigation mobile ouvre Notifications puis Profil sans laisser deux tiroirs empilés', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/explorer');

  await page.getByRole('button', { name: 'Ouvrir la navigation' }).click();
  const nav = page.getByRole('dialog', { name: 'Navigation' });
  await expect(nav).toBeVisible();

  await nav.getByRole('button', { name: /Notifications/ }).click();
  await expect(nav).toBeHidden();
  const notifications = page.getByRole('dialog', { name: 'Notifications' });
  await expect(notifications).toBeVisible();
  await notifications.getByRole('button', { name: 'Fermer les notifications' }).click();
  await expect(notifications).toBeHidden();

  await page.getByRole('button', { name: 'Ouvrir la navigation' }).click();
  await expect(nav).toBeVisible();
  await nav.getByRole('button', { name: 'Profil' }).click();
  await expect(nav).toBeHidden();
  const profile = page.getByRole('dialog', { name: 'Mon espace' });
  await expect(profile).toBeVisible();
});

// Hydratation — `explorer-references` est une query persistée (meta.persist,
// Providers.tsx) : une fois écrite en cache par un premier chargement, un
// RECHARGEMENT peut la restaurer avant le premier rendu client, alors que le
// HTML serveur ne l'a jamais portée. On laisse le premier chargement écrire le
// cache avant de recharger. Les erreurs des DEUX chargements sont conservées.
test("aucun désaccord d'hydratation au chargement ni après restauration des références", async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/explorer');
  await expect(page.getByRole('button', { name: 'Section Labels et classements' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const stored = localStorage.getItem('bertel-rq-cache');
    if (!stored) return false;
    const cache = JSON.parse(stored);
    return cache.clientState?.queries?.some(
      (query: { queryKey: unknown[] }) => query.queryKey[0] === 'explorer-references',
    ) === true;
  })).toBe(true);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Section Labels et classements' })).toBeVisible();

  const hydrationIssues = [...consoleErrors, ...pageErrors].filter(
    (message) => /hydrat/i.test(message) || /did not match/i.test(message),
  );
  expect(hydrationIssues).toEqual([]);
});

// Le mode compact s'applique jusqu'à 1180px ; vérifier le premier pixel du bureau.
for (const width of [1181, 1280]) {
  test(`les commandes carte ne se chevauchent pas en mode « Liste et carte » à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/explorer');
    await page.getByRole('button', { name: 'Liste et carte', exact: true }).click();
    const tools = page.getByRole('toolbar', { name: 'Outils carte' });
    const background = page.getByRole('group', { name: 'Fond de carte' });
    await expect(tools).toBeVisible();
    await expect(background).toBeVisible();
    const a = await tools.boundingBox();
    const b = await background.boundingBox();
    if (!a || !b) throw new Error('Commandes carte sans dimensions');
    const horizontalOverlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const verticalOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    expect(horizontalOverlap <= 0 || verticalOverlap <= 0).toBe(true);
    const title = page.getByRole('heading', { name: 'Hotel Basalte & Lagon', exact: true });
    await expect(title).toBeVisible();
    expect((await title.boundingBox())?.height).toBeGreaterThanOrEqual(17);
  });
}
