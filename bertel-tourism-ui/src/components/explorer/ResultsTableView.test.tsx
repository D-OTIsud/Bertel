import { act, render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ResultsTableView } from './ResultsTableView';
import { useExplorerStore } from '../../store/explorer-store';
import { DEFAULT_TABLE_COLUMNS, useExplorerViewStore } from '../../store/explorer-view-store';
import { useUiStore } from '../../store/ui-store';
import type { ObjectCard } from '../../types/domain';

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
  return render(<ResultsTableView cards={CARDS} loading={false} {...props} />);
}

describe('ResultsTableView (D17 — table dense Explorer)', () => {
  beforeEach(() => {
    useExplorerStore.setState({ selectedObjectIds: [], visibleObjectIds: [] });
    useExplorerStore.getState().setSearch('');
    useExplorerViewStore.setState({
      viewMode: 'table',
      tableColumns: [...DEFAULT_TABLE_COLUMNS],
      tableDensity: 'confort',
      tableSort: null,
    });
    useUiStore.setState({ drawerObjectId: null });
  });

  it('rend une ligne par carte avec les colonnes par défaut', () => {
    renderTable();
    expect(screen.getByRole('columnheader', { name: /Nom/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Commune/ })).toBeInTheDocument();
    expect(screen.getByText('Le Tampon')).toBeInTheDocument();
    expect(screen.getByText('Publiée')).toBeInTheDocument();
    expect(screen.getByText('Brouillon')).toBeInTheDocument();
    // 1 ligne d'en-tête + 2 lignes de données
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('dit le tri en vigueur : nom par défaut, pertinence en recherche, colonne choisie', () => {
    renderTable();
    expect(screen.getByText('Tri : nom (A → Z)')).toBeInTheDocument();
    act(() => useExplorerStore.getState().setSearch('volcan'));
    expect(screen.getByText('Tri : pertinence')).toBeInTheDocument();
    act(() => useExplorerViewStore.getState().cycleTableSort('city'));
    expect(screen.getByText('Tri : commune, croissant')).toBeInTheDocument();
    act(() => useExplorerViewStore.getState().cycleTableSort('city'));
    expect(screen.getByText('Tri : commune, décroissant')).toBeInTheDocument();
  });

  it('affiche le total du corpus (totalCount) dans l’en-tête, pas seulement les lignes chargées', () => {
    renderTable({ totalCount: 137 });
    expect(screen.getByText('137 fiches')).toBeInTheDocument();
    expect(screen.queryByText('2 fiches')).toBeNull();
  });

  it('retombe sur le nombre de lignes chargées quand aucun totalCount n’est fourni', () => {
    renderTable();
    expect(screen.getByText('2 fiches')).toBeInTheDocument();
  });

  it('le clic sur l’en-tête Nom cycle asc → desc et réordonne les lignes', () => {
    renderTable();
    const sortByName = screen.getByRole('button', { name: 'Nom' });

    fireEvent.click(sortByName);
    let rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Auberge du Volcan')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Nom/ })).toHaveAttribute('aria-sort', 'ascending');

    fireEvent.click(sortByName);
    rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Zot Table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Nom/ })).toHaveAttribute('aria-sort', 'descending');
  });

  it('la case d’une ligne ajoute/retire la fiche de la sélection partagée', () => {
    renderTable();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ajouter Auberge du Volcan à la sélection' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['obj-1']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Retirer Auberge du Volcan de la sélection' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual([]);
  });

  it('la case d’en-tête sélectionne toutes les fiches chargées puis vide', () => {
    renderTable();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner les fiches chargées' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['obj-1', 'obj-2']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Désélectionner les fiches chargées' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual([]);
  });

  it.each([
    { before: ['far'], after: ['far'] },
    { before: ['z', 'obj-2', 'y'], after: ['z', 'y'] },
  ])('retire les lignes chargées et conserve les fiches hors page $before', ({ before, after }) => {
    useExplorerStore.setState({ selectedObjectIds: before });
    renderTable();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner les fiches chargées' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual([...new Set([...before, 'obj-1', 'obj-2'])]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Désélectionner les fiches chargées' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(after);
  });

  it('Espace conserve le focus et retire uniquement les fiches chargées après un tri', async () => {
    const user = userEvent.setup();
    useExplorerStore.setState({ selectedObjectIds: ['z', 'obj-2', 'y'] });
    renderTable();
    const header = screen.getByRole('checkbox', { name: 'Sélectionner les fiches chargées' });
    header.focus();
    await user.keyboard('[Space]');
    expect(header).toHaveFocus();
    expect(header).toBeChecked();
    expect(header).toHaveAccessibleName('Désélectionner les fiches chargées');
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['z', 'obj-2', 'y', 'obj-1']);

    await user.dblClick(screen.getByRole('button', { name: 'Nom' }));
    expect(within(screen.getAllByRole('row')[1]).getByText('Zot Table')).toBeInTheDocument();
    expect(header).toBeChecked();
    header.focus();
    await user.keyboard('[Space]');
    expect(header).toHaveFocus();
    expect(header).not.toBeChecked();
    expect(header).toHaveAccessibleName('Sélectionner les fiches chargées');
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['z', 'y']);
  });

  it('recalcule la case quand une page supplémentaire arrive sans toucher au panier', async () => {
    const user = userEvent.setup();
    const before = ['far', 'obj-1', 'obj-2'];
    useExplorerStore.setState({ selectedObjectIds: before });
    const view = renderTable({ totalCount: 3 });
    const header = screen.getByRole('checkbox', { name: 'Désélectionner les fiches chargées' });
    expect(header).toBeChecked();
    const expanded = [...CARDS, { ...CARDS[0], id: 'obj-3', name: 'Gîte du Piton' }];
    view.rerender(<ResultsTableView cards={expanded} loading={false} totalCount={3} />);
    expect(header).not.toBeChecked();
    expect(header).toHaveAccessibleName('Sélectionner les fiches chargées');
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(before);
    await user.click(header);
    expect(header).toBeChecked();
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['far', 'obj-1', 'obj-2', 'obj-3']);
    await user.click(header);
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['far']);
  });

  it('retire aussi les fiches chargées dans une section repliée', async () => {
    const user = userEvent.setup();
    useExplorerStore.setState({ selectedObjectIds: ['far', 'obj-1', 'obj-2'] });
    renderTable({
      cards: CARDS.map((card, i) => ({ ...card, badges: [{ code: 'meuble_stars:' + (i + 1) }] })),
      gradeSection: {
        schemeCode: 'meuble_stars',
        values: [{ code: '1', name: '1 étoile' }, { code: '2', name: '2 étoiles' }],
      },
    });
    await user.click(screen.getByRole('button', { name: /2 étoiles/ }));
    expect(screen.queryByText('Zot Table')).not.toBeInTheDocument();
    expect(screen.getByText('Auberge du Volcan')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Désélectionner les fiches chargées' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['far']);
  });

  it('désactive la case d’en-tête sans résultat et conserve le panier', async () => {
    const user = userEvent.setup();
    useExplorerStore.setState({ selectedObjectIds: ['far'] });
    renderTable({ cards: [] });
    const header = screen.getByRole('checkbox', { name: 'Sélectionner les fiches chargées' });
    expect(header).toBeDisabled();
    expect(header).not.toBeChecked();
    await user.click(header);
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['far']);
  });

  it('conserve le contrôle CSV au clic après un retrait de la sélection', async () => {
    const user = userEvent.setup();
    const canExportNow = jest.fn(() => false);
    const download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      useExplorerStore.setState({ selectedObjectIds: ['far', 'obj-1', 'obj-2'] });
      renderTable({ canExportNow, totalCount: 120 });
      await user.click(screen.getByRole('checkbox', { name: 'Désélectionner les fiches chargées' }));
      expect(canExportNow).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'CSV · 2 fiches chargées sur 120' }));
      expect(canExportNow).toHaveBeenCalledTimes(1);
      expect(download).not.toHaveBeenCalled();
      expect(useExplorerStore.getState().selectedObjectIds).toEqual(['far']);
    } finally {
      download.mockRestore();
    }
  });

  it('le nom (bouton clavier) ouvre la fiche dans le drawer', () => {
    renderTable();
    fireEvent.click(screen.getByRole('button', { name: 'Auberge du Volcan' }));
    expect(useUiStore.getState().drawerObjectId).toBe('obj-1');
  });

  it('le gestionnaire de colonnes masque une colonne', () => {
    renderTable();
    fireEvent.click(screen.getByRole('button', { name: /Colonnes/ }));
    const manager = screen.getByRole('dialog', { name: 'Colonnes du tableau' });
    fireEvent.click(within(manager).getByRole('checkbox', { name: 'Commune' }));
    expect(screen.queryByRole('columnheader', { name: /Commune/ })).not.toBeInTheDocument();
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

  it('« Charger plus » appelle onLoadMore', () => {
    const onLoadMore = jest.fn();
    renderTable({ hasMore: true, onLoadMore });
    fireEvent.click(screen.getByRole('button', { name: 'Charger plus de résultats' }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('affiche deux lignes de groupe quand le filtre Label mélange labellisés et actions compatibles', () => {
    const rankedCards: ObjectCard[] = [
      {
        id: 'obj-labelled',
        type: 'HOT',
        name: 'Auberge du Volcan',
        status: 'published',
        rating: 4.2,
        review_count: 12,
        location: { city: 'Le Tampon' },
        updated_at: '2026-06-01T08:00:00Z',
        labels: ['3 étoiles'],
        label_match: { scheme_code: 'CLEF_VERTE', rank: 0, source: 'certified_label', evidence_count: 1 },
      },
      {
        id: 'obj-equivalent',
        type: 'RES',
        name: 'Zot Table',
        status: 'published',
        rating: null,
        location: { city: 'Cilaos' },
        updated_at: null,
        labels: [],
        label_match: { scheme_code: 'CLEF_VERTE', rank: 1, source: 'sustainability_action', evidence_count: 2 },
      },
    ];

    renderTable({ cards: rankedCards, labelRankCounts: { labelled: 1, equivalent: 1 } });

    const groupRows = document.querySelectorAll('tr.results-table__group-row');
    expect(groupRows).toHaveLength(2);
    expect(screen.getByText('Établissements labellisés')).toBeInTheDocument();
    expect(screen.getByText(/Aussi pertinents/)).toBeInTheDocument();
  });

  it('affiche les niveaux de classement (5 étoiles en premier) et replie une section au clic quand gradeSection est fourni', () => {
    const gradedCards: ObjectCard[] = [
      {
        id: 'obj-3star',
        type: 'HOT',
        name: 'Trois Etoiles',
        status: 'published',
        rating: null,
        location: { city: 'Le Tampon' },
        updated_at: null,
        labels: [],
        badges: [{ code: 'meuble_stars:3' }],
      },
      {
        id: 'obj-5star',
        type: 'HOT',
        name: 'Cinq Etoiles',
        status: 'published',
        rating: null,
        location: { city: 'Cilaos' },
        updated_at: null,
        labels: [],
        badges: [{ code: 'meuble_stars:5' }],
      },
    ];

    renderTable({
      cards: gradedCards,
      gradeSection: {
        schemeCode: 'meuble_stars',
        values: [
          { code: '1', name: '1 étoile' },
          { code: '2', name: '2 étoiles' },
          { code: '3', name: '3 étoiles' },
          { code: '4', name: '4 étoiles' },
          { code: '5', name: '5 étoiles' },
        ],
      },
    });

    const groupRows = document.querySelectorAll('tr.results-table__group-row');
    expect(groupRows).toHaveLength(2);
    const fiveStarHeader = screen.getByText('5 étoiles');
    const threeStarHeader = screen.getByText('3 étoiles');
    expect(fiveStarHeader).toBeInTheDocument();
    expect(threeStarHeader).toBeInTheDocument();
    // 5 étoiles (niveau le plus haut) doit précéder 3 étoiles dans l'ordre du document.
    expect(fiveStarHeader.compareDocumentPosition(threeStarHeader) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(screen.getByText('Cinq Etoiles')).toBeInTheDocument();
    expect(screen.getByText('Trois Etoiles')).toBeInTheDocument();

    // Clic sur l'en-tête « 5 étoiles » replie ses lignes.
    const fiveStarHeaderButton = fiveStarHeader.closest('button');
    expect(fiveStarHeaderButton).not.toBeNull();
    fireEvent.click(fiveStarHeaderButton as HTMLButtonElement);

    expect(screen.queryByText('Cinq Etoiles')).not.toBeInTheDocument();
    // L'autre section reste dépliée.
    expect(screen.getByText('Trois Etoiles')).toBeInTheDocument();
  });
});
