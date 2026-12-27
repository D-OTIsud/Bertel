// TopBar — repères et recherche générale. Le filtre d'Explorer et de l'annuaire CRM vit dans
// la page (PageSearch.test.tsx).
import type { ReactNode } from 'react';
import { render as rtlRender, screen, fireEvent, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TopBar } from './TopBar';
import { useExplorerStore } from '../../store/explorer-store';
import { useCrmSearchStore } from '../../store/crm-search-store';
import { useUiStore } from '../../store/ui-store';
import { useSessionStore } from '../../store/session-store';
import { searchObjectsByName } from '../../services/name-search';

const pathnameMock = jest.fn<string, []>();
const push = jest.fn();
jest.mock('next/navigation', () => ({ usePathname: () => pathnameMock(), useRouter: () => ({ push }) }));
// Le bouton « Créer une fiche » sonde les permissions (réseau) : hors sujet ici.
jest.mock('../../features/object-editor/create/CreateObjectButton', () => ({
  CreateObjectButton: () => null,
}));
jest.mock('./LivePresenceIndicator', () => ({ LivePresenceIndicator: () => <span data-testid="live-presence" /> }));
// Le menu de concordances (spec 2026-08-26) interroge le serveur : on borne au service.
jest.mock('../../services/name-search', () => ({
  ...jest.requireActual('../../services/name-search'),
  searchObjectsByName: jest.fn().mockResolvedValue([]),
}));

const searchObjectsByNameMock = searchObjectsByName as jest.MockedFunction<typeof searchObjectsByName>;

// Depuis la spec 2026-08-26 la TopBar consomme un hook TanStack Query (les concordances
// directes) : sans Provider elle ne monte plus du tout.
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

describe('TopBar — présence autorisée', () => {
  afterEach(() => act(() => useSessionStore.setState(useSessionStore.getInitialState(), true)));

  it.each([
    ['personnel affilié', {}, true],
    ['découverte publique', { isSandboxDiscovery: true, isTestRealm: true }, false],
    ['personnel sans affiliation', { orgId: null }, false],
    ['démo locale', { demoMode: true, authAuthority: null }, true],
  ] as const)('affiche la pastille selon la session %s', (_label, override, visible) => {
    useSessionStore.setState({
      status: 'ready', role: 'tourism_agent', userId: 'u-me', orgId: 'ORG-OTI', demoMode: false,
      isSandboxDiscovery: false, isTestRealm: false, authAuthority: { userId: 'u-me', epoch: 1, hydrated: true },
      ...override,
    });
    pathnameMock.mockReturnValue('/explorer');
    render(<TopBar />);
    expect(Boolean(screen.queryByTestId('live-presence'))).toBe(visible);
  });
});

