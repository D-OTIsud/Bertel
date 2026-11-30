import { fireEvent, render, screen } from '@testing-library/react';
import { MapLegend } from './MapLegend';
import { defaultMarkerStyles } from '../../config/map-markers';

// JSDOM does not implement popovers or interest invokers. Keep browser polyfills
// out of these DOM-contract tests; native interaction is checked in a browser.
jest.mock('interestfor', () => ({}), { virtual: true });
jest.mock('@oddbird/popover-polyfill', () => ({}), { virtual: true });

function popoverEvent(type: 'beforetoggle' | 'toggle', newState: 'open' | 'closed') {
  const event = new Event(type);
  Object.defineProperty(event, 'newState', { value: newState });
  return event;
}

describe('MapLegend', () => {
  it('décode les 7 familles d’archétype', () => {
    render(<MapLegend />);
    for (const label of [
      'Hébergement',
      'Restauration',
      'Activité',
      'Itinéraire',
      'Site & visite',
      'Service',
      'Événement',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('porte un libellé accessible de légende', () => {
    render(<MapLegend />);
    expect(screen.getByRole('tooltip', { name: 'Légende des types' })).toBeInTheDocument();
  });

  it('présente un bouton replié qui révèle la même légende au survol et à l’activation', () => {
    render(<MapLegend />);
    const trigger = screen.getByRole('button', { name: /légende/i });
    const legend = screen.getByRole('tooltip', { name: 'Légende des types' });

    expect(trigger).toHaveAttribute('type', 'button');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('interestfor', legend.id);
    expect(trigger).toHaveAttribute('popovertarget', legend.id);
    // Hover may have opened the panel already: activation must show, not toggle.
    expect(trigger).toHaveAttribute('popovertargetaction', 'show');
    expect(legend).toHaveAttribute('popover', 'hint');
  });

  it('synchronise l’état annoncé avec les ouvertures et fermetures du popover', () => {
    render(<MapLegend />);
    const trigger = screen.getByRole('button', { name: /légende/i });
    const legend = screen.getByRole('tooltip', { name: 'Légende des types' });

    fireEvent(legend, popoverEvent('toggle', 'open'));
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    // A native close can come from Escape or a click outside, without a button click.
    fireEvent(legend, popoverEvent('toggle', 'closed'));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('préserve la fermeture native au clic extérieur quand hint n’est pas pris en charge', () => {
    render(<MapLegend />);
    const legend = screen.getByRole('tooltip', { name: 'Légende des types' });
    Object.defineProperty(legend, 'popover', { value: 'manual', configurable: true });

    fireEvent(legend, popoverEvent('beforetoggle', 'open'));

    expect(legend).toHaveAttribute('popover', 'auto');
  });

  it('conserve hint dans les navigateurs qui le prennent en charge', () => {
    render(<MapLegend />);
    const legend = screen.getByRole('tooltip', { name: 'Légende des types' });
    Object.defineProperty(legend, 'popover', { value: 'hint', configurable: true });

    fireEvent(legend, popoverEvent('beforetoggle', 'open'));

    expect(legend).toHaveAttribute('popover', 'hint');
  });

  it('relie chaque bouton à sa propre légende lorsque deux cartes sont présentes', () => {
    render(<><MapLegend /><MapLegend /></>);
    const triggers = screen.getAllByRole('button', { name: /légende/i });
    const legends = screen.getAllByRole('tooltip', { name: 'Légende des types' });

    expect(legends[0].id).not.toBe(legends[1].id);
    triggers.forEach((trigger, index) => {
      expect(legends[index].id).not.toBe('');
      expect(trigger).toHaveAttribute('interestfor', legends[index].id);
      expect(trigger).toHaveAttribute('popovertarget', legends[index].id);
    });
  });

  // Régression : la pastille doit porter le glyphe CANONIQUE du marqueur
  // (defaultMarkerStyles → même source que les PNG de public/markers), pas une
  // icône lucide choisie à la main. Avant correctif : ACT=étoile mais légende
  // "Activity", VIS=caméra mais "Mountain", SRV=bâtiment mais "Store".
  it('reprend le glyphe du marqueur pour chaque famille, dans l’ordre', () => {
    const { container } = render(<MapLegend />);
    const icons = Array.from(container.querySelectorAll('.map-legend__dot')).map((dot) =>
      dot.getAttribute('data-marker-icon'),
    );
    expect(icons).toEqual([
      defaultMarkerStyles.HOT.icon,
      defaultMarkerStyles.RES.icon,
      defaultMarkerStyles.ACT.icon,
      defaultMarkerStyles.ITI.icon,
      defaultMarkerStyles.VIS.icon,
      defaultMarkerStyles.SRV.icon,
      defaultMarkerStyles.EVT.icon,
    ]);
  });

  // Décision §126 : les défauts reprennent les icônes lucide du modal « Créer une
  // fiche » (CreateObjectDialog → ARCHETYPE_VISUAL). Verrouille les 7 sujets pour
  // qu'un futur changement de catalogue ne re-diverge pas du sélecteur de type
  // (légende, pins et cartes lisent cette même table).
  it('reprend les sujets du modal « Créer une fiche » (§126)', () => {
    const { container } = render(<MapLegend />);
    const iconOf = (icon: string) => container.querySelector(`.map-legend__dot[data-marker-icon="${icon}"]`);
    expect(iconOf('bedDouble')).not.toBeNull(); // HEB
    expect(iconOf('utensilsCrossed')).not.toBeNull(); // RES
    expect(iconOf('mountain')).not.toBeNull(); // ASC/ACT
    expect(iconOf('route')).not.toBeNull(); // ITI
    expect(iconOf('landmark')).not.toBeNull(); // VIS
    expect(iconOf('store')).not.toBeNull(); // SRV
    expect(iconOf('partyPopper')).not.toBeNull(); // FMA/EVT
  });
});
