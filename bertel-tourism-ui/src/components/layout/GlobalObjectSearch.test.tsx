import { fireEvent, render, screen } from '@testing-library/react';
import { GlobalObjectSearch } from './GlobalObjectSearch';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
const nameMatches = jest.fn<unknown[], []>(() => []);
jest.mock('../../hooks/useNameMatchQuery', () => ({
  useNameMatchQuery: () => ({ data: nameMatches(), state: 'ready' }),
}));

describe('Suggestions par nom', () => {
  afterEach(() => nameMatches.mockReturnValue([]));

  it('montrent le pictogramme du type de chaque fiche', () => {
    nameMatches.mockReturnValue(
      ['HOT', 'RES', 'ACT', 'ORG'].map((type) => ({ id: type, name: 'Essai ' + type, type, status: 'published', city: null, imageUrl: null })),
    );
    render(<GlobalObjectSearch pathname="/aide" />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Essai' } });
    const glyphs = screen.getAllByRole('option').slice(0, 4).map((option) => option.querySelector('svg')?.innerHTML);
    expect(new Set(glyphs).size).toBe(4);
  });
});
