import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ResultsTableView } from '@/components/explorer/ResultsTableView';
import { useExplorerStore } from '@/store/explorer-store';
import { DEFAULT_TABLE_COLUMNS, useExplorerViewStore } from '@/store/explorer-view-store';
import { useUiStore } from '@/store/ui-store';
import type { ObjectCard } from '@/types/domain';

const CARDS: ObjectCard[] = [
  {
    id: 'obj-1',
    type: 'HOT',
    name: 'Auberge du Volcan',
    status: 'published',
    rating: 4.2,
    review_count: 12,
    location: { city: 'Le Tampon' },
    updated_at: '2026-06-01T08:00:00Z',
    labels: ['3 étoiles'],
  },
  {
    id: 'obj-2',
    type: 'RES',
    name: 'Zot Table',
    status: 'draft',
    rating: null,
    location: { city: 'Cilaos' },
    updated_at: null,
    labels: [],
  },
];

function renderTable(props: Partial<Parameters<typeof ResultsTableView>[0]> = {}) {
  return render(<ResultsTableView cards={CARDS} loading={false} cardsReady {...props} />);
}

describe('ResultsTableView (D17 — table dense Explorer)', () => {
  beforeEach(() => {
    useExplorerStore.setState({ selectedObjectIds: [], visibleObjectIds: [] });
    useExplorerViewStore.setState({
      viewMode: 'table',
      tableColumns: [...DEFAULT_TABLE_COLUMNS],
      tableDensity: 'confort',
      tableSort: null,
    });
    useUiStore.setState({ drawerObjectId: null });
  });

  it('exporte exactement les 50, 100 puis 120 identifiants annoncés', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({
      ...CARDS[0], id: 'id' + String(i).padStart(3, '0'), name: 'Fiche ' + String(i).padStart(3, '0'),
    }));
    const create = jest.fn((_blob: Blob) => 'blob:snapshot');
    const revoke = jest.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
    const download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const view = renderTable({ cards: rows.slice(0, 1), totalCount: 120 });
    expect(screen.getByRole('button', { name: 'CSV · 1 fiche chargée sur 120' })).toBeEnabled();
    view.rerender(<ResultsTableView cards={rows.slice(0, 1)} loading={false} cardsReady hasLocalPolygon totalCount={120} />);
    expect(screen.getByRole('button', { name: 'CSV · 1 fiche chargée' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /Colonnes/ }));
    const manager = screen.getByRole('dialog', { name: 'Colonnes du tableau' });
    fireEvent.click(within(manager).getByRole('checkbox', { name: 'Commune' }));
    fireEvent.click(screen.getByRole('button', { name: /Colonnes/ }));
    for (const n of [50, 100, 120]) {
      const cards = rows.slice(0, n);
      view.rerender(<ResultsTableView cards={cards} loading={false} cardsReady totalCount={120} />);
      const csvLabel = 'CSV · ' + n + ' fiches chargées sur 120';
      const button = screen.getByText(csvLabel);
      expect(button).toHaveAccessibleName(csvLabel);
      fireEvent.click(button);
      const csv = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsText(create.mock.calls.at(-1)![0]);
      });
      const [header, ...lines] = csv.replaceAll('"', '').split('\n');
      expect(header).toMatch(/^id;/);
      expect(header).not.toContain('Commune');
      expect(lines.map(line => line.split(';')[0])).toEqual(cards.map(card => card.id));
    }
    expect(download).toHaveBeenCalledTimes(3);
    expect(create).toHaveBeenCalledTimes(3);
    expect(revoke).toHaveBeenCalledTimes(3);
    download.mockRestore();
  }, 30000);

  it('exporte toutes les fiches chargées dans le tri choisi malgré la densité compacte et la section repliée', async () => {
    const user = userEvent.setup();
    const cards = [
      { ...CARDS[0], badges: [{ code: 'meuble_stars:1' }] },
      { ...CARDS[1], badges: [{ code: 'meuble_stars:2' }] },
      { ...CARDS[0], id: 'obj-3', name: 'Kiosque', badges: [{ code: 'meuble_stars:1' }] },
      { ...CARDS[1], id: 'obj-4', name: 'Bivouac', badges: [{ code: 'meuble_stars:2' }] },
    ];
    const create = jest.fn((_blob: Blob) => 'blob:sorted');
    const revoke = jest.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
    const download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      renderTable({
        cards, totalCount: 120,
        gradeSection: {
          schemeCode: 'meuble_stars',
          values: [{ code: '1', name: '1 étoile' }, { code: '2', name: '2 étoiles' }],
        },
      });
      await user.click(screen.getByRole('button', { name: 'Confort' }));
      expect(screen.getByRole('button', { name: 'Compact', pressed: true })).toBeVisible();
      await user.dblClick(screen.getByRole('button', { name: 'Nom' }));
      expect(screen.getByRole('columnheader', { name: 'Nom' })).toHaveAttribute('aria-sort', 'descending');
      await user.click(screen.getByRole('button', { name: /2 étoiles/ }));
      expect(screen.queryByText('Zot Table')).not.toBeInTheDocument();
      expect(screen.queryByText('Bivouac')).not.toBeInTheDocument();
      expect(screen.getByText('Kiosque')).toBeVisible();
      expect(screen.getByText('Auberge du Volcan')).toBeVisible();
      const csvButton = screen.getByRole('button', { name: 'CSV · 4 fiches chargées sur 120' });
      csvButton.focus();
      await user.keyboard('[Enter]');
      expect(create).toHaveBeenCalledTimes(1);
      expect(download).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledWith('blob:sorted');
      const csv = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsText(create.mock.calls[0][0]);
      });
      const [header, ...lines] = csv.replaceAll('"', '').split('\n');
      expect(header).toMatch(/^id;/);
      expect(lines.map(line => line.split(';')[0])).toEqual(['obj-2', 'obj-3', 'obj-4', 'obj-1']);
    } finally {
      download.mockRestore();
    }
  });

  it.each([{ loading: true }, { isLoadingMore: true }, { cardsReady: false }, { isRefreshing: true },
    { cardsError: true }, { cards: [] }])('aucun fichier si les résultats sont indisponibles %j', async props => {
    const user = userEvent.setup();
    const create = jest.fn();
    const revoke = jest.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
    const download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const view = renderTable();
      const button = screen.getByRole('button', { name: /CSV/ });
      button.focus();
      expect(button).toHaveFocus();
      // Le focus précède la transition vers les résultats indisponibles.
      view.rerender(<ResultsTableView cards={CARDS} loading={false} cardsReady {...props} />);
      expect(button).toBeDisabled();
      await user.keyboard('[Enter][Space]');
      fireEvent.click(button);
      expect(create).not.toHaveBeenCalled();
      expect(download).not.toHaveBeenCalled();
      expect(revoke).not.toHaveBeenCalled();
    } finally {
      download.mockRestore();
    }
  });

  it('exporte le CSV des colonnes visibles', () => {
    const createObjectURL = jest.fn(() => 'blob:mock');
    const revokeObjectURL = jest.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });

    renderTable();
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');
  });

});
