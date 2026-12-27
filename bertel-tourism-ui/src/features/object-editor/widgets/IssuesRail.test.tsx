import { fireEvent, render, screen, within } from '@testing-library/react';
import { IssuesRail } from './IssuesRail';

describe('IssuesRail', () => {
  it('lists issues and navigates to their section', () => {
    const onGoToSection = jest.fn();
    render(
      <IssuesRail
        items={[{ section: '04', message: 'Descriptif court', tone: 'warn' }]}
        onGoToSection={onGoToSection}
      />,
    );

    fireEvent.click(screen.getByText('Descriptif court'));
    expect(onGoToSection).toHaveBeenCalledWith('04');
  });

  const items = [
    { section: '02', message: 'La commune de localisation est obligatoire avant publication.', tone: 'req' as const },
    { section: '04', message: 'Descriptif principal manquant.', tone: 'req' as const },
    { section: '04', message: 'Accroche manquante.', tone: 'req' as const },
    { section: '04', message: 'Descriptif court conseillé.', tone: 'warn' as const },
  ];
  const sectionLabels = { '02': 'Localisation', '04': 'Descriptions' };

  it('liste aussi les sections à compléter sans message', () => {
    const onGoToSection = jest.fn();
    render(<IssuesRail items={items} sectionLabels={{ ...sectionLabels, '08': 'Classifications' }} todoSections={['08']} onGoToSection={onGoToSection} />);
    expect(screen.getByRole('heading', { name: /Aussi à compléter\s*1/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Classifications/ }));
    expect(onGoToSection).toHaveBeenCalledWith('08');
  });

  it('sépare les blocages (comptés) des conseils et regroupe par section nommée', () => {
    const { container } = render(<IssuesRail items={items} sectionLabels={sectionLabels} onGoToSection={jest.fn()} />);
    expect(screen.getByRole('heading', { name: /À corriger avant publication\s*3/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Localisation' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Descriptions' })).toHaveLength(2);
    const advice = container.querySelector('.issues-rail__advice') as HTMLElement;
    expect(within(advice).getByRole('heading', { name: /Conseils\s*1/ })).toBeInTheDocument();
    expect(within(advice).getByText('Descriptif court conseillé.')).toBeInTheDocument();
    expect(within(advice).queryByText('Accroche manquante.')).toBeNull();
    expect(container).not.toHaveTextContent(/Section 0\d/);
  });

  it('donne à chaque action « Aller » un nom accessible complet, sans « › » inerte', () => {
    const onGoToIssue = jest.fn();
    const { container } = render(
      <IssuesRail items={items} sectionLabels={sectionLabels} onGoToSection={jest.fn()} onGoToIssue={onGoToIssue} />,
    );
    const go = screen.getByRole('button', { name: /commune de localisation est obligatoire.*Aller à Localisation/ });
    fireEvent.click(go);
    expect(onGoToIssue).toHaveBeenCalledWith(items[0]);
    // Plus de compteur « 4 › » inerte dans l'en-tête de carte.
    const heading = container.querySelector('h3') as HTMLElement;
    expect(heading).not.toHaveTextContent('›');
  });

  it('sur une fiche publiée, ne parle plus de publication à venir', () => {
    const { rerender } = render(<IssuesRail published items={items} sectionLabels={sectionLabels} onGoToSection={jest.fn()} />);
    expect(screen.getByRole('heading', { name: /^À corriger\s*3$/ })).toBeInTheDocument();
    rerender(<IssuesRail published items={[items[3]]} sectionLabels={sectionLabels} onGoToSection={jest.fn()} />);
    expect(screen.getByText('Aucun point à corriger.')).toBeInTheDocument();
  });

  it('indique l’absence de blocage sans masquer les conseils', () => {
    render(<IssuesRail items={[items[3]]} sectionLabels={sectionLabels} onGoToSection={jest.fn()} />);
    expect(screen.getByText('Aucun blocage avant publication.')).toBeInTheDocument();
    expect(screen.getByText('Descriptif court conseillé.')).toBeInTheDocument();
  });
});
