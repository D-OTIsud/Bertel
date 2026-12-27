import { render, screen } from '@testing-library/react';
import OtiTemplate, { OtiCarnetCard, type OtiPoi } from './OtiTemplate';

const poi: OtiPoi = {
  id: 'fictif-1',
  name: 'Jardin des Hauts',
  typeCode: 'VIS',
  city: 'Le Tampon',
  image: 'https://example.com/jardin.jpg',
  subtitle: null,
  note: null,
  lat: null,
  lon: null,
  phone: null,
  web: null,
};

describe.each(['carnet', 'grille', 'itineraire'] as const)('photos d’une liste (%s, audit 3.11)', (template) => {
  const view = (staticMap: boolean) =>
    render(<OtiTemplate template={template} lang="fr" accent="teal" name="Escapade" items={[poi]} showMap={false} staticMap={staticMap} />);

  it('sont de vraies images décrites, chargées au fil du défilement', () => {
    view(false);
    const photo = screen.getByRole('img', { name: 'Photo : Jardin des Hauts' });
    expect(photo).toHaveAttribute('src', 'https://example.com/jardin.jpg');
    expect(photo).toHaveAttribute('loading', 'lazy');
  });

  it('se chargent tout de suite dans la copie d’impression, masquée jusqu’à l’impression', () => {
    view(true);
    expect(screen.getByRole('img', { name: 'Photo : Jardin des Hauts' })).toHaveAttribute('loading', 'eager');
  });
});

it('charge tout de suite la photo d’une carte imprimée depuis la sélection de l’Explorer', () => {
  render(<OtiCarnetCard poi={poi} index={0} lang="fr" advisorFirst="" />);
  expect(screen.getByRole('img', { name: 'Photo : Jardin des Hauts' })).toHaveAttribute('loading', 'eager');
});
