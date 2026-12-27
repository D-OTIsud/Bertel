// PageSearch — le filtre de la page, posé dans la page (3.1-b). Explorer et CRM ont chacun leur
// état : les deux recherches ne doivent JAMAIS se contaminer.
import type { ReactNode } from 'react';
import { render as rtlRender, screen, fireEvent, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PageSearch } from './PageSearch';
import { useExplorerStore } from '../../store/explorer-store';
import { useCrmSearchStore } from '../../store/crm-search-store';
import { useUiStore } from '../../store/ui-store';
import { useSessionStore } from '../../store/session-store';
import { searchObjectsByName } from '../../services/name-search';
import { NameMatchBand } from '../explorer/NameMatchBand';

// Le menu de concordances (spec 2026-08-26) interroge le serveur : on borne au service.
jest.mock('../../services/name-search', () => ({
  ...jest.requireActual('../../services/name-search'),
  searchObjectsByName: jest.fn().mockResolvedValue([]),
}));

const searchObjectsByNameMock = searchObjectsByName as jest.MockedFunction<typeof searchObjectsByName>;
const EXPLORER_FIELD = 'Filtrer les résultats';

function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return rtlRender(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  searchObjectsByNameMock.mockResolvedValue([]);
  useCrmSearchStore.setState({ search: '' });
  useExplorerStore.getState().resetAll();
  useSessionStore.setState(useSessionStore.getInitialState(), true);
  useUiStore.getState().closeDrawer();
});

describe('PageSearch — cible du champ', () => {
  it('CRM : la frappe alimente la recherche acteurs et NE touche PAS celle de l’Explorer', () => {
    render(<PageSearch isCrm />);
    fireEvent.change(screen.getByLabelText('Rechercher un acteur'), { target: { value: 'hoareau' } });
    expect(useCrmSearchStore.getState().search).toBe('hoareau');
    expect(useExplorerStore.getState().common.search).toBe('');
  });

  it('Explorer : la frappe filtre les résultats et NE touche PAS la recherche CRM', () => {
    render(<PageSearch isCrm={false} />);
    fireEvent.change(screen.getByLabelText(EXPLORER_FIELD), { target: { value: 'cilaos' } });
    expect(useExplorerStore.getState().common.search).toBe('cilaos');
    expect(useCrmSearchStore.getState().search).toBe('');
  });

  it('dit ce que chaque champ filtre', () => {
    render(<><PageSearch isCrm /><PageSearch isCrm={false} /></>);
    expect(screen.getByLabelText('Rechercher un acteur')).toHaveAttribute(
      'placeholder',
      'Rechercher un acteur : nom, prénom, établissement, téléphone, e-mail…',
    );
    expect(screen.getByLabelText(EXPLORER_FIELD)).toHaveAttribute('placeholder', 'Filtrer : nom, ville, équipement, plat, label…');
    // La palette de commandes reste celle de la barre du haut.
    expect(screen.queryByRole('button', { name: /palette de commandes/i })).not.toBeInTheDocument();
  });

  it.each([true, false])('garde une couleur de saisie lisible (CRM : %s)', (isCrm) => {
    render(<PageSearch isCrm={isCrm} />);
    const input = screen.getByRole(isCrm ? 'searchbox' : 'combobox');
    // Dans le thème Bertel, text-base applique aussi la couleur du fond (--bg).
    expect(input).not.toHaveClass('text-base');
    expect(input).toHaveClass('text-[1rem]', 'text-ink', 'focus-visible:outline-none');
    expect(input.closest('div')).toHaveClass('focus-within:outline', 'focus-within:outline-offset-2');
  });

  it('rend la valeur du store correspondant à la page', () => {
    useCrmSearchStore.setState({ search: 'payet' });
    useExplorerStore.getState().setSearch('saint-pierre');
    render(<><PageSearch isCrm /><PageSearch isCrm={false} /></>);
    expect(screen.getByLabelText('Rechercher un acteur')).toHaveValue('payet');
    expect(screen.getByLabelText(EXPLORER_FIELD)).toHaveValue('saint-pierre');
  });
});

