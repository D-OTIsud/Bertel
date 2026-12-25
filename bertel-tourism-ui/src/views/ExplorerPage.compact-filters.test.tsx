import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ExplorerPage from './ExplorerPage';
import { useExplorerStore } from '../store/explorer-store';
import { useSessionStore } from '../store/session-store';
import { fetchExplorerCardsPage, listObjectMarkers } from '../services/rpc';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../services/rpc', () => ({
  ...jest.requireActual('../services/rpc'), fetchExplorerCardsPage: jest.fn(), listObjectMarkers: jest.fn(),
}));
jest.mock('../services/explorer-reference', () => ({ listExplorerReferences: async () => ({}) }));
jest.mock('../hooks/useMediaQuery', () => ({ useMediaQuery: () => true }));
jest.mock('../components/explorer/FiltersPanel', () => ({
  FiltersPanel: () => <div data-filters-scroll data-testid="filters-scroll" />,
}));
jest.mock('../components/explorer/ExplorerActiveFilters', () => ({ ExplorerActiveFilters: () => null }));
jest.mock('../components/explorer/ResultsList', () => ({ ResultsList: () => null }));
jest.mock('../components/explorer/MapPanel', () => ({ MapPanel: () => null }));
jest.mock('../components/explorer/NameMatchBand', () => ({ NameMatchBand: () => null }));
jest.mock('@/features/explorer/export/ExportExcelModal', () => ({ ExportExcelModal: () => null }));

function page(totalCount: number) {
  return { cards: [], cursors: {}, labelRankCounts: { labelled: 0, equivalent: 0 }, totalCount };
}
const tab = (name: string) => screen.getByRole('button', { name });

function openFilters() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><ExplorerPage /></QueryClientProvider>);
  fireEvent.click(tab('Filtres'));
}

beforeEach(() => {
  jest.clearAllMocks();
  useExplorerStore.getState().resetAll();
  useExplorerStore.setState({ selectedObjectIds: ['far'] });
  useSessionStore.setState({ canEditObjects: true });
  jest.mocked(listObjectMarkers).mockResolvedValue([]);
});

it('affiche le total de la requête puis revient à la liste avec le focus', async () => {
  jest.mocked(fetchExplorerCardsPage).mockResolvedValue(page(3));
  openFilters();
  fireEvent.click(await screen.findByRole('button', { name: 'Voir 3 fiches' }));
  expect(tab('Liste')).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Voir 3 fiches' })).toBeNull();
});

it('ne réutilise pas un ancien total pendant le calcul', async () => {
  jest.mocked(fetchExplorerCardsPage).mockResolvedValueOnce(page(3)).mockReturnValue(new Promise(() => {}));
  openFilters();
  await screen.findByRole('button', { name: 'Voir 3 fiches' });
  act(() => useExplorerStore.getState().setSearch('autre'));
  expect(screen.queryByRole('button', { name: 'Voir 3 fiches' })).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Calcul du nombre de fiches…');
});

it('signale une erreur sans annoncer de total', async () => {
  jest.mocked(fetchExplorerCardsPage).mockRejectedValue(new Error('panne'));
  openFilters();
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('n’a pas pu être calculé'));
  expect(tab('Voir la liste')).toBeEnabled();
});

it('à zéro, retire le dernier critère en gardant la sélection et le focus', async () => {
  useExplorerStore.getState().setSearch('introuvable');
  jest.mocked(fetchExplorerCardsPage).mockResolvedValue(page(0));
  openFilters();
  fireEvent.click(await screen.findByRole('button', { name: /^Retirer le dernier critère/ }));
  expect(useExplorerStore.getState().common.search).toBe('');
  expect(useExplorerStore.getState().selectedObjectIds).toEqual(['far']);
  expect(document.activeElement).toHaveTextContent(/^Voir/);
});

const removeButton = (label: string) =>
  screen.findByRole('button', { name: `Retirer le dernier critère : ${label}` });

