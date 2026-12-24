// TopBar — le champ de recherche change de CIBLE selon la page (PO 2026-07-27).
// L'enjeu du test : les deux recherches (Explorer / CRM) ne doivent JAMAIS se contaminer.
// Écrire la recherche CRM dans le store Explorer casserait la conservation de la recherche
// Explorer au retour sur l'Explorer.
import type { ReactNode } from 'react';
import { render as rtlRender, screen, fireEvent, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TopBar } from './TopBar';
import { useExplorerStore } from '../../store/explorer-store';
import { useCrmSearchStore } from '../../store/crm-search-store';
import { useUiStore } from '../../store/ui-store';
import { useSessionStore } from '../../store/session-store';
import { searchObjectsByName } from '../../services/name-search';
import { NameMatchBand } from '../explorer/NameMatchBand';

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

describe('TopBar — cible du champ de recherche', () => {
  it('sur /crm : la frappe alimente la recherche CRM et NE touche PAS celle de l’Explorer', () => {
    pathnameMock.mockReturnValue('/crm');
    render(<TopBar />);

    fireEvent.change(screen.getByLabelText('Rechercher un acteur'), { target: { value: 'hoareau' } });

    expect(useCrmSearchStore.getState().search).toBe('hoareau');
    expect(useExplorerStore.getState().common.search).toBe('');
  });

  it.each([
    ['/crm', 'Rechercher un acteur'],
    ['/explorer', 'Rechercher une fiche'],
  ])('conserve une couleur de saisie lisible dans la recherche directe de %s', (route, label) => {
    pathnameMock.mockReturnValue(route);
    render(<TopBar />);
    const input = screen.getByLabelText(label);
    // Dans le thème Bertel, text-base applique aussi la couleur du fond (--bg).
    expect(input).not.toHaveClass('text-base');
    expect(input).toHaveClass('text-[1rem]', 'text-ink', 'focus-visible:outline-none');
    expect(input.closest('div')).toHaveClass('focus-within:outline', 'focus-within:outline-offset-2');
  });

  it('distingue la recherche de fiche sur /listes sans changer la composition', () => {
    pathnameMock.mockReturnValue('/listes');
    const { unmount } = render(<TopBar />);
    const label = screen.getByText('Rechercher une fiche');
    const input = screen.getByRole('combobox', { name: 'Rechercher une fiche' });
    expect(label).toHaveAttribute('for', input.id);
    expect(input).toHaveAttribute('placeholder', 'Nom, ville…');
    unmount();
    pathnameMock.mockReturnValue('/listes/id');
    render(<TopBar />);
    expect(screen.queryByText('Rechercher une fiche')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveAttribute('placeholder', expect.stringContaining('équipement'));
  });

  it('hors /crm : la frappe alimente l’Explorer et NE touche PAS la recherche CRM', () => {
    pathnameMock.mockReturnValue('/explorer');
    render(<TopBar />);

    fireEvent.change(screen.getByLabelText('Rechercher une fiche'), { target: { value: 'cilaos' } });

    expect(useExplorerStore.getState().common.search).toBe('cilaos');
    expect(useCrmSearchStore.getState().search).toBe('');
  });

  it('affiche un placeholder qui annonce le périmètre réel de la recherche acteurs', () => {
    pathnameMock.mockReturnValue('/crm');
    render(<TopBar />);
    const input = screen.getByLabelText('Rechercher un acteur');
    expect(input).toHaveAttribute(
      'placeholder',
      'Rechercher un acteur : nom, prénom, établissement, téléphone, e-mail…',
    );
  });

  it('rend la valeur du store correspondant à la page (pas celle de l’autre)', () => {
    useCrmSearchStore.setState({ search: 'payet' });
    useExplorerStore.getState().setSearch('saint-pierre');

    pathnameMock.mockReturnValue('/crm');
    const { unmount } = render(<TopBar />);
    expect(screen.getByLabelText('Rechercher un acteur')).toHaveValue('payet');
    unmount();

    pathnameMock.mockReturnValue('/dashboard');
    render(<TopBar />);
    expect(screen.getByLabelText('Rechercher une fiche dans Explorer')).toHaveValue('saint-pierre');
  });
});

// Concordances directes (spec 2026-08-26) — l'enjeu : choisir une fiche est de la
// NAVIGATION. Elle ne doit RIEN changer aux filtres, sans quoi l'utilisateur perdrait
// la recherche en cours en cliquant sur une suggestion.
describe('TopBar — menu de concordances directes', () => {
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
    pathnameMock.mockReturnValue('/explorer');
    useExplorerStore.getState().setSearch('jardin');
    render(<TopBar />);
    const input = screen.getByLabelText('Rechercher une fiche');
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

  it('sur l’Explorer : choisir une concordance ouvre la fiche SANS toucher aux filtres', async () => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    pathnameMock.mockReturnValue('/explorer');
    useExplorerStore.getState().setSearch('le jardin');
    render(<TopBar />);

    fireEvent.focus(screen.getByLabelText('Rechercher une fiche'));
    const option = await screen.findByRole('option', { name: /Le Jardin Créole/ });
    fireEvent.mouseDown(option);

    expect(useUiStore.getState().drawerObjectId).toBe('HLORUN00000001CA');
    // Le terme de recherche est INCHANGÉ : les filtres n'ont pas bougé.
    expect(useExplorerStore.getState().common.search).toBe('le jardin');
  });

  it('sur l’Explorer : le champ annonce la combobox aux lecteurs d’écran', async () => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    pathnameMock.mockReturnValue('/explorer');
    useExplorerStore.getState().setSearch('le jardin');
    render(<TopBar />);

    const input = screen.getByLabelText('Rechercher une fiche');
    expect(input).toHaveAttribute('role', 'combobox');
    fireEvent.focus(input);
    await screen.findByRole('option', { name: /Le Jardin Créole/ });
    expect(input).toHaveAttribute('aria-expanded', 'true');
  });

  it('sur /crm : aucun menu de concordances, et le service n’est jamais appelé', () => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    pathnameMock.mockReturnValue('/crm');
    useCrmSearchStore.setState({ search: 'hoareau' });
    render(<TopBar />);

    fireEvent.focus(screen.getByLabelText('Rechercher un acteur'));

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByLabelText('Rechercher un acteur')).not.toHaveAttribute('role', 'combobox');
    expect(searchObjectsByNameMock).not.toHaveBeenCalled();
  });

  it.each(['Escape', 'Enter', 'pick'] as const)('rouvre le menu à la frappe après %s sans perdre le focus', async (close) => {
    searchObjectsByNameMock.mockResolvedValue([match]);
    pathnameMock.mockReturnValue('/explorer');
    useExplorerStore.getState().setSearch('jardin');
    render(<TopBar />);
    const input = screen.getByLabelText('Rechercher une fiche');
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
    pathnameMock.mockReturnValue('/explorer');
    useSessionStore.setState({ canEditObjects: true });
    useExplorerStore.getState().setStatuses(['hidden']);
    useExplorerStore.getState().setSearch('margouillat');
    render(<><TopBar /><NameMatchBand /></>);

    fireEvent.focus(screen.getByLabelText('Rechercher une fiche'));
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


describe('TopBar — destination Explorer depuis le Dashboard', () => {
  it('annonce sa cible, garde les saisies distinctes et offre un lien Explorer explicite', () => {
    pathnameMock.mockReturnValue('/dashboard');
    useCrmSearchStore.setState({ search: 'acteur conservé' });
    render(<TopBar />);

    const input = screen.getByLabelText('Rechercher une fiche dans Explorer');
    expect(input).toHaveAttribute('placeholder', 'Rechercher une fiche dans Explorer');
    fireEvent.change(input, { target: { value: 'cilaos' } });
    expect(useExplorerStore.getState().common.search).toBe('');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/explorer');
    expect(useExplorerStore.getState().common.search).toBe('cilaos');
    expect(useCrmSearchStore.getState().search).toBe('acteur conservé');
    expect(screen.getByRole('link', { name: 'Ouvrir Explorer' })).toHaveAttribute('href', '/explorer');
  });

  it('garde la consultation par suggestion au clavier et la palette de commandes', async () => {
    pathnameMock.mockReturnValue('/dashboard');
    searchObjectsByNameMock.mockResolvedValue([{
      id: 'HLORUN00000001CA', name: 'Le Jardin Créole', type: 'HLO',
      status: 'published', city: 'Saint-Joseph', imageUrl: null,
    }]);
    useExplorerStore.getState().setSearch('jardin');
    useUiStore.getState().setCommandPaletteOpen(false);
    render(<TopBar />);
    const input = screen.getByLabelText('Rechercher une fiche dans Explorer');
    fireEvent.focus(input);
    await screen.findByRole('option', { name: /Le Jardin Créole/ });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/explorer?fiche=HLORUN00000001CA');
    expect(useExplorerStore.getState().common.search).toBe('jardin');
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la palette de commandes (Ctrl+K)' }));
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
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

  it.each(['/aide', '/listes', '/moderation'])('ne modifie aucun filtre avant validation sur %s', (path) => {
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

describe('TopBar — horloge informative', () => {
  afterEach(() => jest.useRealTimers());

  it('rend la même date et heure sans bouton et actualise chaque minute', () => {
    jest.useFakeTimers();
    const clearIntervalSpy = jest.spyOn(window, 'clearInterval');
    const now = new Date('2026-10-28T10:24:00Z');
    jest.setSystemTime(now);
    pathnameMock.mockReturnValue('/explorer');
    const { container, unmount } = render(<TopBar />);
    const clock = container.querySelector('time');
    const formatDate = (date: Date) => new Intl.DateTimeFormat('fr-FR', {
      weekday: 'short', day: 'numeric', month: 'short',
    }).format(date);
    const formatTime = (date: Date) => new Intl.DateTimeFormat('fr-FR', {
      hour: '2-digit', minute: '2-digit',
    }).format(date);
    expect(clock).toHaveTextContent(`${formatDate(now)} · ${formatTime(now)}`);
    expect(clock).toHaveAttribute('datetime', now.toISOString());
    expect(clock).not.toHaveAttribute('tabindex');
    expect(screen.queryByRole('button', { name: `${formatDate(now)} · ${formatTime(now)}` })).toBeNull();
    act(() => jest.advanceTimersByTime(59_999));
    expect(clock).toHaveAttribute('datetime', now.toISOString());
    act(() => jest.advanceTimersByTime(1));
    const next = new Date(now.getTime() + 60_000);
    expect(clock).toHaveTextContent(`${formatDate(next)} · ${formatTime(next)}`);
    expect(clock).toHaveAttribute('datetime', next.toISOString());
    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();
    clearIntervalSpy.mockRestore();
  });
});
