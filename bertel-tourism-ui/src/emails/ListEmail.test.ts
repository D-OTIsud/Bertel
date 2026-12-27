import { listEmailSubject, renderListEmailHtml, type ListEmailData } from './ListEmail';
import { buildListEmailData, LIST_EMAIL_MAX_PLACES } from './list-email-data';
import { ACCENT_INK } from '@/features/lists/type-meta';

const base: ListEmailData = {
  name: 'Immersion créole & saveurs',
  intro: 'Bonjour, préparez vos papilles !',
  advisorName: 'Delphine Grondin',
  advisorEmail: 'delphine.grondin@otisud.com',
  advisorAvatarUrl: null,
  publicUrl: 'https://sud.reunion.fr/l/tok123',
  accentInk: '#b34b3d',
  lang: 'fr',
  coverUrl: null,
  items: [{
    name: 'Le Manapany', typeLabel: 'Table', city: 'Saint-Joseph', image: 'https://img/x.jpg',
    note: 'Ma table préférée', phone: '+262 262 56 30 30', web: 'http://lemanapany.re/',
  }],
  totalCount: 5,
};

describe('renderListEmailHtml', () => {
  it('renders the CTA to the public url and the item content', () => {
    const html = renderListEmailHtml(base);
    expect(html).toContain('https://sud.reunion.fr/l/tok123');
    expect(html).toContain('Consulter la sélection complète');
    expect(html).toContain('Le Manapany');
    expect(html).toContain('Saint-Joseph');
    expect(html).toContain('Ma table préférée');
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
  });

  it('escapes HTML in dynamic fields (no raw injection)', () => {
    const html = renderListEmailHtml({ ...base, name: '<script>alert(1)</script>' });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('renders public contacts as tel: and normalized web links', () => {
    const html = renderListEmailHtml(base);
    expect(html).toContain('tel:+262262563030');
    expect(html).toContain('href="http://lemanapany.re/"'); // full URL kept as-is
    expect(html).toContain('lemanapany.re'); // short label without protocol
  });

  it('omits the contact line when the item has no public channel', () => {
    const html = renderListEmailHtml({
      ...base,
      items: [{ ...base.items[0], phone: null, web: null }],
    });
    expect(html).not.toContain('tel:');
  });

  it('shows a "+N" line when the full list has more items than embedded', () => {
    const html = renderListEmailHtml(base); // 1 embedded, total 5 → +4
    expect(html).toMatch(/\+\s*4/);
  });

  it('omits the "+N" line when all items are embedded', () => {
    const html = renderListEmailHtml({ ...base, totalCount: 1 });
    expect(html).not.toMatch(/autres? lieux?/);
  });

  it('shows the advisor name as the signature and the e-mail below it', () => {
    const html = renderListEmailHtml(base);
    expect(html).toContain('Delphine Grondin');
    expect(html).toContain('mailto:delphine.grondin@otisud.com');
  });

  it('embeds the advisor avatar image when set', () => {
    const html = renderListEmailHtml({ ...base, advisorAvatarUrl: 'https://cdn/avatars/u1/avatar.jpg?v=9' });
    expect(html).toContain('https://cdn/avatars/u1/avatar.jpg?v=9');
    expect(html).toContain('border-radius:999px');
  });

  it('does not print the e-mail twice when no real name is set (fallback = e-mail)', () => {
    const mail = 'd.philippe@otisud.com';
    const html = renderListEmailHtml({ ...base, advisorName: mail, advisorEmail: mail });
    // e-mail rendu comme identifiant unique, jamais dupliqué en ligne « nom » + ligne « e-mail »
    expect(html.match(new RegExp(mail.replace(/[.]/g, '\\.'), 'g'))?.length).toBe(1);
  });

  it('follows the width of the screen, with a fixed width for Outlook only', () => {
    const html = renderListEmailHtml(base);
    const outlook = /<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g;
    expect(html.match(outlook)?.join('')).toContain('width="640"');
    // Every other table takes the available width, up to 640px.
    const tables = html.replace(outlook, '').match(/<table[^>]*>/g) ?? [];
    expect(tables.length).toBeGreaterThan(2);
    for (const table of tables) expect(table).toContain('width="100%"');
    expect(html.replace(outlook, '')).not.toContain('width:640px;max-width');
  });
});

describe('listEmailSubject', () => {
  it('includes the list name', () => {
    expect(listEmailSubject('Immersion', 'fr')).toContain('Immersion');
    expect(listEmailSubject('Immersion', 'en')).toContain('Immersion');
  });
});

describe('buildListEmailData', () => {
  const places = [1, 2, 3, 4, 5].map((n) => ({
    objectId: `P${n}`, name: n === 2 ? '' : `Lieu ${n}`, type: 'HOT', city: null,
    image: n === 3 ? 'https://img/3.jpg' : null, note: null, phone: null, web: null,
  }));

  it('garde les quatre premiers lieux, le total et les replis de l’envoi', () => {
    const data = buildListEmailData({ name: 'Sélection', intro: null, advisorName: null, advisorEmail: null,
      advisorAvatarUrl: null, publicUrl: 'https://x/l/t', lang: 'fr', accent: 'inconnu', coverUrl: null, places });
    expect(data.items).toHaveLength(LIST_EMAIL_MAX_PLACES);
    expect(data.totalCount).toBe(5);
    expect(data.items[1].name).toBe('P2');
    expect(data.coverUrl).toBe('https://img/3.jpg');
    expect(data.accentInk).toBe(ACCENT_INK.teal);
  });
});
