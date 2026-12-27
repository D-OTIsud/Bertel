import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ObjectDrawerShell } from './ObjectDrawerShell';
import { useSessionStore } from '../../store/session-store';
import { registerNavigationGuard } from '../../lib/navigation-guard';

// Le tiroir est en LECTURE SEULE : il ne doit consommer que le chargeur léger
// (1 RPC), jamais le chargeur d'espace de travail (~85 requêtes) qui n'existe
// que pour peupler les sélecteurs de l'éditeur. Cette garde échoue si quelqu'un
// re-branche le tiroir sur useObjectWorkspaceQuery.
const detailSpy = jest.fn();
const workspaceSpy = jest.fn();
const prefetchWorkspaceSpy = jest.fn();

// Payload par défaut du chargeur léger — mutable pour que chaque test puisse
// poser son propre `raw` (ex. la taxonomie de l'en-tête), remis à zéro en beforeEach.
const baseDetailData = { id: 'RESRUN0000000001', name: 'Chez Testeur', type: 'RES', raw: {} as Record<string, unknown> };
let mockDetailData = baseDetailData;

jest.mock('../../hooks/useExplorerQueries', () => ({
  useObjectDetailQuery: (objectId: string | null) => {
    detailSpy(objectId);
    return {
      data: mockDetailData,
      isError: false,
      error: null,
      isLoading: false,
    };
  },
  useObjectWorkspaceQuery: (objectId: string | null) => {
    workspaceSpy(objectId);
    return { data: undefined, isError: false, error: null, isLoading: true };
  },
  usePrefetchObjectWorkspace: () => prefetchWorkspaceSpy,
}));

jest.mock('../../hooks/usePresenceRoom', () => ({
  usePresenceRoom: () => ({ peers: [], typingUsers: [] }),
}));

const mockPrefetch = jest.fn();
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: (...args: unknown[]) => mockPush(...args), prefetch: (...args: unknown[]) => mockPrefetch(...args) }),
}));

