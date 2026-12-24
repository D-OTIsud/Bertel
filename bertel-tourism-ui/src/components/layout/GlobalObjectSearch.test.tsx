import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { GlobalObjectSearch } from './GlobalObjectSearch';
import { useExplorerStore } from '../../store/explorer-store';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../../hooks/useNameMatchQuery', () => ({
  useNameMatchQuery: () => ({ data: [], state: 'ready' }),
}));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ onNavigate, ...props }: ComponentProps<'a'> & { onNavigate: () => void }) => (
    <a {...props} onClick={(event) => {
      event.preventDefault();
      if (!event.ctrlKey && !event.metaKey) onNavigate();
    }} />
  ),
}));

describe('Bandeau du Dashboard', () => {
  afterEach(() => useExplorerStore.getState().resetAll());

  it.each(['', '   ', '  Cilaos  '])('valide « %s » uniquement lors de la navigation vers Explorer', (value) => {
    const original = { ...useExplorerStore.getState().common, search: 'Basalte', statuses: ['published' as const] };
    useExplorerStore.setState({ common: original });
    render(<GlobalObjectSearch pathname="/dashboard" />);
    const input = screen.getByRole('combobox');
    expect(input).toHaveValue('Basalte');

    if (!value) fireEvent.click(screen.getByRole('button', { name: 'Effacer la recherche de fiches' }));
    else fireEvent.change(input, { target: { value } });
    expect(input).toHaveValue(value);
    const link = screen.getByRole('link', { name: 'Ouvrir Explorer' });
    expect(useExplorerStore.getState().common).toEqual(original);
    fireEvent.click(link, { ctrlKey: true });
    expect(useExplorerStore.getState().common).toEqual(original);

    fireEvent.click(link);
    expect(useExplorerStore.getState().common).toEqual({ ...original, search: value.trim() });
  });
});
