import { act, render, renderHook, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { useSessionStore } from '@/store/session-store';
import { useUiStore } from '@/store/ui-store';
import { registerNavigationGuard } from '@/lib/navigation-guard';
import { searchPaletteObjects } from '@/services/palette-search';
import { useExplorerUrlSync } from '@/hooks/useExplorerUrlSync';
import { useExplorerStore } from '@/store/explorer-store';

const pushMock = jest.fn();
const mockRouter = { push: pushMock, replace: jest.fn(), prefetch: jest.fn() };
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => '/explorer',
}));

jest.mock('@/services/palette-search', () => ({
  PALETTE_SEARCH_MIN_CHARS: 2,
  searchPaletteObjects: jest.fn(async (q: string) =>
    q.includes('basalte')
      ? [{ id: 'HOT-1', type: 'HOT', name: 'Hotel Basalte & Lagon', location: { city: 'Saint-Pierre' } }]
      : [],
  ),
}));

function renderPalette() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CommandPalette />
    </QueryClientProvider>,
  );
}

describe('CommandPalette (D24)', () => {
  beforeEach(() => {
    pushMock.mockClear();
    useUiStore.setState({ commandPaletteOpen: false, drawerObjectId: null });
    useSessionStore.setState({ role: 'tourism_agent', demoMode: true, canEditObjects: true, canCreateObjects: true });
  });

  it('reste fermée par défaut et s’ouvre sur Ctrl+K', () => {
    renderPalette();
    expect(screen.queryByRole('dialog', { name: 'Palette de commandes' })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Palette de commandes' })).toBeInTheDocument();
  });

  it('liste la navigation rôle-filtrée et navigue au clic', () => {
    useUiStore.setState({ commandPaletteOpen: true });
    renderPalette();
    fireEvent.click(screen.getByRole('option', { name: /Tableau de bord/ }));
    expect(pushMock).toHaveBeenCalledWith('/dashboard');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('le rôle filtre les destinations (owner ne voit pas le CRM)', () => {
    useSessionStore.setState({ role: 'owner' });
    useUiStore.setState({ commandPaletteOpen: true });
    renderPalette();
    expect(screen.queryByRole('option', { name: /CRM/ })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Tableau de bord/ })).toBeInTheDocument();
  });

  it('filtre par saisie et recherche les fiches (tsvector via service, debounce)', async () => {
    useUiStore.setState({ commandPaletteOpen: true });
    renderPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'basalte' } });
    const result = await screen.findByRole('option', { name: /Hotel Basalte/ });
    fireEvent.click(result);
    expect(useUiStore.getState().drawerObjectId).toBe('HOT-1');
  });

  it('clavier : flèches + Entrée exécutent l’élément en surbrillance', async () => {
    useUiStore.setState({ commandPaletteOpen: true });
    renderPalette();
    const input = screen.getByRole('combobox');
    // Premier élément par défaut = première destination (Explorer).
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(pushMock).toHaveBeenCalled());
  });

  it('« Raccourcis clavier » ouvre la feuille des raccourcis', () => {
    useUiStore.setState({ commandPaletteOpen: true });
    renderPalette();
    fireEvent.click(screen.getByRole('option', { name: /Raccourcis clavier/ }));
    expect(screen.getByRole('dialog', { name: 'Raccourcis clavier' })).toBeInTheDocument();
  });

  it('« Créer une fiche » absent sans le droit de création', () => {
    useSessionStore.setState({ canCreateObjects: false });
    useUiStore.setState({ commandPaletteOpen: true });
    renderPalette();
    expect(screen.queryByRole('option', { name: /Créer une fiche/ })).not.toBeInTheDocument();
  });

  describe('08.2 — activer uniquement le choix visible', () => {
    const type = (text: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
    const key = (key: string) => fireEvent.keyDown(screen.getByRole('combobox'), { key });
    const advance = async (ms: number) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };
    beforeEach(() => {
      jest.useFakeTimers();
      useUiStore.setState({ commandPaletteOpen: true, drawerObjectId: 'existing' });
    });
    afterEach(() => {
      jest.useRealTimers();
      mockRouter.replace.mockClear();
    });

    it.each(['aide', 'x'])('ne garde pas un ancien résultat pendant le délai avant « %s »', async (query) => {
      renderPalette();
      type('basalte');
      await advance(250);
      await advance(10);
      expect(screen.getByRole('option', { name: /Hotel Basalte/ })).toBeVisible();
      type(query);
      key('Enter');
      expect(useUiStore.getState().drawerObjectId).toBe('existing');
      expect(pushMock).toHaveBeenCalledWith(query === 'aide' ? '/aide' : '/explorer');
    });

    it.each(['clavier', 'pointeur'])('une insertion tardive préserve le choix au %s', async (mode) => {
      let resolve!: (rows: unknown[]) => void;
      (searchPaletteObjects as jest.Mock).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
      renderPalette();
      type('tableau');
      await advance(250);
      const item = screen.getByRole('option', { name: /Tableau de bord/ });
      if (mode === 'clavier') key('ArrowDown');
      else fireEvent.mouseEnter(item);
      await act(async () => resolve([{ id: 'HOT-2', name: 'Hôtel du Tableau', type: 'HOT' }]));
      await advance(10);
      expect(screen.getByRole('option', { name: /Hôtel du Tableau/ })).toBeVisible();
      expect(item).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('combobox')).toHaveAttribute('aria-activedescendant', item.id);
      key('Enter');
      expect(pushMock).toHaveBeenCalledWith('/dashboard');
      expect(useUiStore.getState().drawerObjectId).toBe('existing');
    });

    it('demande un nouveau choix si le rôle retire la destination explicite', () => {
      renderPalette();
      fireEvent.mouseEnter(screen.getByRole('option', { name: /CRM/ }));
      act(() => useSessionStore.setState({ role: 'owner' }));
      expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-activedescendant');
      key('Enter');
      expect(pushMock).not.toHaveBeenCalled();
      key('ArrowDown');
      key('Enter');
      expect(pushMock).toHaveBeenCalledWith('/dashboard');
    });

    it('ignore la confirmation IME et Entrée sans option', () => {
      renderPalette();
      const input = screen.getByRole('combobox');
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
      type('zzz-inconnu');
      key('Enter');
      expect(pushMock).not.toHaveBeenCalled();
      expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    });

    it('ignore un échec obsolète après fermeture et réouverture', async () => {
      let reject!: (error: Error) => void;
      (searchPaletteObjects as jest.Mock).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
      renderPalette();
      type('basalte');
      await advance(250);
      act(() => useUiStore.getState().setCommandPaletteOpen(false));
      act(() => useUiStore.getState().setCommandPaletteOpen(true));
      type('aide');
      await act(async () => reject(new Error('synthetic unavailable')));
      await advance(10);
      key('Enter');
      expect(pushMock).toHaveBeenCalledWith('/aide');
      expect(useUiStore.getState().drawerObjectId).toBe('existing');
    });

    it('CM-17 préserve la fiche et la recherche effacée pendant les deux délais', async () => {
      useUiStore.setState({ commandPaletteOpen: false });
      const sync = renderHook(() => useExplorerUrlSync());
      renderPalette();
      act(() => useExplorerStore.getState().setSearch('terme effacé'));
      act(() => useExplorerStore.getState().setSearch(''));
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
      type('basalte');
      await advance(260);
      type('zzz-inconnu');
      key('Enter');
      await advance(50);
      expect(useUiStore.getState().drawerObjectId).toBe('existing');
      expect(useExplorerStore.getState().common.search).toBe('');
      for (const [url] of mockRouter.replace.mock.calls) {
        expect(new URL(url, 'http://localhost').searchParams.has('search')).toBe(false);
      }
      sync.unmount();
    });
  });

  describe('garde de sortie (MET-01)', () => {
    it('un refus de la garde bloque le clic : palette et route inchangées', () => {
      const unregister = registerNavigationGuard(() => false);
      useUiStore.setState({ commandPaletteOpen: true });
      renderPalette();
      fireEvent.click(screen.getByRole('option', { name: /Tableau de bord/ }));
      expect(pushMock).not.toHaveBeenCalled();
      expect(useUiStore.getState().commandPaletteOpen).toBe(true);
      unregister();
    });

    it('un refus de la garde bloque aussi Entrée', () => {
      const unregister = registerNavigationGuard(() => false);
      useUiStore.setState({ commandPaletteOpen: true });
      renderPalette();
      const input = screen.getByRole('combobox');
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(pushMock).not.toHaveBeenCalled();
      unregister();
    });

    it("une confirmation de la garde laisse la navigation passer", () => {
      const unregister = registerNavigationGuard(() => true);
      useUiStore.setState({ commandPaletteOpen: true });
      renderPalette();
      fireEvent.click(screen.getByRole('option', { name: /Tableau de bord/ }));
      expect(pushMock).toHaveBeenCalledWith('/dashboard');
      unregister();
    });

    it('sans garde active, la navigation se fait normalement', () => {
      useUiStore.setState({ commandPaletteOpen: true });
      renderPalette();
      fireEvent.click(screen.getByRole('option', { name: /Tableau de bord/ }));
      expect(pushMock).toHaveBeenCalledWith('/dashboard');
    });
  });
});
