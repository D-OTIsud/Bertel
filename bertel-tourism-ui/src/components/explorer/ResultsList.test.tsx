import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ResultsList } from './ResultsList';
import { useExplorerStore } from '../../store/explorer-store';
import { useUiStore } from '../../store/ui-store';
import type { ObjectCard } from '../../types/domain';

function makeCard(overrides: Partial<ObjectCard> = {}): ObjectCard {
  return {
    id: 'o1',
    type: 'HLO',
    name: 'A RaNd O',
    open_now: true,
    location: { city: 'Entre-Deux' },
    labels: [],
    tagChips: [],
    ...overrides,
  } as ObjectCard;
}

// ResultsList precharge la fiche au survol (usePrefetchObjectDetail), donc il
// lui faut un QueryClientProvider comme au runtime.
function renderResultsList(props: Partial<Parameters<typeof ResultsList>[0]> & { cards: ObjectCard[] }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ResultsList loading={false} {...props} />
    </QueryClientProvider>,
  );
}

describe('ResultsList', () => {
  beforeEach(() => {
    useExplorerStore.setState({ selectedObjectIds: [], selectedCardId: null, hoveredCardId: null });
    useUiStore.setState({ drawerObjectId: null });
  });

  it('renders one card per entry with no sections when no label rank data is present', () => {
    renderResultsList({ cards: [makeCard({ id: 'a' }), makeCard({ id: 'b' })] });
    expect(document.getElementById('result-card-a')).not.toBeNull();
    expect(document.getElementById('result-card-b')).not.toBeNull();
    expect(screen.queryByText(/Établissements labellisés/)).toBeNull();
  });

  it('en pleine largeur, nomme les colonnes au-dessus des fiches (audit 3.2)', () => {
    const { container } = renderResultsList({ cards: [makeCard({ id: 'a' })] });
    const header = container.querySelector('.explorer-result-columns');
    expect(header).toHaveAttribute('aria-hidden', 'true');
    expect(header).toHaveTextContent('FicheÉtatDétailsTags');
  });

  it('propose « Effacer les filtres » quand aucune fiche ne correspond (audit 3.2)', () => {
    renderResultsList({ cards: [] });
    expect(screen.getByRole('button', { name: 'Effacer les filtres' })).toBeInTheDocument();
  });

  it('accorde le compteur : « 1 fiche » (audit §4)', () => {
    renderResultsList({ cards: [makeCard({ id: 'a' })] });
    expect(screen.getByText('1 fiche')).toBeInTheDocument();
  });

  it('shows the corpus total (totalCount) in the header, not just the loaded card count', () => {
    // Infinite scroll: only 2 cards are loaded but the corpus has 137 — the header must
    // announce the real total, matching the map, not the number of loaded rows.
    renderResultsList({ cards: [makeCard({ id: 'a' }), makeCard({ id: 'b' })], totalCount: 137 });
    expect(screen.getByText('137 fiches')).toBeInTheDocument();
    expect(screen.queryByText('2 fiches')).toBeNull();
  });

  it('falls back to the loaded card count when no totalCount is provided', () => {
    renderResultsList({ cards: [makeCard({ id: 'a' }), makeCard({ id: 'b' })] });
    expect(screen.getByText('2 fiches')).toBeInTheDocument();
  });

  it('renders labelled and equivalent section headers when the ranked-label filter surfaces both', () => {
    const cards = [
      makeCard({ id: 'lab', label_match: { scheme_code: 'LBL_CLEF_VERTE', rank: 0, source: 'certified_label', evidence_count: 1 } }),
      makeCard({ id: 'eq', label_match: { scheme_code: 'LBL_CLEF_VERTE', rank: 1, source: 'sustainability_action', evidence_count: 1 } }),
    ];
    renderResultsList({ cards, labelRankCounts: { labelled: 1, equivalent: 1 } });

    const labelled = screen.getByText(/Établissements labellisés/);
    const equivalent = screen.getByText(/Aussi pertinents — actions compatibles/);
    expect(labelled).toBeInTheDocument();
    expect(equivalent).toBeInTheDocument();
    // The "labellisés" header must precede the "equivalent" header in document order.
    expect(labelled.compareDocumentPosition(equivalent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Both cards still render under their respective section.
    expect(document.getElementById('result-card-lab')).not.toBeNull();
    expect(document.getElementById('result-card-eq')).not.toBeNull();
  });

  it('renders grade sections highest-first and collapses a section on header click when gradeSection is set', async () => {
    const user = userEvent.setup();
    const cards = [
      makeCard({ id: 'three-star', name: 'Trois Etoiles', badges: [{ code: 'meuble_stars:3' }] }),
      makeCard({ id: 'five-star', name: 'Cinq Etoiles', badges: [{ code: 'meuble_stars:5' }] }),
    ];
    renderResultsList({
      cards,
      gradeSection: {
        schemeCode: 'meuble_stars',
        values: [
          { code: '1', name: '1 etoile' },
          { code: '2', name: '2 etoiles' },
          { code: '3', name: '3 etoiles' },
          { code: '4', name: '4 etoiles' },
          { code: '5', name: '5 etoiles' },
        ],
      },
    });

    const fiveStarHeader = screen.getByText('5 etoiles');
    const threeStarHeader = screen.getByText('3 etoiles');
    expect(fiveStarHeader).toBeInTheDocument();
    expect(threeStarHeader).toBeInTheDocument();
    // 5 etoiles (highest grade) must precede 3 etoiles in document order.
    expect(fiveStarHeader.compareDocumentPosition(threeStarHeader) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(document.getElementById('result-card-five-star')).not.toBeNull();
    expect(document.getElementById('result-card-three-star')).not.toBeNull();

    // Clicking the "5 etoiles" section header collapses its cards.
    const fiveStarHeaderButton = screen.getByRole('button', { name: /5 etoiles/, expanded: true });
    await user.click(fiveStarHeaderButton);
    expect(fiveStarHeaderButton).toHaveAttribute('aria-expanded', 'false');

    expect(document.getElementById('result-card-five-star')).toBeNull();
    // The other section stays expanded.
    expect(document.getElementById('result-card-three-star')).not.toBeNull();
    await user.keyboard('{Enter}');
    expect(fiveStarHeaderButton).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('result-card-five-star')).not.toBeNull();
  });
});
