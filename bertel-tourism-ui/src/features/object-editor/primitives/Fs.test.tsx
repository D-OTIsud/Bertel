import { fireEvent, render, screen } from '@testing-library/react';
import { SectionDisclosureContext } from '../section-disclosure';
import { SectionStateContext } from '../section-state';
import { Fs } from './Fs';

const view = (status: 'ok' | 'warn' | 'req' | 'quiet', pill?: { tone?: 'ok' | 'warn'; label: string }) =>
  render(
    <SectionStateContext.Provider value={{ '03': { pct: 0, status } }}>
      <Fs num="03" title="Contacts" pill={pill}>contenu</Fs>
    </SectionStateContext.Provider>,
  );

const pills = () => [...document.querySelectorAll('.fs-pill')].map((pill) => pill.textContent);

describe('Fs : l’en-tête lit le même état que le menu', () => {
  it.each([
    ['ok', 'Complet'],
    ['warn', 'À compléter'],
    ['req', 'Bloque la publication'],
    ['quiet', 'Facultatif'],
  ] as const)('%s → « %s »', (status, label) => {
    view(status);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('garde le détail de la section, sans alerte à côté de « Complet »', () => {
    view('ok', { tone: 'warn', label: 'Aucun menu' });
    expect(pills()).toEqual(['Complet']);
  });

  it('garde le détail et l’alerte d’une section à compléter', () => {
    view('warn', { tone: 'warn', label: 'GPS manquant' });
    expect(pills()).toEqual(['À compléter', 'GPS manquant']);
    expect(screen.getByText('GPS manquant')).toHaveClass('warn');
  });

  it('sans contexte, affiche la pastille de la section', () => {
    render(<Fs num="03" title="Contacts" pill={{ tone: 'ok', label: '2 lien(s)' }}>contenu</Fs>);
    expect(pills()).toEqual(['2 lien(s)']);
  });
});

describe('Fs : rubrique repliable', () => {
  const closedSections = (toggle = jest.fn()) => ({ isClosed: () => true, open: jest.fn(), toggle });

  it('repliée, garde son contenu monté mais hors d’atteinte, et ne s’imprime pas comme un bouton', () => {
    const context = closedSections();
    render(
      <SectionDisclosureContext.Provider value={context}>
        <Fs num="03" title="Contacts">contenu</Fs>
      </SectionDisclosureContext.Provider>,
    );
    const button = screen.getByRole('button', { name: 'Rubrique Contacts' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('data-print-hide');
    const body = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(body).toHaveTextContent('contenu');
    expect(body).toHaveAttribute('data-closed');
    expect(body).toHaveAttribute('inert');
    fireEvent.click(button);
    expect(context.toggle).toHaveBeenCalledWith('03');
  });

  it('ne propose rien quand le mode rapide ne montre que l’en-tête', () => {
    render(
      <SectionDisclosureContext.Provider value={closedSections()}>
        <Fs num="03" title="Contacts" folded>contenu</Fs>
      </SectionDisclosureContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: 'Rubrique Contacts' })).not.toBeInTheDocument();
  });
});
