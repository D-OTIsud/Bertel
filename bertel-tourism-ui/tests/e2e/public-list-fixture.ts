import { expect, type Page } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';

// A shared list with invented places, served without any real network call.
const listOrigin = 'https://public-list.supabase.co';
export const templates = ['carnet', 'grille', 'itineraire'] as const;
export type Template = (typeof templates)[number];

const place = (position: number, type: string, name: string, description: string) => ({
  object_id: `SYNTHETIC-${position}`,
  position,
  note_fr: 'Demandez la table près du jardin, le soir la vue est superbe.',
  contacts: { phone: '0262 00 00 00', web: 'https://www.exemple-de-site-avec-un-nom-long.example/accueil' },
  card: { id: `SYNTHETIC-${position}`, name, type, description, image: null, location: { city: 'Saint-Joseph', lat: -21.37, lon: 55.61 } },
});
export const items = [
  place(1, 'HLO', 'Gîte Exemple des Hauts de la Rivière', 'Gîte confortable avec vue sur les montagnes, idéal en famille.'),
  place(2, 'RES', 'La Table Exemple du Village', 'Cuisine créole préparée avec les produits du jardin.'),
  place(3, 'ACT', 'Randonnée Exemple au Volcan', 'Sortie guidée à la demi-journée, départ tôt le matin.'),
];

// A fictitious photo, built here rather than pasted as text so that it surely decodes. One colour
// per quarter; its odd size is what tells it apart from the other images of a printed PDF.
export const photoSize = { width: 397, height: 283 };
export function syntheticPhoto() {
  const { width, height } = photoSize;
  return `data:image/png;base64,${syntheticPng(width, height).toString('base64')}`;
}

export function syntheticPng(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  // Each line starts with PNG's "no filter" byte, left at zero.
  const line = 1 + width * 3;
  const pixels = Buffer.alloc(height * line);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const left = x < width / 2;
      const top = y < height / 2;
      pixels.set([left ? 220 : 20, top ? 40 : 160, left === top ? 30 : 220], y * line + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8); // 8 bits per channel, RGB
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return png;
}

// Off-centre places: a printed map that crops or shifts would move their dots away from their numbers.
export const mapPlaces = [{ lat: -21.02, lon: 55.28 }, { lat: -21.16, lon: 55.74 }, { lat: -21.37, lon: 55.56 }];
// On an origin the page's security policy allows; the route below answers it, so nothing leaves the machine.
const mapStyleUrl = 'https://tiles.openfreemap.org/styles/synthetic-points';
/** White paper with a magenta dot under each place: no tile server, and a picture that can be read back. */
const dotStyle = (places: typeof mapPlaces) => ({
  version: 8,
  sources: {
    places: {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: places.map(({ lat, lon }) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, lat] } })),
      },
    },
  },
  layers: [
    { id: 'paper', type: 'background', paint: { 'background-color': '#ffffff' } },
    { id: 'places', type: 'circle', source: 'places', paint: { 'circle-radius': 6, 'circle-color': '#ff00ff' } },
  ],
});

export async function openPublicList(
  page: Page,
  template: Template = 'carnet',
  image: string | null | ((position: number) => string) = null,
  places: typeof mapPlaces | null = null,
  count = items.length,
  // The public read does not name the organisation today; a test may pretend it does.
  publisher: { name: string } | null = null,
) {
  await page.addInitScript(([origin, style]) => {
    window.__APP_CONFIG__ = {
      NEXT_PUBLIC_ENABLE_DEMO_MODE: 'true',
      NEXT_PUBLIC_SUPABASE_URL: origin!,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-public-key',
      ...(style ? { NEXT_PUBLIC_MAP_STYLE_SATELLITE: style } : {}),
    };
  }, [listOrigin, places ? mapStyleUrl : null]);
  if (places) {
    await page.route(mapStyleUrl, (route) => route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: dotStyle(places) }));
  }
  await page.route(`${listOrigin}/**`, (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (!route.request().url().endsWith('/rpc/get_public_list_by_token')) return route.abort();
    return route.fulfill({
      headers,
      json: {
        ...(publisher ? { publisher } : {}),
        name: 'Week-end en famille', intro_fr: 'Voici quelques idées pour votre séjour.', template, accent: 'teal', lang: 'fr', show_map: places !== null,
        items: Array.from({ length: count }, (_, index) => {
          const item = items[index % items.length]!;
          const id = `SYNTHETIC-${index + 1}`;
          const photo = typeof image === 'function' ? image(index + 1) : image;
          return { ...item, object_id: id, position: index + 1, card: { ...item.card, id, image: photo, location: { ...item.card.location, ...places?.[index] } } };
        }),
      },
    });
  });
  await page.goto('/l/synthetic-token');
  await expect(page.getByRole('heading', { name: 'Week-end en famille' })).toBeVisible();
}
