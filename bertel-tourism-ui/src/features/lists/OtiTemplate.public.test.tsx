import { render, screen, fireEvent } from '@testing-library/react';
import OtiTemplate, { type OtiPoi } from './OtiTemplate';

const first = 'Arrivez à l’ouverture avec M. Payet pour entendre le chant des oiseaux.';
const longNote = `${first} Poursuivez ensuite vers le belvédère, prenez le temps d’observer les fougères et gardez une petite laine.`;

const poi: OtiPoi = {
  id: 'fictif-1',
  name: 'Jardin des Hauts',
  typeCode: 'VIS',
  city: 'Le Tampon',
  image: null,
  subtitle: null,
  note: longNote,
  lat: -21.2,
  lon: 55.5,
  phone: '00 00 00 00 00',
  web: 'https://jardin.example',
};

function view(props: Partial<React.ComponentProps<typeof OtiTemplate>> = {}) {
  return render(
    <OtiTemplate template="carnet" lang="fr" accent="teal" name="Une journée au jardin" items={[poi]} showMap={false} publicMobile {...props} />,
  );
}

describe.each(['carnet', 'grille', 'itineraire'] as const)('OtiTemplate public (%s)', (template) => {
  it('renders one card with its number, city and real links', () => {
    const { container } = view({ template });
    expect(container.querySelectorAll('.oti-pcard')).toHaveLength(1);
    expect(container.querySelector('.oti-pcard--img')).toBeNull();
    expect(container.querySelector('.oti')).toHaveClass(`oti--${template}`);
    expect(container.querySelector('.oti-m-step')?.textContent).toBe(template === 'itineraire' ? 'Étape 1' : '1');
    expect(container.querySelector('.oti-m-meta')).toHaveTextContent('· Le Tampon');
    expect(screen.getByRole('link', { name: 'Voir sur la carte' })).toHaveAttribute('href', 'https://maps.google.com/?q=-21.2,55.5');
    expect(screen.getByRole('link', { name: '00 00 00 00 00' })).toHaveAttribute('href', 'tel:0000000000');
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('folds and unfolds a long note while keeping the whole text in the DOM', () => {
    const { container } = view({ template });
    const text = container.querySelector('.oti-note__text');
    expect(text?.textContent).toBe(longNote);
    expect(container.querySelector('.oti-note__rest')?.textContent).toBe(longNote.slice(first.length));

    const button = screen.getByRole('button', { name: 'Lire tout le conseil' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(screen.getByRole('button', { name: 'Réduire le conseil' })).toHaveAttribute('aria-expanded', 'true');
    expect(text).toHaveClass('is-open');
  });

  it('leaves non-public renderings without mobile markup', () => {
    const { container } = view({ template, publicMobile: false });
    expect(container.querySelector('.oti--public, .oti-pcard, .oti-m, .oti-cbtn--map')).toBeNull();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(longNote)).toBeInTheDocument();
  });
});

describe('OtiTemplate public', () => {
  it.each([
    ['carnet', 'fr', '1 lieu', '2 lieux'],
    ['grille', 'fr', '1 lieu', '2 lieux'],
    ['itineraire', 'fr', '1 étape', '2 étapes'],
    ['carnet', 'en', '1 place', '2 places'],
    ['grille', 'en', '1 place', '2 places'],
    ['itineraire', 'en', '1 stop', '2 stops'],
  ] as const)('counts items on mobile (%s, %s)', (template, lang, one, two) => {
    const count = (items: OtiPoi[]) => {
      const { container, unmount } = view({ template, lang, items });
      const text = container.querySelector('.oti-secthead__count')?.textContent;
      unmount();
      return text;
    };
    expect(count([poi])).toBe(one);
    expect(count([poi, { ...poi, id: 'fictif-2' }])).toBe(two);
  });

  it('compte des lieux, pas des étapes, à l’impression d’une sélection qui n’est pas un parcours', () => {
    const { container } = view({ publicMobile: false, items: [poi, { ...poi, id: 'fictif-2' }] });
    expect(container.querySelector('.oti-secthead__count')).toHaveTextContent('2 lieux');
  });

  it('uses English labels', () => {
    const { container } = view({ lang: 'en', template: 'itineraire' });
    expect(container.querySelector('.oti-m-step')?.textContent).toBe('Stop 1');
    fireEvent.click(screen.getByRole('button', { name: 'Read the full tip' }));
    expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();
  });

  it('shows a short note whole and invents no contact', () => {
    view({ items: [{ ...poi, note: 'Venez tôt.', lat: null, lon: null, phone: null, web: null }] });
    expect(screen.getByText('Venez tôt.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('marks cards with a photo and never interprets HTML', () => {
    const note = '<img src=x onerror=alert(1)>';
    const { container } = view({ items: [{ ...poi, image: 'https://photo.example/a.jpg', note }] });
    expect(container.querySelector('.oti-pcard--img')).not.toBeNull();
    expect(screen.getByText(note)).toBeInTheDocument();
    // Les seules images sont les photos du lieu (fond et carte) : la note n'en crée aucune.
    const sources = [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));
    expect(new Set(sources)).toEqual(new Set(['https://photo.example/a.jpg']));
  });
});
