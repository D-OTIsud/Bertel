import { render, screen, fireEvent } from '@testing-library/react';
import { EditorNav, mobileOptionLabel } from './EditorNav';
import { makeSections } from '../section-config';
import type { EditorToolItem } from './editor-tools';

describe('EditorNav', () => {
  it('renders every section group heading', () => {
    render(<EditorNav groups={makeSections('HEB')} activeNum="01" onSelect={() => {}} />);
    expect(screen.getByText('Identité')).toBeInTheDocument();
    expect(screen.getByText('Gestion')).toBeInTheDocument();
  });

  it('fires onSelect with the section number when an item is clicked', () => {
    const onSelect = jest.fn();
    render(<EditorNav groups={makeSections('HEB')} activeNum="01" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /^Médias/ }));
    expect(onSelect).toHaveBeenCalledWith('05');
  });
});

describe('EditorNav mobile select', () => {
  it('exposes a native "Aller à la section" select mirroring the active section', () => {
    render(<EditorNav groups={makeSections('HEB')} activeNum="05" onSelect={() => {}} />);
    const select = screen.getByRole('combobox', { name: 'Aller à la section' });
    expect(select).toHaveValue('05');
    expect(screen.getByRole('button', { current: 'location' })).toHaveTextContent('Médias');
  });

  it('signale en toutes lettres les sections à corriger dans le sélecteur mobile', () => {
    render(
      <EditorNav
        groups={makeSections('HEB')}
        activeNum="01"
        onSelect={() => {}}
        sectionState={{
          '02': { pct: 40, status: 'req' },
          '04': { pct: 80, status: 'warn' },
          '05': { pct: 100, status: 'ok' },
        }}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'Aller à la section' }) as HTMLSelectElement;
    const text = (value: string) => Array.from(select.options).find((option) => option.value === value)?.textContent;
    expect(text('02')).toBe('Localisation · bloque la publication');
    expect(text('04')).toBe('Descriptions & langues parlées · à compléter');
    expect(text('05')).toBe('Médias · complet');
    // Audit 3.5 — aucun numéro affiché : ils sautaient 07, 12 et 20.
    expect(screen.queryByText('05')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Localisation .*bloque la publication.*40%/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Descriptions .*à compléter.*80%/ })).toBeInTheDocument();
  });

  it('mobileOptionLabel dit l’état en toutes lettres, sans numéro', () => {
    expect(mobileOptionLabel('Démarche durable', 'na')).toBe('Démarche durable — Non applicable');
    expect(mobileOptionLabel('Localisation', 'req')).toBe('Localisation · bloque la publication');
  });

  it('fires onSelect when picking a distant section from the select', () => {
    const onSelect = jest.fn();
    render(<EditorNav groups={makeSections('HEB')} activeNum="01" onSelect={onSelect} />);
    const select = screen.getByRole('combobox', { name: 'Aller à la section' });
    fireEvent.change(select, { target: { value: '05' } });
    expect(onSelect).toHaveBeenCalledWith('05');
  });
});

const TOOLS: EditorToolItem[] = [
  { key: 'versions', label: 'Versions / historique', disabled: true, disabledReason: 'Bientôt disponible' },
  { key: 'import-export', label: 'Import / export', disabled: true, disabledReason: 'Bientôt disponible' },
  { key: 'archive', label: 'Archiver', danger: true, disabled: false },
];

describe('EditorNav tools', () => {
  it('renders the Outils group with the provided tools and no Dupliquer entry', () => {
    render(<EditorNav groups={makeSections('HEB')} activeNum="01" onSelect={() => {}} tools={TOOLS} />);
    expect(screen.getByText('Outils')).toBeInTheDocument();
    expect(screen.getByText('Archiver')).toBeInTheDocument();
    expect(screen.queryByText('Dupliquer la fiche')).not.toBeInTheDocument();
  });

  it('fires onToolSelect for an enabled tool', () => {
    const onToolSelect = jest.fn();
    render(<EditorNav groups={makeSections('HEB')} activeNum="01" onSelect={() => {}} tools={TOOLS} onToolSelect={onToolSelect} />);
    fireEvent.click(screen.getByText('Archiver'));
    expect(onToolSelect).toHaveBeenCalledWith('archive');
  });

  it('does not fire onToolSelect for a disabled tool', () => {
    const onToolSelect = jest.fn();
    render(<EditorNav groups={makeSections('HEB')} activeNum="01" onSelect={() => {}} tools={TOOLS} onToolSelect={onToolSelect} />);
    fireEvent.click(screen.getByText('Versions / historique'));
    expect(onToolSelect).not.toHaveBeenCalled();
  });
});

describe('EditorNav mobile select : parcourir n’emporte pas le clavier', () => {
  it('garde le clavier sur la liste pendant un parcours aux flèches, puis suit Entrée', () => {
    const onSelect = jest.fn();
    const { rerender } = render(<EditorNav groups={makeSections('HEB')} activeNum="01" onSelect={onSelect} />);
    const select = screen.getByRole('combobox', { name: 'Aller à la section' });
    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.change(select, { target: { value: '02' } });
    expect(onSelect).toHaveBeenLastCalledWith('02', { focus: false });
    // La page suit la section choisie : la liste l’affiche.
    rerender(<EditorNav groups={makeSections('HEB')} activeNum="02" onSelect={onSelect} />);
    fireEvent.keyDown(select, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith('02');
  });
});