// Concordances directes (spec 2026-08-26) — choisir une fiche est de la NAVIGATION : elle ne
// doit RIEN changer aux filtres, sans quoi l'utilisateur perdrait sa recherche en cours.
describe('PageSearch — menu de concordances directes', () => {
  const match = {
    id: 'HLORUN00000001CA',
    name: 'Le Jardin Créole',
    type: 'HLO',
    status: 'published',
    city: 'Saint-Joseph',
    imageUrl: null,
  };

  it('atteint et révèle la dernière concordance avec Flèche haut, puis boucle dans les deux sens', async () => {
    const matches = Array.from({ length: 8 }, (_, i) => ({ ...match, name: `Jardin ${i}`, id: `id-${i}` }));
    searchObjectsByNameMock.mockResolvedValue(matches);
    useExplorerStore.getState().setSearch('jardin');
    render(<PageSearch isCrm={false} />);
    const input = screen.getByLabelText(EXPLORER_FIELD);
    act(() => { input.focus(); });
    const options = await screen.findAllByRole('option');
    for (const option of options) option.scrollIntoView = jest.fn();
    for (const [key, index] of [['ArrowUp', 7], ['ArrowDown', 0], ['ArrowUp', 7]] as const) {
      fireEvent.keyDown(input, { key });
      expect(input).toHaveFocus();
      expect(input).toHaveAttribute('aria-activedescendant', options[index].id);
      expect(options[index]).toHaveAttribute('aria-selected', 'true');
      expect(options[index].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'instant' });
    }
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useUiStore.getState().drawerObjectId).toBe('id-7');
  });

  it('choisir une concordance ouvre la fiche SANS toucher aux filtres', async () => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    useExplorerStore.getState().setSearch('le jardin');
    render(<PageSearch isCrm={false} />);
    fireEvent.focus(screen.getByLabelText(EXPLORER_FIELD));
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Le Jardin Créole/ }));
    expect(useUiStore.getState().drawerObjectId).toBe('HLORUN00000001CA');
    expect(useExplorerStore.getState().common.search).toBe('le jardin');
  });

  it('annonce la combobox aux lecteurs d’écran', async () => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    useExplorerStore.getState().setSearch('le jardin');
    render(<PageSearch isCrm={false} />);
    const input = screen.getByLabelText(EXPLORER_FIELD);
    expect(input).toHaveAttribute('role', 'combobox');
    fireEvent.focus(input);
    await screen.findByRole('option', { name: /Le Jardin Créole/ });
    expect(input).toHaveAttribute('aria-expanded', 'true');
  });

  it('CRM : aucun menu de concordances, et le service n’est jamais appelé', () => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    useCrmSearchStore.setState({ search: 'hoareau' });
    render(<PageSearch isCrm />);
    fireEvent.focus(screen.getByLabelText('Rechercher un acteur'));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByLabelText('Rechercher un acteur')).not.toHaveAttribute('role', 'combobox');
    expect(searchObjectsByNameMock).not.toHaveBeenCalled();
  });

  it.each(['Escape', 'Enter', 'pick'] as const)('rouvre le menu à la frappe après %s sans perdre le focus', async (close) => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    useExplorerStore.getState().setSearch('jardin');
    render(<PageSearch isCrm={false} />);
    const input = screen.getByLabelText(EXPLORER_FIELD);
    fireEvent.focus(input);
    const option = await screen.findByRole('option', { name: /Le Jardin Créole/ });

    if (close === 'pick') fireEvent.mouseDown(option);
    else fireEvent.keyDown(input, { key: close });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input).toHaveAttribute('aria-expanded', 'false');

    // Pas de nouvel événement focus entre la fermeture et cette frappe.
    fireEvent.change(input, { target: { value: 'jardi' } });
    await screen.findByRole('option', { name: /Le Jardin Créole/ });
    expect(input).toHaveAttribute('aria-expanded', 'true');
  });

  it('aligne menu et bandeau sur Hors ligne sans une seconde requête ni brouillon parasite', async () => {
    const hidden = { ...match, id: 'hidden', name: 'Le Margouillat', status: 'hidden' };
    const draft = { ...match, id: 'draft', name: "ESCAL’RUN — Appart Margouillat", status: 'draft' };
    const published = { ...match, id: 'published', name: 'Margouillat Jardin', status: 'published' };
    searchObjectsByNameMock.mockImplementation(async (_term, _signal, statuses) => (
      [draft, published, hidden].filter((row) => statuses == null || statuses.includes(row.status as 'draft' | 'published' | 'hidden'))
    ));
    useSessionStore.setState({ canEditObjects: true });
    useExplorerStore.getState().setStatuses(['hidden']);
    useExplorerStore.getState().setSearch('margouillat');
    render(<><PageSearch isCrm={false} /><NameMatchBand /></>);

    fireEvent.focus(screen.getByLabelText(EXPLORER_FIELD));
    await screen.findByRole('option', { name: /Le Margouillat/ });
    expect(screen.getByRole('button', { name: /Le Margouillat/ })).toHaveTextContent('Hors ligne');
    expect(screen.queryByText(draft.name)).not.toBeInTheDocument();
    expect(screen.queryByText(published.name)).not.toBeInTheDocument();
    expect(searchObjectsByNameMock).toHaveBeenCalledTimes(1);
    expect(searchObjectsByNameMock).toHaveBeenCalledWith('margouillat', expect.any(AbortSignal), ['hidden']);

    act(() => useExplorerStore.getState().setStatuses(['published']));
    expect(screen.queryByRole('option', { name: /Le Margouillat/ })).not.toBeInTheDocument();
    await screen.findByRole('option', { name: /Margouillat Jardin/ });
    expect(screen.getByRole('button', { name: /Margouillat Jardin/ })).toBeInTheDocument();
    expect(screen.queryByText(hidden.name)).not.toBeInTheDocument();
    expect(searchObjectsByNameMock).toHaveBeenCalledTimes(2);
    expect(searchObjectsByNameMock).toHaveBeenLastCalledWith('margouillat', expect.any(AbortSignal), ['published']);
  });
});
