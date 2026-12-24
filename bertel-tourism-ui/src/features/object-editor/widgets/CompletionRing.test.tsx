import { render, screen, within } from '@testing-library/react';
import { CompletionRing } from './CompletionRing';

describe('CompletionRing', () => {
  it('keeps quiet section labels without adding a score or an applicability badge', () => {
    render(
      <CompletionRing
        overall={78}
        sections={[
          { label: 'Accessibilité', pct: null, stat: 'quiet' },
          { label: 'Démarche durable', pct: null, stat: 'na' },
        ]}
      />,
    );
    const quietRow = screen.getByText('Accessibilité').parentElement as HTMLElement;
    expect(quietRow).toHaveTextContent(/^Accessibilité$/);
    const excludedRow = screen.getByText('Démarche durable').parentElement as HTMLElement;
    expect(within(excludedRow).getByText('Non applicable')).toBeInTheDocument();
  });

  it('renders the overall percentage and one row per scored section', () => {
    render(
      <CompletionRing
        overall={78}
        sections={[
          { label: 'Identité', pct: 100, stat: 'ok' },
          { label: 'Descriptions', pct: 50, stat: 'warn' },
        ]}
      />,
    );

    expect(screen.getByText('78')).toBeInTheDocument();
    expect(screen.getByText('Identité')).toBeInTheDocument();
    expect(screen.getByText('Descriptions')).toBeInTheDocument();
  });

  it('place la légende sous l’anneau et expose un nom accessible complet', () => {
    const { container } = render(<CompletionRing overall={54} sections={[]} />);
    const ring = screen.getByRole('img', { name: 'Remplissage : 54 % des informations renseignées' });
    expect(within(ring).queryByText('informations renseignées')).toBeNull();
    const legend = container.querySelector('.edit-nav__ring__legend') as HTMLElement;
    expect(legend).toHaveTextContent('informations renseignées');
    expect(ring.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('n’affiche plus de faux lien « Voir détails › »', () => {
    const { container } = render(<CompletionRing overall={54} sections={[]} />);
    expect(container).not.toHaveTextContent(/Voir détails/);
    expect(container).not.toHaveTextContent('›');
  });
});
