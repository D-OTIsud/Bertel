import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockDashboardData } from '../../src/data/mock-dashboard';
import type { DashboardCrmActivity, DashboardTeamActivity } from '../../src/types/dashboard';

test.skip(process.env.PLAYWRIGHT_AUTH_SSR !== '1', 'node scripts/run-e2e.mjs --isolated-ssr');
test.use({ contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block', timezoneId: 'Indian/Reunion' });

// Twelve Mondays and a quiet team's real-world scale: zero to two days of editing a week.
const weeks = [2, 1, 0, 1, 1, 2, 0, 1, 2, 1, 1, 2].map((days, index) => ({
  week_start: new Date(Date.UTC(2026, 8, 14 + index * 7)).toISOString().slice(0, 10),
  editor_days: days, created: days === 2 ? 1 : 0, editors: days ? 1 : 0, objects_touched: days * 3,
}));
const team: DashboardTeamActivity = {
  weeks,
  contributors: [{
    user_id: 'synthetic', display_name: 'Camille Exemple', active_days: 14, objects_touched: 42, bulk_days: 0,
    first_at: '2026-09-14T12:00:00Z', last_at: '2026-12-01T12:00:00Z',
  }],
};
const crm: DashboardCrmActivity = {
  open_by_age: [{ bucket: 'lt_30d', count: 16 }, { bucket: 'd30_90', count: 7 },
    { bucket: 'd90_1y', count: 0 }, { bucket: 'gt_1y', count: 84 }],
  open_by_topic: [{ code: 'info', name: 'Renseignements touristiques', count: 107, oldest: '2024-09-12' }],
  monthly_flow: [21, 28, 16, 15, 12, 13, 14, 17, 26, 19, 20, 15].map((created, index) => ({
    month: new Date(Date.UTC(2026, index, 1)).toISOString().slice(0, 10), created, resolved: created - 2,
  })),
  net: { avg_days: 4.2, count: 187 },
};

// Demo mode intentionally has no history. Fulfil the API contract entirely inside this
// fresh browser context so the dashboard renders its usual queries, widgets and styles.
async function openDashboard(page: Page) {
  const base = new URL(test.info().project.use.baseURL!);
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password) {
    throw new Error('Loopback SSR fixture required');
  }
  const user = { id: '00000000-0000-4000-8000-000000000001', email: 'dashboard@example.invalid',
    app_metadata: { role: 'tourism_agent' }, user_metadata: { full_name: 'Test Exemple' } };
  await page.addInitScript((user) => {
    // Supabase names the session after the first hostname segment of the loopback server.
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'synthetic', refresh_token: 'synthetic', expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    }));
  }, user);
  const results: Record<string, unknown> = {
    get_public_branding: null, get_app_branding: { primaryColor: '#734245' }, list_pending_changes: [], list_my_notifications: [],
    get_visitor_completion_model: { model_version: 'visitor-completion-v3', as_of: '2026-12-05' },
    current_user_test_realm: true, current_user_can_edit_objects: true, user_can_create_object: true,
    current_user_active_org: [{ org_id: 'SYNTHETIC', org_name: 'Office Exemple' }],
    current_user_admin_rank: null, current_user_admin_role_code: null,
    thesaurus_generation: 1, thesaurus_reference_snapshot: { meta: { vocabulary_release: 1 }, refCodeByDomain: {}, tables: {} },
    get_dashboard_scorecards: mockDashboardData.scorecards, get_dashboard_type_breakdown: mockDashboardData.typeBreakdown,
    get_dashboard_actualisation: mockDashboardData.actualisation, get_dashboard_completeness: mockDashboardData.completeness,
    get_dashboard_crm_open: { open_interactions: 107, open_tasks: 0, total: 107, recent_interactions: 16, backlog_interactions: 91 },
    get_dashboard_team_activity: team, get_dashboard_crm_activity: crm,
  };
  await page.routeWebSocket(url => url.host !== base.host || url.pathname.startsWith('/realtime/'), socket => socket.close());
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base.origin) return route.abort();
    if (request.method() === 'GET' && !/^\/(api|auth|rest|realtime)\//.test(url.pathname)) return route.continue();
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (url.pathname === '/rest/v1/app_user_profile') return route.fulfill({ json: [
      { id: user.id, role: user.app_metadata.role, display_name: user.user_metadata.full_name, preferences: {} },
    ] });
    const rpc = url.pathname.replace('/rest/v1/rpc/', '');
    if (rpc === 'get_metric_snapshot_series_with_bounds') {
      const metric = request.postDataJSON().p_metric_key;
      const values = metric === 'crm_backlog' ? [111, 110, 108, 111, 104, 108, 109, 111, 113, 109, 105, 107]
        : metric === 'classified_count' ? [360, 360, 360, 361, 360, 360, 360, 360, 360, 361, 361, 361]
        : [97.6, 97.7, 97.7, 97.8, 97.6, 97.8, 97.8, 97.7, 97.8, 97.6, 97.7, 97.8];
      return route.fulfill({ json: {
        first_snapshot_date: weeks[0].week_start, last_snapshot_date: '2026-12-05',
        points: weeks.map(({ week_start }, i) => ({ bucket: week_start, value: values[i], denominator: null })),
      } });
    }
    if (Object.hasOwn(results, rpc)) return route.fulfill({ json: results[rpc] });
    return route.abort();
  });
  await page.goto('/dashboard');
  await expect(page.locator('.timeseries-chart')).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => document.fonts.ready);
}

