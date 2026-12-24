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
    fireEvent.click(screen.getByText('Médias'));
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
    expect(text('02')).toMatch(/^02 · .+ · à corriger$/);
    expect(text('04')).toMatch(/^04 · .+ · conseil$/);
    expect(text('05')).toMatch(/^05 · Médias$/);
    expect(screen.getByRole('button', { name: /02 .*à corriger.*40%/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /04 .*conseil.*80%/ })).toBeInTheDocument();
  });

  it('mobileOptionLabel conserve la numérotation et la mention « Non applicable »', () => {
    expect(mobileOptionLabel('09', 'Démarche durable', 'na')).toBe('09 · Démarche durable — Non applicable');
    expect(mobileOptionLabel('02', 'Localisation', 'req')).toBe('02 · Localisation · à corriger');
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
