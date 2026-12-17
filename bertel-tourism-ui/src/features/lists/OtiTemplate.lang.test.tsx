import { render } from '@testing-library/react';
import OtiTemplate, { itemsToOtiPois } from './OtiTemplate';

describe('OtiTemplate — lang attribute', () => {
  it('exposes lang="fr" on the root for the French template', () => {
    const { container } = render(
      <OtiTemplate template="carnet" lang="fr" accent="teal" name="Sélection test" items={[]} showMap={false} />,
    );
    expect(container.querySelector('.oti')).toHaveAttribute('lang', 'fr');
  });

  it('exposes lang="en" on the root for the English template', () => {
    const { container } = render(
      <OtiTemplate template="carnet" lang="en" accent="teal" name="Test list" items={[]} showMap={false} />,
    );
    expect(container.querySelector('.oti')).toHaveAttribute('lang', 'en');
  });
});

const codes = ['SPU', 'PNA', 'PSV', 'VIL', 'SPU', 'COM', 'XYZ'];
const cards = codes.map((type, position) => ({
  objectId: 'item-' + position, position, noteFr: null, noteEn: null, phone: null, web: null,
  card: { id: 'item-' + position, name: 'Adresse ' + position, type, image: null, city: null, description: null, raw: {} },
}));

describe.each(['fr', 'en'] as const)('Liste bilingue %s', (lang) => {
  const labels = lang === 'fr'
    ? ['Service public', 'Nature', 'Service touristique', 'Ville ou village', 'Service public', 'Commerce', 'XYZ']
    : ['Public service', 'Nature', 'Tourism service', 'Town or village', 'Public service', 'Shop', 'XYZ'];
  it.each(['carnet', 'grille', 'itineraire'] as const)('garde les catégories par fiche et dans le résumé du modèle %s', (template) => {
    const { container, rerender } = render(
      <OtiTemplate internalServiceLabels template={template} lang={lang} accent="teal" name="Découvertes"
        items={itemsToOtiPois(cards, lang)} showMap={false} narrow staticMap />,
    );
    const text = (selector: string) => Array.from(container.querySelectorAll(selector), el => el.textContent);
    expect(text('.oti-poi__title')).toEqual(cards.map(item => item.card.name));
    expect(text('.oti-eyebrow')).toEqual(labels.map(label => label.toUpperCase()));
    expect(text('.oti-chip')).toEqual(template === 'grille' ? labels : []);
    expect(text('.oti-hero__meta .mi')[1]).toBe([...new Set(labels)].join(' · '));
    expect(container.querySelector('.oti-eyebrow.hue-gold .lucide-building-2')).toBeInTheDocument();
    rerender(
      <OtiTemplate template={template} lang={lang} accent="teal" name="Découvertes"
        items={itemsToOtiPois(cards, lang)} showMap={false} narrow staticMap />,
    );
    expect(text('.oti-eyebrow')).toEqual(['NATURE', 'NATURE', 'PSV', 'VIL', 'NATURE', labels[5].toUpperCase(), 'XYZ']);
    expect(container.querySelector('.oti-eyebrow.hue-gold .lucide-tree-pine')).toBeInTheDocument();
  });
});
