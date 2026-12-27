/**
 * Une liste est signée par son organisme ou par personne (audit 3.11) : deux organismes fictifs et
 * une identité absente, sur la page, le courriel, l'aperçu et le pied imprimé.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import { listEmailSubject, renderListEmailHtml, type ListEmailData } from '@/emails/ListEmail';
import ChannelFrame from './ChannelFrame';
import OtiTemplate, { type OtiPoi } from './OtiTemplate';
import { parsePublisher, printFooterRule, signingPublisher, type ListPublisher } from './list-publisher';

const poi: OtiPoi = {
  id: 'fictif-1', name: 'Jardin Fictif', typeCode: 'VIS', city: 'Bourg Fictif', image: null,
  subtitle: null, note: null, lat: null, lon: null, phone: null, web: null,
};

const orgA: ListPublisher = { name: 'Office des Deux Rivières', website: 'https://deux-rivieres.example', region: 'Vallée des Deux Rivières' };
const orgB: ListPublisher = { name: 'Comptoir du Littoral', website: null, region: null };

// Rien de ce qui désigne un organisme précis, une région ou une année écrite d'avance.
const FOREIGN = /OTi|sud\.reunion|Réunion|île intense|du Sud|© 2026/;

const emailData: ListEmailData = {
  name: 'Escapade', intro: 'Bonne visite.', advisorName: 'Camille Fictive', advisorEmail: 'camille@exemple.example',
  advisorAvatarUrl: null, publisher: null, publicUrl: 'https://liste.example/l/jeton', accentInk: '#006883',
  lang: 'fr', coverUrl: null, items: [], totalCount: 0,
};

beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2031-05-04T08:00:00Z')));
afterEach(() => jest.useRealTimers());

describe.each([['organisme A', orgA], ['organisme B', orgB], ['identité absente', null]] as const)('%s', (_, publisher) => {
  const signed = publisher ? [publisher.name, publisher.region, publisher.website?.replace('https://', '')].filter((v): v is string => Boolean(v)) : [];

  it('signe la page partagée de sa propre identité seulement', () => {
    for (const lang of ['fr', 'en'] as const) {
      const { container, unmount } = render(
        <OtiTemplate template="itineraire" lang={lang} accent="teal" name="Escapade" intro="Bonne visite." items={[poi]} showMap={false} publisher={publisher} publicMobile />,
      );
      const text = container.textContent ?? '';
      expect(text).not.toMatch(FOREIGN);
      expect(text).not.toContain('Vous recevez ce message');
      if (publisher) {
        expect(text).toContain(publisher.name);
        expect(text).toContain(`© 2031 ${publisher.name}`);
      } else {
        expect(text).not.toContain('©');
      }
      unmount();
    }
  });

  it('signe le courriel de sa propre identité seulement', () => {
    const html = renderListEmailHtml({ ...emailData, publisher });
    expect(html).not.toMatch(FOREIGN);
    for (const value of signed) expect(html).toContain(value);
    if (!publisher) expect(html).not.toContain('·');
  });

  it.each(['email', 'pdf', 'web'] as const)('habille l’aperçu %s sans identité d’emprunt', (channel) => {
    const { container } = render(
      <ChannelFrame channel={channel} name="Escapade" lang="fr" shareUrl={null} publisher={publisher}>contenu</ChannelFrame>,
    );
    expect(container.textContent).not.toMatch(FOREIGN);
    if (publisher && channel !== 'web') expect(container.textContent).toContain(publisher.name);
  });

  it('numérote les pages imprimées à son nom seulement', () => {
    const rule = printFooterRule(publisher);
    if (publisher) expect(rule).toContain(`"${publisher.name} · " counter(page)`);
    else expect(rule).toBeNull();
  });
});

it('garde un sujet de courriel sans région', () => {
  expect(listEmailSubject('Escapade', 'fr')).toBe('Votre sélection : Escapade');
  expect(listEmailSubject('Escapade', 'en')).toBe('Your handpicked selection: Escapade');
});

it('ne signe que les listes de l’organisme connecté', () => {
  const org = { orgId: 'ORG-A', orgName: 'Office des Deux Rivières' };
  expect(signingPublisher('ORG-A', org)).toEqual({ name: 'Office des Deux Rivières', website: null, region: null });
  expect(signingPublisher('ORG-B', org)).toBeNull();
  expect(signingPublisher(null, org)).toBeNull();
  expect(signingPublisher('ORG-A', { orgId: 'ORG-A', orgName: '  ' })).toBeNull();
});

it('lit une identité publique sans identifiant et refuse un site non web', () => {
  expect(parsePublisher({ name: ' Comptoir ', website: 'javascript:alert(1)', org_object_id: 'ORG-SECRET' }))
    .toEqual({ name: 'Comptoir', website: null, region: null });
  expect(parsePublisher({ name: '' })).toBeNull();
  expect(parsePublisher(undefined)).toBeNull();
});

// Les fiches saisissent souvent un site sans « https:// ».
it('accepte un site écrit sans protocole et refuse les autres schémas', () => {
  const website = (value: string) => parsePublisher({ name: 'Comptoir', website: value })?.website;
  expect(website('deux-rivieres.example/accueil')).toBe('https://deux-rivieres.example/accueil');
  for (const value of ['mailto:contact@deux-rivieres.example', 'data:text/html,x', 'ftp://deux-rivieres.example', 'sans domaine']) {
    expect(website(value)).toBeNull();
  }
});

it('échappe le nom dans la règle d’impression', () => {
  expect(printFooterRule({ name: 'A "B" \\ </style>', website: null, region: null }))
    .not.toMatch(/"B"|<\//);
});

it('laisse la règle d’impression par défaut sans nom d’organisme', () => {
  expect(readFileSync(path.join(__dirname, 'oti-template.css'), 'utf8')).not.toMatch(/content:[^;]*OTi/);
});
