import { generateMetadata } from './layout';
import { readPublicListPreview } from '@/lib/public-list-preview.server';

jest.mock('@/lib/public-list-preview.server', () => ({ readPublicListPreview: jest.fn() }));

const preview = readPublicListPreview as jest.MockedFunction<typeof readPublicListPreview>;
const params = Promise.resolve({ token: 'tok-1' });

describe('lien partagé — titre et aperçu (audit 3.11)', () => {
  it.each(['Office des Deux Rivières', 'Comptoir du Littoral'])('nomme la liste, sa couverture et son organisme (%s)', async (name) => {
    preview.mockResolvedValue({ name: 'Escapade', coverUrl: 'https://example.com/cover.jpg', publisher: { name, website: null, region: null } });
    const metadata = await generateMetadata({ params });
    expect(metadata.title).toEqual({ absolute: `Escapade · ${name}` });
    expect(metadata.openGraph).toMatchObject({ siteName: name, images: [{ url: 'https://example.com/cover.jpg' }] });
    expect(preview).toHaveBeenCalledWith('tok-1');
  });

  it.each([
    ['organisme inconnu', { name: 'Escapade', coverUrl: null, publisher: null }, 'Escapade'],
    ['lien indisponible', null, 'Sélection de lieux'],
  ])('reste neutre : %s', async (_, list, title) => {
    preview.mockResolvedValue(list);
    const metadata = await generateMetadata({ params });
    expect(metadata.title).toEqual({ absolute: title });
    expect(metadata.openGraph).not.toHaveProperty('siteName');
    expect(metadata.openGraph).not.toHaveProperty('images');
    expect(JSON.stringify(metadata)).not.toMatch(/OTi/);
  });
});