jest.mock('./ObjectDetailView', () => ({
  ObjectDetailView: ({ data, onEditSection }: { data: { name: string }; onEditSection?: (section: string) => void }) => (
    <div data-testid="detail-view">
      {data.name}
      {onEditSection ? <button type="button" onClick={() => onEditSection('14')}>Horaires à compléter</button> : null}
    </div>
  ),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('ObjectDrawerShell', () => {
  beforeEach(() => {
    detailSpy.mockClear();
    workspaceSpy.mockClear();
    mockPrefetch.mockClear();
    mockPush.mockClear();
    prefetchWorkspaceSpy.mockClear();
    mockDetailData = baseDetailData;
    // `canEditObjects` gate le prechargement ET le bouton « Modifier ».
    useSessionStore.setState({ role: 'tourism_agent', canEditObjects: true });
  });

  test.each([false, true])('respecte le verdict de la garde (%s) avant de quitter pour modifier la fiche liée', (allowed) => {
    const guard = jest.fn(() => allowed);
    const unregister = registerNavigationGuard(guard);
    const onClose = jest.fn();
    try {
      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={onClose} />, { wrapper });
      fireEvent.click(screen.getByRole('button', { name: /modifier/i }));
      expect(guard).toHaveBeenCalledTimes(1);
      if (allowed) {
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(mockPush).toHaveBeenCalledWith('/objects/RESRUN0000000001/edit');
      } else {
        expect(onClose).not.toHaveBeenCalled();
        expect(mockPush).not.toHaveBeenCalled();
        expect(screen.getByTestId('detail-view')).toBeInTheDocument();
      }
    } finally { unregister(); }
  });

  test('depuis la carte des horaires, ouvre l’éditeur sur sa section', () => {
    const onClose = jest.fn();
    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={onClose} />, { wrapper });
    fireEvent.click(screen.getByRole('button', { name: 'Horaires à compléter' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/objects/RESRUN0000000001/edit#section-14');
  });

  test('un lecteur n’a pas d’action d’édition depuis la fiche', () => {
    useSessionStore.setState({ role: 'tourism_agent', canEditObjects: false });
    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });
    expect(screen.queryByRole('button', { name: 'Horaires à compléter' })).not.toBeInTheDocument();
  });

  test.each([false, true])('respecte le verdict de la garde (%s) avant l’administration des organisations', (allowed) => {
    const unregister = registerNavigationGuard(() => allowed);
    const onClose = jest.fn();
    mockDetailData = { ...baseDetailData, type: 'ORG' };
    try {
      render(<ObjectDrawerShell objectId="org-1" onClose={onClose} />, { wrapper });
      fireEvent.click(screen.getByRole('button', { name: /ouvrir l.administration/i }));
      if (allowed) {
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(mockPush).toHaveBeenCalledWith('/team');
      } else {
        expect(onClose).not.toHaveBeenCalled();
        expect(mockPush).not.toHaveBeenCalled();
      }
    } finally { unregister(); }
  });

  test('revient de l’aperçu courant sans demander de quitter un éditeur qui reste monté', () => {
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '/objects/RESRUN0000000001/edit');
    const guard = jest.fn(() => false);
    const unregister = registerNavigationGuard(guard);
    const onClose = jest.fn();
    try {
      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={onClose} />, { wrapper });
      fireEvent.click(screen.getByRole('button', { name: /modifier/i }));
      expect(guard).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
      window.history.replaceState({}, '', previousUrl);
    }
  });

  test('consomme le chargeur léger et jamais le chargeur d espace de travail', () => {
    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

    expect(detailSpy).toHaveBeenCalledWith('RESRUN0000000001');
    expect(workspaceSpy).not.toHaveBeenCalled();
  });

  test('affiche le nom et le type de la fiche depuis le payload léger', () => {
    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

    expect(screen.getByRole('heading', { name: 'Chez Testeur', level: 2 })).toBeInTheDocument();
    expect(screen.getByTestId('detail-view')).toHaveTextContent('Chez Testeur');
  });

  describe('état de publication', () => {
    test.each([
      ['draft', 'Brouillon', 'Fiche en préparation.'],
      ['hidden', 'Hors ligne', 'Fiche retirée de la publication.'],
      ['archived', 'Archivée', 'Fiche archivée, à restaurer avant republication.'],
    ])('signale explicitement une fiche %s sans masquer son contenu', (status, label, description) => {
      mockDetailData = { ...baseDetailData, raw: { status } };

      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

      expect(screen.getByText('Non publiée')).toBeInTheDocument();
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.getByText(description)).toBeInTheDocument();
      expect(screen.getByTestId('detail-view')).toHaveTextContent('Chez Testeur');
    });

    test.each(['published', undefined, null, '', 'unknown'])('ne déduit pas une dépublication du statut %s', (status) => {
      mockDetailData = { ...baseDetailData, raw: { status } };

      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

      expect(screen.queryByText('Non publiée')).not.toBeInTheDocument();
    });

    test('conserve le signal hors ligne malgré une date de publication historique', () => {
      mockDetailData = {
        ...baseDetailData,
        raw: { status: 'hidden', published_at: '2026-10-01T08:00:00Z' },
      };

      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

      expect(screen.getByText('Non publiée')).toBeInTheDocument();
      expect(screen.getByText('Hors ligne')).toBeInTheDocument();
    });

    test.each(['private', 'lapsed', 'suspended'])('distingue la visibilité %s du statut de publication', (commercialVisibility) => {
      mockDetailData = {
        ...baseDetailData,
        raw: { status: 'published', commercial_visibility: commercialVisibility },
      };

      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

      expect(screen.queryByText('Non publiée')).not.toBeInTheDocument();
    });

    test.each(['draft', 'hidden', 'archived'])('ne traite pas une organisation %s comme une fiche touristique', (status) => {
      mockDetailData = { ...baseDetailData, type: 'ORG', raw: { status } };

      render(<ObjectDrawerShell objectId="org-1" onClose={() => {}} />, { wrapper });

      expect(screen.queryByText('Non publiée')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /ouvrir l.administration/i })).toBeInTheDocument();
    });

    test('retire le signal dès que les données actualisées indiquent une publication', () => {
      mockDetailData = { ...baseDetailData, raw: { status: 'draft' } };
      const { rerender } = render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });
      expect(screen.getByText('Non publiée')).toBeInTheDocument();

      mockDetailData = { ...baseDetailData, raw: { status: 'published' } };
      rerender(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />);

      expect(screen.queryByText('Non publiée')).not.toBeInTheDocument();
      expect(screen.queryByText('Brouillon')).not.toBeInTheDocument();
      expect(screen.getByTestId('detail-view')).toHaveTextContent('Chez Testeur');
    });
  });

  // Demande CES : le type seul (« Gîtes, meublés & chambres d'hôtes ») ne dit pas
  // si la fiche est un meublé, une chambre d'hôtes… La nature taxonomique
  // (assigned_node) s'affiche en pastille à côté du type, chemin complet en title.
  test('affiche la nature taxonomique à côté du type quand la fiche en porte une', () => {
    mockDetailData = {
      id: 'HLORUN00000000U4',
      name: 'La Maison des Hôtes',
      type: 'HLO',
      raw: {
        taxonomy: {
          domains: [
            {
              domain: 'taxonomy_hlo',
              path: [
                { code: 'hebergement_locatif', name: 'Hébergement locatif', depth: 0 },
                { code: 'chambre_d_hotes', name: "Chambre d'hôtes", depth: 1 },
              ],
              assigned_node: { code: 'chambre_d_hotes', name: "Chambre d'hôtes", depth: 1 },
            },
          ],
        },
      },
    };

    render(<ObjectDrawerShell objectId="HLORUN00000000U4" onClose={() => {}} />, { wrapper });

    const chip = screen.getByText("Chambre d'hôtes");
    expect(chip).toHaveClass('drawer-header__nature');
    expect(chip).toHaveAttribute('title', "Hébergement locatif › Chambre d'hôtes");
    // La pastille vit dans la rangée type + catégorie de l'en-tête.
    expect(chip.closest('.drawer-header__eyebrow-row')).not.toBeNull();
  });

  test('pas de pastille sans taxonomie, ni quand la nature répète le libellé de type', () => {
    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });
    expect(document.querySelector('.drawer-header__nature')).toBeNull();

    // Nature « Restaurant » sur une fiche RES (« Restaurant ») : rien à apprendre.
    mockDetailData = {
      ...baseDetailData,
      raw: { taxonomy: { domains: [{ path: [{ name: 'Restaurant' }], assigned_node: { name: 'Restaurant' } }] } },
    };
    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });
    expect(document.querySelector('.drawer-header__nature')).toBeNull();
  });

  test('precharge la route editeur a l ouverture du tiroir', () => {
    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

    expect(mockPrefetch).toHaveBeenCalledWith('/objects/RESRUN0000000001/edit');
  });

  test('le survol de « Modifier » declenche le prechargement immediatement', () => {
    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

    // Rien ne part SYNCHRONEMENT au rendu : le tiroir peint d abord (le
    // prechargement automatique attend AUTO_PREFETCH_DELAY_MS, cf. bloc dedie).
    expect(prefetchWorkspaceSpy).not.toHaveBeenCalled();

    // Le survol reste un declencheur a part entiere : il court-circuite la
    // temporisation, et sert le chemin clavier via onFocus.
    fireEvent.mouseEnter(screen.getByRole('button', { name: /modifier/i }));

    expect(prefetchWorkspaceSpy).toHaveBeenCalledWith('RESRUN0000000001');
  });

  // §NN — mesure terrain : ~80 % des ouvertures de fiche par un editeur sont
  // suivies d un clic sur « Modifier ». L editeur est donc traite comme la
  // navigation ATTENDUE, pas comme une hypothese : on precharge sans attendre le
  // survol du bouton. La temporisation courte laisse le tiroir peindre d abord.
  describe('prechargement automatique de l editeur', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('part tout seul peu apres l affichage de la fiche, sans aucun survol', () => {
      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

      expect(prefetchWorkspaceSpy).not.toHaveBeenCalled(); // le tiroir peint d abord
      jest.advanceTimersByTime(300);

      expect(prefetchWorkspaceSpy).toHaveBeenCalledWith('RESRUN0000000001');
    });

    test('ne part pas pour un membre en lecture seule', () => {
      useSessionStore.setState({ role: 'tourism_agent', canEditObjects: false });

      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });
      jest.advanceTimersByTime(300);

      expect(prefetchWorkspaceSpy).not.toHaveBeenCalled();
    });

    test('est annule si le tiroir se ferme avant l echeance', () => {
      const { unmount } = render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

      jest.advanceTimersByTime(150);
      unmount();
      jest.advanceTimersByTime(300);

      expect(prefetchWorkspaceSpy).not.toHaveBeenCalled();
    });
  });

  test('un membre en lecture seule ne voit pas Modifier et ne declenche aucun prechargement', () => {
    // canEditObjects=false = membre d ORG sans droit d edition. `role !== null`
    // ne le distinguait PAS d un editeur : il voyait le bouton et aurait paye le
    // prechargement d un editeur qu il ne peut pas utiliser.
    useSessionStore.setState({ role: 'tourism_agent', canEditObjects: false });

    render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={() => {}} />, { wrapper });

    expect(screen.queryByRole('button', { name: /modifier/i })).not.toBeInTheDocument();
    expect(mockPrefetch).not.toHaveBeenCalled();
    expect(prefetchWorkspaceSpy).not.toHaveBeenCalled();
  });

  // Audit 3.4 : sur téléphone, le nom et « Fermer » en tête, le reste dans un menu.
  test('sur téléphone, range la présence, l’impression et la modification dans un menu', () => {
    const stub = window.matchMedia;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 760px)', media: query, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    }));
    const print = jest.spyOn(window, 'print').mockImplementation(() => {});
    const onClose = jest.fn();
    try {
      render(<ObjectDrawerShell objectId="RESRUN0000000001" onClose={onClose} />, { wrapper });
      expect(screen.queryByRole('button', { name: 'Imprimer' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Fermer' })).toBeInTheDocument();
      const menu = screen.getByRole('button', { name: 'Actions de la fiche' });
      expect(menu).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(menu);
      expect(screen.getByText('0 en ligne')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Modifier' })).toBeInTheDocument();
      screen.getByRole('button', { name: 'Imprimer' }).focus();
      fireEvent.click(screen.getByRole('button', { name: 'Imprimer' }));
      expect(print).toHaveBeenCalledTimes(1);
      expect(menu).toHaveAttribute('aria-expanded', 'false');
      expect(menu).toHaveFocus();

      fireEvent.click(menu);
      fireEvent.keyDown(screen.getByRole('button', { name: 'Imprimer' }), { key: 'Escape' });
      expect(menu).toHaveAttribute('aria-expanded', 'false');
      expect(menu).toHaveFocus();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = stub;
      print.mockRestore();
    }
  });
});
