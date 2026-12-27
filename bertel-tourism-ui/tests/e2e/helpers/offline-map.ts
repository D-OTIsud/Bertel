import type { Page } from '@playwright/test';

/** A local, deterministic map style keeps map checks independent of tile services. */
export async function routeOfflineMap(page: Page, origin: string): Promise<void> {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.pathname.includes('/styles/') || url.pathname.endsWith('/style.json')) {
      return route.fulfill({ json: {
        version: 8, sources: {},
        layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e4ece6' } }],
      } });
    }
    if (route.request().resourceType() === 'image') {
      return route.fulfill({ contentType: 'image/svg+xml', body:
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#d5e3dd"/></svg>' });
    }
    return route.abort();
  });
}
