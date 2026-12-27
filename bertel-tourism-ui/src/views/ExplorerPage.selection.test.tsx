import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import ExplorerPage from './ExplorerPage';
import { useExplorerViewStore } from '../store/explorer-view-store';
import { useExplorerStore } from '../store/explorer-store';
import { useSessionStore } from '../store/session-store';
import { fetchExplorerCardsPage, listObjectMarkers } from '../services/rpc';
import { createListFromSelection } from '../services/lists';
import type { ObjectCard } from '../types/domain';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../services/rpc', () => ({
  ...jest.requireActual('../services/rpc'), fetchExplorerCardsPage: jest.fn(), listObjectMarkers: jest.fn(),
}));
jest.mock('../services/lists', () => ({ ...jest.requireActual('../services/lists'), createListFromSelection: jest.fn() }));
jest.mock('../services/explorer-reference', () => ({ listExplorerReferences: async () => ({}) }));
jest.mock('../hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
jest.mock('../components/explorer/FiltersPanel', () => ({ FiltersPanel: () => null }));
jest.mock('../components/explorer/ExplorerActiveFilters', () => ({ ExplorerActiveFilters: () => null }));
jest.mock('../components/explorer/NameMatchBand', () => ({ NameMatchBand: () => 'bandeau concordances' }));
jest.mock('@/features/explorer/export/ExportExcelModal', () => ({ ExportExcelModal: () => null }));
// La carte réelle exige WebGL. Ce double rend la VRAIE barre flottante que MapPanel affiche :
// en mode partagé, elle doit s'effacer au profit de la barre ancrée sous les résultats.
jest.mock('../components/explorer/MapPanel', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { SelectionBar } = jest.requireActual('../components/explorer/SelectionBar') as typeof import('../components/explorer/SelectionBar');
  return {
    MapPanel: (props: { markerIds?: string[]; showSelectionBar?: boolean; headerActions?: React.ReactNode }) =>
      React.createElement('section', { 'aria-label': 'Carte (double de test)' }, props.headerActions, props.showSelectionBar !== false && React.createElement(SelectionBar)),
  };
});

function cards(...ids: string[]): ObjectCard[] {
  return ids.map(id => ({ id, name: id, type: 'HOT', status: 'published', location: {}, labels: [] } as ObjectCard));
}

function page(...ids: string[]) {
  return { cards: cards(...ids), cursors: {}, labelRankCounts: { labelled: 0, equivalent: 0 }, totalCount: ids.length };
}