it('suit une recherche modifiée sous la même clé et conserve les critères précédents', async () => {
  useExplorerStore.getState().setSearch('ancienne');
  jest.mocked(fetchExplorerCardsPage).mockResolvedValue(page(0));
  openFilters();
  await removeButton('Recherche · ancienne');
  act(() => useExplorerStore.getState().setCities(['Saint-Pierre']));
  await removeButton('Commune · Saint-Pierre');
  fireEvent.click(tab('Liste'));
  act(() => useExplorerStore.getState().setSearch('nouvelle'));
  fireEvent.click(tab('Filtres'));
  fireEvent.click(await removeButton('Recherche · nouvelle'));
  expect(useExplorerStore.getState().common.search).toBe('');
  expect(useExplorerStore.getState().common.cities).toEqual(['Saint-Pierre']);
  expect(await removeButton('Commune · Saint-Pierre')).toBeEnabled();
  expect(useExplorerStore.getState().selectedObjectIds).toEqual(['far']);
});

it('suit un agrégat dont la clé et le libellé ne changent pas', async () => {
  useExplorerStore.getState().setEnvironmentTags(['mer']);
  jest.mocked(fetchExplorerCardsPage).mockResolvedValue(page(0));
  openFilters();
  await removeButton('Cadre · 1 critère');
  act(() => useExplorerStore.getState().setCities(['Saint-Pierre']));
  await removeButton('Commune · Saint-Pierre');
  act(() => useExplorerStore.getState().setEnvironmentTags(['montagne']));
  fireEvent.click(await removeButton('Cadre · 1 critère'));
  expect(useExplorerStore.getState().common.environmentTagsAny).toEqual([]);
  expect(await removeButton('Commune · Saint-Pierre')).toBeEnabled();
});

it('garde l’état pressé, le focus et la position après plusieurs bascules', async () => {
  jest.mocked(fetchExplorerCardsPage).mockResolvedValue(page(3));
  openFilters();
  const scroller = screen.getByTestId('filters-scroll');
  scroller.scrollTop = 137;
  fireEvent.scroll(scroller);
  for (let turn = 0; turn < 3; turn += 1) {
    expect(tab('Filtres')).toHaveAttribute('aria-pressed', 'true');
    expect(tab('Liste')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(await screen.findByRole('button', { name: 'Voir 3 fiches' }));
    expect(tab('Liste')).toHaveFocus();
    expect(tab('Liste')).toHaveAttribute('aria-pressed', 'true');
    expect(scroller).not.toBeVisible();
    fireEvent.click(tab('Carte'));
    expect(tab('Carte')).toHaveAttribute('aria-pressed', 'true');
    scroller.scrollTop = 0;
    fireEvent.click(tab('Filtres'));
    expect(screen.getByTestId('filters-scroll')).toBe(scroller);
    expect(scroller.scrollTop).toBe(137);
  }
});

it('tronque un long critère sans perdre son nom accessible', async () => {
  const term = 'x'.repeat(200);
  useExplorerStore.getState().setSearch(term);
  jest.mocked(fetchExplorerCardsPage).mockResolvedValue(page(0));
  openFilters();
  const button = await removeButton(`Recherche · ${term}`);
  expect(button).toHaveClass('min-h-[44px]', 'w-full', 'min-w-0');
  expect(screen.getByText(`Recherche · ${term}`)).toHaveClass('truncate');
});

it('garde la position au retour sur les filtres', async () => {
  jest.mocked(fetchExplorerCardsPage).mockResolvedValue(page(3));
  openFilters();
  const scroller = screen.getByTestId('filters-scroll');
  scroller.scrollTop = 120;
  fireEvent.scroll(scroller);
  fireEvent.click(tab('Liste'));
  scroller.scrollTop = 0;
  fireEvent.click(tab('Filtres'));
  expect(screen.getByTestId('filters-scroll')).toBe(scroller);
  expect(scroller.scrollTop).toBe(120);
});
