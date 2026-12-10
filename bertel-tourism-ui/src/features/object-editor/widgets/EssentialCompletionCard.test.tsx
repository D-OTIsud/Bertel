import { fireEvent, render, screen, within } from '@testing-library/react';
import type { EssentialCompletion } from '../editor-essential-completion';
import { EssentialCompletionCard } from './EssentialCompletionCard';

const pendingCapacity: EssentialCompletion = {
  score: 50,
  applicable: 2,
  complete: 1,
  criteria: [
    { code: 'identity', label: 'Identité et catégorie', section: '01', status: 'complete' },
    { code: 'capacity', label: 'Capacité d’accueil', section: '06', status: 'missing' },
  ],
  enrichments: ['Label de qualité'],
};

describe('EssentialCompletionCard', () => {
  it('updates the live score without closing details and keeps enrichments outside the score', () => {
    const renderCard = (completion: EssentialCompletion) => (
      <EssentialCompletionCard completion={completion} onGoToSection={jest.fn()} sectionNums={['01', '06']} />
    );
    const view = render(renderCard(pendingCapacity));
    const progress = screen.getByRole('progressbar', { name: 'Remplissage essentiel' });
    expect(progress).toHaveAttribute('value', '50');
    expect(progress).toHaveAttribute('aria-valuetext', '50 %, 1 sur 2 critères');
    const summary = screen.getByText('Voir le détail').closest('summary') as HTMLElement;
    expect(summary).toHaveTextContent('1 ajout facultatif');
    fireEvent.click(summary);
    const details = summary.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(true);

    view.rerender(renderCard({ ...pendingCapacity, enrichments: [] }));
    expect(progress).toHaveAttribute('value', '50');
    expect(details.open).toBe(true);
    expect(within(details).queryByText(/ajout facultatif/i)).not.toBeInTheDocument();

    const complete: EssentialCompletion = {
      ...pendingCapacity,
      criteria: pendingCapacity.criteria.map((criterion) => ({ ...criterion, status: 'complete' })),
      score: 100,
      complete: 2,
    };
    view.rerender(renderCard(complete));
    expect(progress).toHaveAttribute('value', '100');
    expect(details.open).toBe(true);
    expect(screen.queryByRole('button', { name: /Capacité d’accueil/ })).not.toBeInTheDocument();
  });

  it('links only to available sections and does not invent a percentage when a criterion cannot be measured', () => {
    const goToSection = jest.fn();
    const view = render(
      <EssentialCompletionCard completion={pendingCapacity} onGoToSection={goToSection} sectionNums={['01', '06']} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /À compléter.*Capacité d’accueil/ }));
    expect(goToSection).toHaveBeenCalledWith('06');

    view.rerender(
      <EssentialCompletionCard completion={{ ...pendingCapacity, score: null }} onGoToSection={goToSection} sectionNums={['01']} />,
    );
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Remplissage indisponible');
    expect(screen.queryByRole('button', { name: /Capacité d’accueil/ })).not.toBeInTheDocument();
  });
});