/** Depuis 3.9, « Créer une liste » demande d’abord un nom. */
async function createNamedList() {
  fireEvent.click(screen.getByRole('button', { name: /Créer une liste/ }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Nom de la liste' }), { target: { value: 'Liste B' } });
  expect(createListFromSelection).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Créer la liste' })); });
}

const select = () => screen.getByRole('button', { name: /^Sélectionner (les )?(\d+ )?fiches? localisées?$/ });
const basket = () => useExplorerStore.getState().selectedObjectIds;
const ready = () => waitFor(() => expect(select()).toHaveAttribute('aria-disabled', 'false'));

async function openExplorer(viewMode: 'table' | 'liste' | 'split' | 'carte') {
  useExplorerViewStore.setState({ viewMode });
  useExplorerStore.getState().setSearch('');
  useExplorerStore.setState({ selectedObjectIds: ['far'] });
  useSessionStore.setState({ canEditObjects: true, role: 'super_admin', orgId: 'org-1' });
  jest.mocked(fetchExplorerCardsPage).mockResolvedValue(page('a1', 'a2'));
  jest.mocked(listObjectMarkers).mockResolvedValue(cards('a1', 'a2'));
  jest.mocked(createListFromSelection).mockResolvedValue('new-list');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><ExplorerPage /></QueryClientProvider>);
  await ready();
  return client;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each(['carte', 'table', 'liste'] as const)('sans sélection, la commande géolocalisée reste en en-tête et aucune barre ne flotte — %s (audit 3.2)', async (viewMode) => {
  await openExplorer(viewMode);
  act(() => useExplorerStore.getState().clearSelection());
  expect(screen.queryByRole('toolbar', { name: 'Actions de sélection' })).toBeNull();
  expect(select()).toHaveAccessibleName('Sélectionner les 2 fiches localisées');
});

it('ne répète pas les concordances au-dessus de la liste (audit 3.2)', async () => {
  await openExplorer('liste');
  expect(screen.queryByText('bandeau concordances')).toBeNull();
});

it('garde la commande géolocalisée dans l’en-tête et libère la barre après Annuler', async () => {
  const info = jest.spyOn(toast, 'info');
  await openExplorer('liste');
  act(() => useExplorerStore.getState().clearSelection());
  const header = screen.getByRole('heading', { name: 'Résultats' }).parentElement;
  expect(header).toContainElement(select());
  expect(select()).toHaveAccessibleName('Sélectionner les 2 fiches localisées');
  expect(screen.queryByRole('toolbar', { name: 'Actions de sélection' })).toBeNull();
  fireEvent.click(select());
  expect(basket()).toEqual(['a1', 'a2']);
  expect(screen.getByRole('checkbox', { name: 'Sélectionner a1' })).toBeChecked();
  expect(screen.getByRole('toolbar', { name: 'Actions de sélection' })).toBeVisible();
  const action = info.mock.calls[0][1]?.action;
  if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('Annuler absent');
  act(() => action.onClick({} as React.MouseEvent<HTMLButtonElement>));
  expect(basket()).toEqual([]);
  expect(screen.getByRole('checkbox', { name: 'Sélectionner a1' })).not.toBeChecked();
  expect(screen.queryByRole('toolbar', { name: 'Actions de sélection' })).toBeNull();
});

it('mode partagé : une seule barre, ancrée sous les résultats, et la fiche cochée garde sa place', async () => {
  const info = jest.spyOn(toast, 'info');
  await openExplorer('split');
  act(() => useExplorerStore.getState().clearSelection());
  const column = screen.getByRole('heading', { name: 'Résultats' }).closest('div.flex-col');
  expect(column).not.toBeNull();
  expect(column).toContainElement(select());
  expect(screen.getAllByRole('button', { name: /^Sélectionner (les )?(\d+ )?fiches? localisées?$/ })).toHaveLength(1);

  const order = () => screen.getAllByRole('checkbox', { name: /^Sélectionner a\d$/ }).map((box) => box.getAttribute('aria-label'));
  expect(order()).toEqual(['Sélectionner a1', 'Sélectionner a2']);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner a2' }));
  expect(order()).toEqual(['Sélectionner a1', 'Sélectionner a2']);

  const toolbars = screen.getAllByRole('toolbar', { name: 'Actions de sélection' });
  expect(toolbars).toHaveLength(1);
  expect(column).toContainElement(toolbars[0]);

  // « Tout sélectionner » remplace la sélection, le dit, et reste annulable.
  fireEvent.click(select());
  expect(basket()).toEqual(['a1', 'a2']);
  expect(info.mock.calls[0][1]?.description).toBe('La sélection précédente (1 fiche) a été remplacée.');
  const action = info.mock.calls[0][1]?.action;
  if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('Annuler absent');
  act(() => action.onClick({} as React.MouseEvent<HTMLButtonElement>));
  expect(basket()).toEqual(['a2']);
});

it.each(['table', 'liste'] as const)('sélection en %s limitée aux seuls marqueurs du bon résultat', async mode => {
  const info = jest.spyOn(toast, 'info');
  await openExplorer(mode);
  let resolve!: (items: ObjectCard[]) => void;
  jest.mocked(listObjectMarkers).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  jest.mocked(fetchExplorerCardsPage).mockResolvedValueOnce(page('b1', 'b2', 'b3'));
  act(() => useExplorerStore.getState().setSearch('B'));
  fireEvent.click(select());
  act(() => jest.advanceTimersByTime(250));
  await waitFor(() => expect(fetchExplorerCardsPage).toHaveBeenCalledTimes(2));
  fireEvent.click(select());
  expect(basket()).toEqual(['far']);
  expect(info).not.toHaveBeenCalled();
  expect(createListFromSelection).not.toHaveBeenCalled();
  act(() => resolve(cards('b1', 'b2')));
  await ready();
  fireEvent.click(select());
  expect(basket()).toEqual(['b1', 'b2']);
  if (mode === 'liste') {
    await createNamedList();
    await waitFor(() => expect(createListFromSelection).toHaveBeenCalledWith('Liste B', ['b1', 'b2']));
  } else {
    const action = info.mock.calls[0][1]?.action;
    if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('Annuler absent');
    act(() => action.onClick({} as React.MouseEvent<HTMLButtonElement>));
    expect(basket()).toEqual(['far']);
  }
});

it('crée la liste mixte PSV/VIL/SPU/PNA uniquement après réception de ses marqueurs', async () => {
  await openExplorer('liste');
  // Same handoff as the reconciliation scenario in ListComposeView.send.test.tsx.
  const names = ['Navette du Sud', 'Village du Piton', 'Bureau du Port', 'Forêt du Sud'];
  const mixed = (['PSV', 'VIL', 'SPU', 'PNA'] as const).map((type, i) => ({
    ...cards(type + 'TST0000000001')[0], type, name: names[i],
  }));
  const ids = ['PSVTST0000000001', 'VILTST0000000001', 'SPUTST0000000001', 'PNATST0000000001'];
  let release!: (items: ObjectCard[]) => void;
  jest.mocked(listObjectMarkers).mockImplementationOnce(() => new Promise(done => { release = done; }));
  jest.mocked(fetchExplorerCardsPage).mockResolvedValueOnce({ ...page(...ids), cards: mixed });
  act(() => useExplorerStore.getState().setSearch('mixte'));
  act(() => jest.advanceTimersByTime(250));
  await waitFor(() => expect(listObjectMarkers).toHaveBeenCalledTimes(2));
  expect(select()).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(select());
  expect(basket()).toEqual(['far']);
  expect(createListFromSelection).not.toHaveBeenCalled();
  act(() => release(mixed));
  await ready();
  fireEvent.click(select());
  expect(basket()).toEqual(ids);
  await createNamedList();
  await waitFor(() => expect(createListFromSelection).toHaveBeenCalledWith('Liste B', ids));
  expect(createListFromSelection).toHaveBeenCalledTimes(1);
});

it('bloque le CSV périmé puis exporte les seules lignes B avant leurs marqueurs', async () => {
  const create = jest.fn((_blob: Blob) => 'blob:loaded');
  const revoke = jest.fn();
  const priorCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const priorRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    await openExplorer('table');
    let resolve!: (items: ObjectCard[]) => void;
    jest.mocked(listObjectMarkers).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    jest.mocked(fetchExplorerCardsPage).mockResolvedValueOnce(page('b1', 'b2', 'b3'));
    act(() => useExplorerStore.getState().setSearch('B'));
    const button = screen.getByRole('button', { name: 'CSV · mise à jour…' });
    fireEvent.click(button);
    expect(create).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(250));
    await waitFor(() => expect(button).toHaveAccessibleName('CSV · 3 fiches chargées sur 3'));
    expect(select()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(create).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:loaded');
    act(() => resolve(cards('b1', 'b2')));
    await ready();
    const text = await new Promise<string>((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      reader.onerror = fail;
      reader.readAsText(create.mock.calls[0][0]);
    });
    expect(text.split('\n').slice(1).map(row => row.split(';')[0].replaceAll('"', ''))).toEqual(['b1', 'b2', 'b3']);
  } finally {
    if (priorCreate) Object.defineProperty(URL, 'createObjectURL', priorCreate);
    else Reflect.deleteProperty(URL, 'createObjectURL');
    if (priorRevoke) Object.defineProperty(URL, 'revokeObjectURL', priorRevoke);
    else Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});

it('garde le panier lors d’un échec en cache puis d’un succès vide', async () => {
  const client = await openExplorer('liste');
  jest.mocked(listObjectMarkers).mockRejectedValueOnce(new Error('offline'));
  const refresh = () => client.invalidateQueries({ queryKey: ['explorer-markers'] });
  await act(async () => { await refresh(); });
  await waitFor(() => expect(select()).toHaveAccessibleDescription(/indisponible/));
  fireEvent.click(select());
  jest.mocked(listObjectMarkers).mockResolvedValueOnce([]);
  await act(async () => { await refresh(); });
  await waitFor(() => expect(select()).toHaveAccessibleDescription(/Aucune fiche/));
  fireEvent.click(select());
  expect(basket()).toEqual(['far']);
});

it.each(['search', 'markers', 'cards'] as const)('refuse une activation avant le prochain rendu après changement de %s', async which => {
  const client = await openExplorer('liste');
  const button = select();
  const info = jest.spyOn(toast, 'info');
  act(() => {
    if (which === 'search') useExplorerStore.getState().setSearch('nouveau');
    else void client.invalidateQueries({ queryKey: [which === 'markers' ? 'explorer-markers' : 'explorer-cards'] });
    button.click();
  });
  expect(basket()).toEqual(['far']);
  expect(info).not.toHaveBeenCalled();
  expect(createListFromSelection).not.toHaveBeenCalled();
  client.clear();
});