describe('TopBar — repères de la barre', () => {
  afterEach(() => {
    delete (window.navigator as { platform?: string }).platform;
  });

  // Audit 3.4 : la fiche s'ouvre par-dessus la page sans la décaler.
  it('n’ajoute pas de bandeau quand une fiche est ouverte', () => {
    pathnameMock.mockReturnValue('/explorer');
    useUiStore.setState({ drawerObjectId: 'HOTRUN0000000001' });
    render(<TopBar />);
    expect(screen.queryByText('Fiche ouverte')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Fermer la fiche' })).not.toBeInTheDocument();
  });

  it('n’affiche plus la date et l’heure de l’ordinateur', () => {
    pathnameMock.mockReturnValue('/explorer');
    const { container } = render(<TopBar />);
    expect(container.querySelector('time')).toBeNull();
  });

  it.each([
    ['Win32', 'Ctrl K'],
    ['MacIntel', '⌘K'],
  ])('sur %s, le raccourci de la palette se lit « %s »', (platform, shortcut) => {
    Object.defineProperty(window.navigator, 'platform', { value: platform, configurable: true });
    pathnameMock.mockReturnValue('/explorer');
    render(<TopBar />);
    expect(screen.getByRole('button', { name: 'Ouvrir la palette de commandes (Ctrl+K)' })).toHaveTextContent(shortcut);
  });
});

describe('TopBar — une seule recherche, la même partout', () => {
  it.each(['/dashboard', '/explorer', '/crm', '/listes/id', '/aide'])('même champ sur %s', (path) => {
    pathnameMock.mockReturnValue(path);
    render(<TopBar />);
    const input = screen.getByRole('combobox', { name: 'Rechercher des fiches' });
    expect(input).toHaveAttribute('placeholder', 'Nom, ville…');
    expect(screen.queryByRole('link', { name: 'Ouvrir Explorer' })).not.toBeInTheDocument();
  });

  it('la page des listes garde sa seule recherche de liste', () => {
    pathnameMock.mockReturnValue('/listes');
    render(<TopBar />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('sur l’Explorer : une fiche choisie s’ouvre sur place et le terme validé filtre la page', async () => {
    pathnameMock.mockReturnValue('/explorer');
    searchObjectsByNameMock.mockResolvedValue([{
      id: 'HLORUN00000001CA', name: 'Le Jardin Créole', type: 'HLO',
      status: 'published', city: 'Saint-Joseph', imageUrl: null,
    }]);
    render(<TopBar />);
    const input = screen.getByRole('combobox');
    act(() => { input.focus(); });
    fireEvent.change(input, { target: { value: 'jardin' } });
    fireEvent.click(await screen.findByRole('option', { name: /Le Jardin Créole/ }));
    expect(useUiStore.getState().drawerObjectId).toBe('HLORUN00000001CA');
    fireEvent.change(input, { target: { value: 'cilaos' } });
    fireEvent.click(screen.getByRole('option', { name: /Voir les résultats/ }));
    expect(useExplorerStore.getState().common.search).toBe('cilaos');
    expect(push).not.toHaveBeenCalled();
  });
});

describe('TopBar — recherche globale hors Explorer', () => {
  const match = {
    id: 'fi/c&1', name: 'Maison Basalte', type: 'HLO', status: 'published',
    city: 'Saint-Pierre', imageUrl: null,
  };

  function show() {
    render(<TopBar />);
    const input = screen.getByRole('combobox');
    act(() => { input.focus(); });
    return input;
  }

  beforeEach(() => {
    pathnameMock.mockReturnValue('/aide');
    useExplorerStore.getState().setSearch('filtre précédent');
  });

  it.each(['/aide', '/listes/id', '/moderation'])('ne modifie aucun filtre avant validation sur %s', (path) => {
    pathnameMock.mockReturnValue(path);
    const input = show();
    fireEvent.change(input, { target: { value: '  Basalte  ' } });
    expect(useExplorerStore.getState().common.search).toBe('filtre précédent');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    const explore = screen.getByRole('option', { name: /Voir les résultats pour «\sBasalte\s»/ });
    expect(explore).toHaveTextContent('Entrée');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(push).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/explorer');
    expect(useExplorerStore.getState().common.search).toBe('Basalte');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('ne confond pas une absence de nom avec une recherche complète sans résultat', async () => {
    const input = show();
    fireEvent.change(input, { target: { value: 'Saint-Pierre' } });
    expect(screen.queryByText(/Aucun nom/)).not.toBeInTheDocument();
    expect((await screen.findAllByText(/Aucun nom de fiche ne correspond/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('option', { name: /dans l’aide/ })).toBeVisible();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/explorer');
    expect(useExplorerStore.getState().common.search).toBe('Saint-Pierre');
  });

  it('distingue une panne et ne laisse pas ouvrir la suggestion du mot précédent', async () => {
    searchObjectsByNameMock.mockResolvedValueOnce([match]).mockRejectedValueOnce(new Error('indisponible'));
    const input = show();
    fireEvent.change(input, { target: { value: 'Basalte' } });
    await screen.findByRole('option', { name: /Maison/ });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveAttribute('aria-activedescendant');
    fireEvent.change(input, { target: { value: 'Cilaos' } });
    expect(input).not.toHaveAttribute('aria-activedescendant');
    expect(screen.queryByRole('option', { name: /Maison/ })).not.toBeInTheDocument();
    expect((await screen.findAllByText('Suggestions indisponibles.')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Aucun nom/)).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Maison/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Voir les résultats/ }));
    expect(push).toHaveBeenCalledWith('/explorer');
    expect(useExplorerStore.getState().common.search).toBe('Cilaos');
  });

  it('garde la ligne visée quand des fiches arrivent après la flèche', async () => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    const input = show();
    fireEvent.change(input, { target: { value: 'Basalte' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const explore = screen.getByRole('option', { name: /Voir les résultats/ });
    expect(explore).toHaveAttribute('aria-selected', 'true');
    await screen.findByRole('option', { name: /Maison/ });
    expect(input).toHaveAttribute('aria-activedescendant', explore.id);
    expect(explore).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/explorer');
  });

  it('ouvre la fiche par son lien, sans changer les filtres', async () => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    const input = show();
    fireEvent.change(input, { target: { value: 'Basalte' } });
    const option = await screen.findByRole('option', { name: /Maison/ });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveAttribute('aria-activedescendant', option.id);
    expect(option).toHaveTextContent('Entrée');
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/explorer?fiche=fi%2Fc%261');
    expect(useExplorerStore.getState().common.search).toBe('filtre précédent');
  });

  it('préserve le tiroir local du propriétaire qui ne peut pas accéder à Explorer', async () => {
    useSessionStore.setState({ role: 'owner' });
    searchObjectsByNameMock.mockResolvedValue([match]);
    const input = show();
    fireEvent.change(input, { target: { value: 'Basalte' } });
    const option = await screen.findByRole('option', { name: /Maison/ });
    expect(screen.queryByText(/ouverture dans Explorer/)).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Voir les résultats/ })).not.toBeInTheDocument();
    fireEvent.click(option);
    expect(useUiStore.getState().drawerObjectId).toBe(match.id);
    expect(push).not.toHaveBeenCalled();
  });

  it('Échap ferme, Échap efface, Tab quitte, le bouton d’effacement restitue le focus', () => {
    const input = show();
    fireEvent.change(input, { target: { value: 'B' } });
    expect(screen.getByText(/au moins deux caractères/)).toBeVisible();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('B');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'Basalte' } });
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true);
    expect(input).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Effacer la recherche de fiches' }));
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    expect(push).not.toHaveBeenCalled();
    expect(useExplorerStore.getState().common.search).toBe('filtre précédent');
  });

  it('abandonne le brouillon en cas de changement de session', () => {
    const input = show();
    fireEvent.change(input, { target: { value: 'Basalte' } });
    act(() => useSessionStore.setState({ userId: 'autre' }));
    expect(screen.getByRole('combobox')).toHaveValue('');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