// Measure *rendered* SVG text. A 12px computed font in a 900-unit viewBox can
// otherwise pass while being scaled down to barely 4px on a phone.
async function checkAxes(chart: Locator, dates: string[], scale: string[]) {
  await expect(chart).toBeVisible();
  await expect(chart.locator(':scope > text')).toHaveText(dates);
  await expect(chart.locator('g text')).toHaveText(scale);
  const problems = await chart.evaluate(svg => {
    const bounds = svg.getBoundingClientRect();
    const labels = Array.from(svg.querySelectorAll('text'));
    return labels.flatMap((label, index) => {
      const box = label.getBoundingClientRect();
      const fontSize = parseFloat(getComputedStyle(label).fontSize) * (label.getScreenCTM()?.a ?? 0);
      if (fontSize < 11.9) return [`${label.textContent} at ${fontSize}px`];
      if (box.left < bounds.left - 1 || box.right > bounds.right + 1 ||
          box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1) return [`clipped: ${label.textContent}`];
      return labels.slice(index + 1).flatMap(other => {
        const next = other.getBoundingClientRect();
        return box.left < next.right && box.right > next.left && box.top < next.bottom && box.bottom > next.top
          ? [`overlap: ${label.textContent} and ${other.textContent}`] : [];
      });
    });
  });
  expect(problems).toEqual([]);
}

async function checkNoOverflow(page: Page) {
  const regions = page.locator([
    '.dashboard-main', '.dashboard-panel', '.kpi-panel', '.actualisation-table-wrap', '.type-cell-btn',
    '.below-item__name', '.contributors', '.chart-legend', '.crm-backlog__topicname',
  ].join(','));
  expect(await regions.evaluateAll(nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1)
    .map(n => [n.className, n.scrollWidth, n.clientWidth]))).toEqual([]);
}

async function checkBars(chart: Locator, labels: string[]) {
  await expect(chart.locator('rect')).toHaveCount(24);
  const legend = chart.locator('..').getByRole('list', { name: 'Légende' });
  await expect(legend.getByRole('listitem')).toHaveText(labels);
  const swatches = await legend.locator('span').evaluateAll(nodes => nodes.map(n => getComputedStyle(n).backgroundColor));
  const bars = await chart.locator('rect').evaluateAll(nodes => nodes.slice(0, 2).map(n => getComputedStyle(n).fill));
  expect(new Set(swatches).size).toBe(2);
  expect(swatches).toEqual(bars);
}

// The filter sidebar reappears just above 900px, leaving less room than on a tablet.
for (const width of [320, 390, 820, 901, 1707]) {
  test(`Dashboard charts at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await openDashboard(page);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()))
      .toBe('#734245');
    const weeklyDates = ['14 sept.', '19 oct.', '30 nov.'];
    const line = page.locator('.timeseries-chart');
    await checkAxes(line, weeklyDates, ['97,6 %', '97,7 %', '97,8 %']);
    await expect(page.locator('.timeseries-value strong')).toHaveText('97,8 %');
    await expect(page.getByText('L’échelle verticale ne part pas de zéro.')).toBeVisible();
    expect(await line.locator('polyline').evaluate(poly => (poly as SVGPolylineElement).points.length)).toBe(12);
    await page.locator('.below-toggle').first().click();
    await expect(page.locator('.below-item__name').first()).toBeVisible();
    await expect(page.locator('.actualisation-table-wrap')).toHaveCount(2);
    for (const table of await page.locator('.actualisation-table').all()) {
      await expect(table.locator('thead')).toHaveCSS('display', width === 1707 ? 'table-header-group' : 'none');
      if (width !== 1707) {
        const cell = table.locator('tbody tr:first-child td:nth-child(2)');
        expect(await cell.evaluate(td => getComputedStyle(td, '::before').content)).toBe(`"${await cell.getAttribute('data-label')}"`);
      }
    }
    await checkNoOverflow(page);
    await page.getByRole('button', { name: 'Avec classification' }).click();
    await checkAxes(line, weeklyDates, ['360', '361']);
    await page.getByRole('tab', { name: 'Activité équipe' }).click();
    await expect(page.locator('.timeseries-value strong')).toHaveText('107');
    await checkAxes(line, weeklyDates, ['100', '106', '111', '117']);
    const activity = page.getByRole('img', { name: /Jours de saisie/ });
    await checkAxes(activity, weeklyDates, ['0', '1', '2']);
    await checkBars(activity, ['Jours de saisie', 'Fiches créées']);
    const heights = await activity.locator('rect').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().height));
    expect(heights[0]).toBeGreaterThan(0);
    expect(heights[0] / heights[2]).toBeCloseTo(2);
    expect(heights[4]).toBe(0);
    const flow = page.getByRole('img', { name: /Demandes créées et traitées/ });
    await checkAxes(flow, ['janv. 26', 'juin 26', 'déc. 26'], ['0', '9', '19', '28']);
    await checkBars(flow, ['Créées', 'Traitées']);
    await expect(page.getByRole('heading', { name: '84 demandes attendent depuis plus d’un an' })).toBeVisible();
    const old = page.locator('.crm-backlog__track i').last();
    await expect(old).toBeVisible();
    await expect(old).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.locator('.contributors__span')).toHaveText('14 sept. → 1 déc.');
    await checkNoOverflow(page);
    expect(errors).toEqual([]);
  });
}
