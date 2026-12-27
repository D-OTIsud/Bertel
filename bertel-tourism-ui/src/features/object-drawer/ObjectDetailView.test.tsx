import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useSessionStore } from '../../store/session-store';
import type { ObjectDetail } from '../../types/domain';
import { getObjectItineraryGpx, getPnaSiteAccess } from '../../services/rpc';
import { ObjectDetailView } from './ObjectDetailView';
import { measureAmenitiesLineClamp } from './amenities-line-clamp';

const mockMutateAsync = jest.fn();
const mockUpdateMutateAsync = jest.fn();
const mockDeleteMutateAsync = jest.fn();
const mockPrivateNoteAccess = {
  data: true,
  isSuccess: true,
  isError: false,
};
const mockGetObjectItineraryGpx = getObjectItineraryGpx as jest.Mock;

// Conserver la réponse du mode démo et contrôler sa remise à la carte, même dans les tests synchrones.
const mockDocumentLoads: Array<() => void> = [];
jest.mock('../../services/object-documents', () => {
  const service = jest.requireActual<typeof import('../../services/object-documents')>('../../services/object-documents');
  return {
    ...service,
    getActiveObjectDocuments: async (...args: Parameters<typeof service.getActiveObjectDocuments>) => {
      const [result] = await Promise.all([
        service.getActiveObjectDocuments(...args),
        new Promise<void>((resolve) => mockDocumentLoads.push(resolve)),
      ]);
      return result;
    },
  };
});

async function settleDocumentLoads() {
  await act(async () => {
    for (const resolve of mockDocumentLoads.splice(0)) resolve();
  });
}

jest.mock('../../services/rpc', () => ({
  ...jest.requireActual('../../services/rpc'),
  getObjectItineraryGpx: jest.fn(),
  getPnaSiteAccess: jest.fn().mockResolvedValue(null),
}));

jest.mock('./amenities-line-clamp', () => {
  const actual = jest.requireActual<typeof import('./amenities-line-clamp')>('./amenities-line-clamp');
  return { ...actual, measureAmenitiesLineClamp: jest.fn(actual.measureAmenitiesLineClamp) };
});

jest.mock('react-map-gl/maplibre', () => ({
  Map: ({ children, initialViewState }: { children?: ReactNode; initialViewState?: unknown }) => (
    <div data-testid="detail-map" data-initial-view-state={JSON.stringify(initialViewState)}>{children}</div>
  ),
  Marker: ({ children, longitude, latitude }: { children?: ReactNode; longitude: number; latitude: number }) => (
    <div data-testid="detail-marker" data-longitude={longitude} data-latitude={latitude}>{children}</div>
  ),
  Source: ({ children, data }: { children?: ReactNode; data: unknown }) => (
    <div data-testid="detail-map-source" data-geojson={JSON.stringify(data)}>{children}</div>
  ),
  Layer: () => <div data-testid="detail-map-layer" />,
  NavigationControl: () => <div data-testid="detail-map-zoom" />,
  AttributionControl: () => <div data-testid="detail-map-attribution" />,
}));

jest.mock('../../hooks/useExplorerQueries', () => ({
  useAddObjectPrivateNoteMutation: () => ({
    mutateAsync: mockMutateAsync,
    isPending: false,
  }),
  useUpdateObjectPrivateNoteMutation: () => ({
    mutateAsync: mockUpdateMutateAsync,
    isPending: false,
  }),
  useDeleteObjectPrivateNoteMutation: () => ({
    mutateAsync: mockDeleteMutateAsync,
    isPending: false,
  }),
  useObjectPrivateNoteWriteAccessQuery: () => mockPrivateNoteAccess,
}));

function renderDetail(data: ObjectDetail, onEditSection?: (section: string) => void) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ObjectDetailView data={data} raw={data.raw} onEditSection={onEditSection} />
    </QueryClientProvider>,
  );
}

describe('ObjectDetailView', () => {
  afterEach(settleDocumentLoads);

  beforeEach(() => {
    (getPnaSiteAccess as jest.Mock).mockResolvedValue(null);
    // jsdom n'implémente pas scrollIntoView — le clic d'onglet (§8.5) l'appelle.
    Element.prototype.scrollIntoView = jest.fn();
    mockMutateAsync.mockReset();
    mockUpdateMutateAsync.mockReset();
    mockDeleteMutateAsync.mockReset();
    mockGetObjectItineraryGpx.mockReset();
    mockPrivateNoteAccess.data = true;
    mockPrivateNoteAccess.isSuccess = true;
    mockPrivateNoteAccess.isError = false;
    useSessionStore.setState({
      status: 'ready',
      role: 'super_admin',
      canEditObjects: true,
      userId: 'usr-1',
      email: 'admin@example.com',
      userName: 'Admin',
      avatar: 'AD',
      langPrefs: ['fr'],
      errorMessage: null,
    });
  });

  it('imprime la description entière et tous les équipements sans les déplier à l’écran', () => {
    const measure = measureAmenitiesLineClamp as jest.Mock;
    const actual = measure.getMockImplementation()!;
    measure.mockImplementation(() => ({ featureVisibleCount: 0, chipVisibleCount: 1, showToggle: true }));
    try {
      renderDetail({ id: 'h-print', type: 'HOT', name: 'Hôtel', raw: {
        description_chapo: 'Chapô court.',
        description: 'Descriptif complet de l’hôtel.',
        amenities: ['Parking', 'Piscine'],
      } });
      const screenOnly = () => [screen.queryByRole('button', { name: 'Lire la suite' }), screen.queryByRole('button', { name: 'Voir tous les équipements' })];
      expect(screen.queryByText('Descriptif complet de l’hôtel.')).toBeNull();
      expect(screen.queryByText('Piscine', { selector: ':not([aria-hidden] *)' })).toBeNull();
      expect(screenOnly()).not.toContain(null);

      act(() => { window.dispatchEvent(new Event('beforeprint')); });
      expect(screen.getByText('Descriptif complet de l’hôtel.')).toBeInTheDocument();
      expect(screen.getByText('Piscine', { selector: ':not([aria-hidden] *)' })).toBeInTheDocument();
      expect(screenOnly()).toEqual([null, null]);

      act(() => { window.dispatchEvent(new Event('afterprint')); });
      expect(screen.queryByText('Descriptif complet de l’hôtel.')).toBeNull();
    } finally {
      measure.mockImplementation(actual);
    }
  });

  const roomCases = ['HOT', 'HLO', 'CAMP', 'HPA', 'RVA'].flatMap(type =>
    ['room_types', 'object_room_types'].map(alias => ({ type, alias })));

  it.each(roomCases)('affiche les couchages par unité pour $type ($alias)', async ({ type, alias }) => {
    mockPrivateNoteAccess.data = false;
    const client = new QueryClient();
    const view = (id: string, raw: ObjectDetail['raw']) => (
      <QueryClientProvider client={client}>
        <ObjectDetailView data={{ id, name: 'Hébergement', type, raw }} raw={raw} />
      </QueryClientProvider>
    );
    const total = { id: 'total', name: 'Double', capacity_total: 4, quantity: 3 };
    const { rerender } = render(view('h1', { [alias]: [total] }));
    await settleDocumentLoads();
    const cells = (name: string) => within(screen.getByText(name).closest('tr')!)
      .getAllByRole('cell').map(cell => cell.textContent);
    expect(screen.getAllByRole('columnheader').map(cell => cell.textContent))
      .toEqual(['Type', 'Couchages', 'Unités', 'Équipements']);
    const headers = screen.getAllByRole('columnheader');
    const roomRow = screen.getByText('Double').closest('tr')!;
    expect(headers.every(header => header.getAttribute('scope') === 'col')).toBe(true);
    expect(within(roomRow).getAllByRole('cell').slice(1).map(cell => cell.dataset.label))
      .toEqual(headers.slice(1).map(header => header.textContent));
    expect(cells('Double')).toEqual(['Double', '4 places', '3', '—']);

    rerender(view('h1', {
      [alias]: [
        { name: 'Familiale', capacity_total: 4, capacity_adults: 2, capacity_children: 2, total_rooms: 3,
          beds: [{ quantity: 2, bed_type: { name: 'Lit double' } }], bed_config: 'Texte ancien',
          amenities: [{ name: 'Climatisation' }] },
        total,
        { name: 'Triple', capacity_adults: 2, capacity_children: 1 },
        { name: 'Duo', capacity_adults: 2, capacity_children: 0 },
        { name: 'Solo', capacity_adults: 1, bed_config: 'Lit simple' },
        { name: 'Zéro', capacity_total: 0, capacity_adults: 2, capacity_children: 2 },
        { name: 'Inconnue' },
        { name: 'Ancienne', max_capacity: 5 },
        { name: 'Enfant', capacity_children: 1 },
      ],
      meeting_rooms: [{ name: 'Salle Basalte', cap_theatre: 40 }],
      legal_records: [
        { type: { name: 'Mention publique', is_public: true } },
        { type: { name: '   ', is_public: true } },
        { type: { name: 'Mention confidentielle', is_public: false } },
      ],
    }));
    expect(cells('Familiale')).toEqual(['Familiale', '4 places · 2 adultes · 2 enfants · 2 × Lit double', '3', 'Climatisation']);
    expect(cells('Triple')[1]).toBe('3 places · 2 adultes · 1 enfant');
    expect(cells('Duo')[1]).toBe('2 places · 2 adultes · 0 enfant');
    expect(cells('Solo')[1]).toBe('1 adulte · Lit simple');
    expect(cells('Zéro')[1]).toBe('0 place · 2 adultes · 2 enfants');
    expect(cells('Inconnue')[1]).toBe('—');
    expect(cells('Ancienne')[1]).toBe('5 places');
    expect(cells('Enfant')[1]).toBe('1 enfant');
    expect(screen.getByText('Salle Basalte')).toBeVisible();
    expect(screen.getByText('Mention publique').closest('ul')?.children).toHaveLength(1);
    expect(screen.queryByText('Mention confidentielle')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Chambres|Reunions|Mentions légales/ })).not.toBeInTheDocument();
    rerender(view('h2', { [alias]: [], meeting_rooms: [], legal_records: [] }));
    await settleDocumentLoads();
    expect(screen.queryByText(/Chambres|Couchages|places|Salle Basalte|Mentions légales|Mention publique/)).not.toBeInTheDocument();
    expect(mockMutateAsync).not.toHaveBeenCalled();
    expect(mockUpdateMutateAsync).not.toHaveBeenCalled();
    expect(mockDeleteMutateAsync).not.toHaveBeenCalled();
    expect(mockGetObjectItineraryGpx).not.toHaveBeenCalled();
  });

  it('shows the natural site access answer from the scoped reader', async () => {
    (getPnaSiteAccess as jest.Mock).mockResolvedValue('restricted');
    renderDetail({ id: 'pna1', type: 'PNA', name: 'Site naturel', raw: {} });

    expect(await screen.findByText('Accès réglementé')).toBeInTheDocument();
    expect(getPnaSiteAccess).toHaveBeenCalledWith('pna1');
  });

  describe('11.4 — horaire local des événements', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-12-12T07:00:00Z'));
    });
    afterEach(() => { jest.useRealTimers(); });

    it('garde la note de la date annulée sans proposer la réservation', () => {
      const { container } = renderDetail({ id: 'fma-cancelled', type: 'FMA', name: 'Festival', raw: {
        fma: [{ event_start_date: '2026-12-12', event_start_time: '12:00' }],
        fma_occurrences: [{ start_at: '2026-12-12T08:00:00Z', state: 'cancelled', note: 'Pluie' }],
        web_channels: [{ kind_code: 'booking_engine', value: 'https://booking.invalid/demo', is_public: true }],
      } });
      expect(container.querySelector('#detail-section-events-next, [aria-controls="detail-section-events-next"], .detail-event-next__cta')).toBeNull();
      const cancelled = container.querySelector('.detail-event-list__row--cancelled');
      expect(cancelled).toHaveTextContent('Pluie');
      expect(cancelled).toHaveTextContent('Annulé');
      expect(cancelled).toHaveTextContent('12:00');
    });

    it.each([
      ['Indian/Reunion', '2026-12-12T19:45Z', '2026-12-12T20:15Z', /12 décembre 2026.*23:45.*13 décembre 2026.*00:15/],
      ['Indian/Reunion', '2026-12-12T08:00Z', '2026-12-12T12:00+04:00', /12 décembre 2026.*12:00$/],
      ['Europe/Paris', '2026-12-12T07:30Z', '', /12 décembre 2026.*08:30$/],
      ['America/Los_Angeles', '2026-12-12T07:30Z', '', /11 décembre 2026.*23:30$/],
    ] as const)('aligne la carte et la liste dans %s à %s', (zone, start, end, expected) => {
      const { container } = renderDetail({ id: 'fma-time', type: 'FMA', name: 'Festival', raw: {
        business_timezone: zone,
        fma_occurrences: [{ start_at: start, end_at: end }],
      } });
      expect(container.querySelector('[aria-controls="detail-section-events-next"]')).toBeInTheDocument();
      const card = container.querySelector('.detail-event-next__date');
      expect(card).toHaveTextContent(expected);
      expect(container.querySelector('.detail-event-list__date')).toHaveTextContent(expected);
      if (end === '2026-12-12T12:00+04:00') expect(card).not.toHaveTextContent('→');
    });
  });

  it('4.1 : affiche le bloc « Prochaines dates » d’un événement (FMA)', () => {
    const data: ObjectDetail = {
      id: 'evt-1',
      name: 'Fete de la vanille',
      type: 'FMA',
      raw: { fma_occurrences: [{ id: 'o1', start_at: '2026-07-14', end_at: '2026-07-18', state: 'scheduled' }] },
    } as ObjectDetail;
    renderDetail(data);
    // §4.1 : la liste complète des dates (occurrences à venir/passées) — le bloc
    // « Prochaine date » séparé (EventNextDateSection) ne s'affiche que si la date est future.
    expect(screen.getByText('Toutes les dates')).toBeInTheDocument();
    expect(screen.getByText(/Du .* au /)).toBeInTheDocument();
  });

  it('4.1 : aucun bloc dates pour un type sans occurrences', () => {
    const data: ObjectDetail = { id: 's-1', name: 'Office de tourisme', type: 'SRV', raw: {} } as ObjectDetail;
    renderDetail(data);
    expect(screen.queryByText('Prochaines dates')).not.toBeInTheDocument();
  });

  it('4.1 : événement « jusqu’au … » (fin seule, sans début) — pas de flèche orpheline', () => {
    const data: ObjectDetail = {
      id: 'fma-end',
      name: 'Exposition permanente',
      type: 'FMA',
      raw: { fma: [{ event_end_date: '2099-08-01' }] },
    } as ObjectDetail;
    renderDetail(data);
    const nextSection = document.getElementById('detail-section-events-next');
    expect(nextSection).not.toBeNull();
    // La date de fin s'affiche seule ; aucune flèche « → » orpheline (start vide).
    expect(nextSection?.textContent).not.toContain('→');
    expect(nextSection?.textContent).toMatch(/2099/);
  });

  it('4.2 : affiche le bloc « Cuisine & carte » d’un restaurant (RES)', () => {
    const data: ObjectDetail = {
      id: 'res-1',
      name: 'Le Vieux Domaine',
      type: 'RES',
      raw: {
        cuisine_types: [{ code: 'creole', name: 'Créole' }],
        menus: [{ name: 'Carte', items: [{ name: 'Cari poulet', price: '14', section: { name: 'Plats', position: 2 } }] }],
      },
    } as ObjectDetail;
    renderDetail(data);
    // §5 : « Cuisine & carte » est désormais un onglet ET un titre de section ⇒ getAllByText.
    expect(screen.getAllByText('Cuisine & carte').length).toBeGreaterThan(0);
    expect(screen.getByText('Créole')).toBeInTheDocument();
    expect(screen.getByText('Cari poulet')).toBeInTheDocument();
    // Prix conscient de la devise (Intl fr-FR) : « 14,00 » + € — l'espace peut être une NBSP fine.
    expect(screen.getByText(/14[.,]00/)).toBeInTheDocument();
  });

  it('4.2 : pas de bloc menu pour un restaurant sans carte', () => {
    const data: ObjectDetail = { id: 'res-2', name: 'Snack', type: 'RES', raw: {} } as ObjectDetail;
    renderDetail(data);
    expect(screen.queryByText('Cuisine & carte')).not.toBeInTheDocument();
  });

  it('4.3 : affiche les étapes RÉELLES d’un itinéraire (object_iti_stage)', () => {
    const data: ObjectDetail = {
      id: 'iti-1',
      name: 'Boucle du Piton',
      type: 'ITI',
      raw: { itinerary_details: { stages: [{ id: 's1', name: 'Cascade Niagara', description: 'Belvédère', extra: { kind: 'viewpoint' } }] } },
    } as ObjectDetail;
    renderDetail(data);
    expect(screen.getByText("Étapes du parcours")).toBeInTheDocument();
    const steps = screen.getByRole('complementary', { name: 'Étapes du parcours' });
    expect(within(steps).getByText('Cascade Niagara')).toBeInTheDocument();
    expect(within(steps).getByText('Belvédère')).toBeInTheDocument();
  });

  it('4.3 : aucune étape fabriquée pour un ITI sans étapes réelles', () => {
    const data: ObjectDetail = { id: 'iti-2', name: 'Sentier', type: 'ITI', raw: {} } as ObjectDetail;
    renderDetail(data);
    expect(screen.queryByText("Étapes du parcours")).not.toBeInTheDocument();
  });

  it('shows the saved trail in the itinerary hero and links numbered points to the matching descriptions', () => {
    const track = { type: 'LineString', coordinates: [[55.4, -21.1], [55.45, -21.15], [55.5, -21.2]] };
    renderDetail({
      id: 'iti-trail', name: 'Boucle du Piton', type: 'ITI',
      raw: {
        itinerary_details: {
          track_geojson: track,
          stages: [
            { id: 'start', name: 'Parking', lng: 55.4, lat: -21.1, description: 'Départ du sentier.' },
            { id: 'forest', name: 'Forêt', description: 'Traverser la forêt.' },
            { id: 'summit', name: 'Sommet', lng: 55.6, lat: -21.3, description_md: 'Vue sur **les remparts**.' },
          ],
        },
      },
    } as ObjectDetail);

    const hero = screen.getByRole('region', { name: 'Carte du parcours' });
    expect(within(hero).queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(hero.querySelector('.detail-hero__mosaic')).toBeNull();
    expect(JSON.parse(within(hero).getByTestId('detail-map-source').getAttribute('data-geojson')!))
      .toEqual({ type: 'Feature', geometry: track, properties: {} });
    expect(JSON.parse(within(hero).getByTestId('detail-map').getAttribute('data-initial-view-state')!).bounds)
      .toEqual([55.4, -21.3, 55.6, -21.1]);
    expect(within(hero).getAllByTestId('detail-marker')).toHaveLength(2);
    expect(within(hero).getByRole('button', { name: 'Étape 1 : Parking' })).toHaveTextContent('1');
    const summitMarker = within(hero).getByRole('button', { name: 'Étape 3 : Sommet' });
    expect(summitMarker).toHaveTextContent('3');
    const stageDescription = document.getElementById(summitMarker.getAttribute('aria-controls')!)!;
    expect(stageDescription).toHaveTextContent('Étape 3');
    expect(stageDescription).toHaveTextContent('Vue sur les remparts.');
    expect(within(stageDescription).getByText('les remparts').tagName).toBe('STRONG');
    fireEvent.click(summitMarker);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(within(stageDescription).getByRole('button', { name: 'Sélectionner l’étape 3 : Sommet' })).toHaveFocus();
    expect(summitMarker).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Parcours' })).toHaveAttribute('aria-controls', 'detail-section-hero');
  });

  it('shows located stages even without a trail and leaves stages without GPS in the description', () => {
    renderDetail({
      id: 'iti-points', name: 'Sentier', type: 'ITI',
      raw: {
        itinerary_details: {
          stages: [
            { name: 'Passage', description: 'Prendre le sentier de droite.' },
            { name: 'Cascade', lng: 55.5, lat: -21.1 },
            { name: 'Position incorrecte', lng: 200, lat: -21.1 },
          ],
        },
      },
    } as ObjectDetail);
    const hero = screen.getByRole('region', { name: 'Carte du parcours' });
    expect(within(hero).queryByTestId('detail-map-source')).not.toBeInTheDocument();
    expect(within(hero).getAllByTestId('detail-marker')).toHaveLength(1);
    expect(within(hero).getByRole('button', { name: 'Étape 2 : Cascade' })).toHaveTextContent('2');
    expect(within(screen.getByRole('complementary', { name: 'Étapes du parcours' })).getByText('Prendre le sentier de droite.')).toBeInTheDocument();
    expect(screen.getByText('Position incorrecte')).toBeInTheDocument();
  });

  it('keeps the itinerary map when no geographic data exists and keeps photos available in the gallery', () => {
    renderDetail({
      id: 'iti-photos', name: 'Sentier photographié', type: 'ITI',
      raw: { media: [{ id: 'photo', url: 'https://example.com/trail.jpg', title: 'Le sentier' }] },
    } as ObjectDetail);
    const hero = screen.getByRole('region', { name: 'Carte du parcours' });
    expect(within(hero).getByTestId('detail-map')).toBeInTheDocument();
    expect(within(hero).queryByTestId('detail-map-source')).not.toBeInTheDocument();
    expect(within(hero).queryByTestId('detail-marker')).not.toBeInTheDocument();
    expect(within(hero).queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByText('Aucune photo')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la photo 1 : Le sentier' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('dialog').querySelector('img')).toHaveAttribute('src', 'https://example.com/trail.jpg');
  });

  it('places the ITI visual gallery after the description and opens the right asset after excluding audio and PDFs', () => {
    renderDetail({
      id: 'iti-visual-gallery', name: 'Sentier des images', type: 'ITI',
      raw: {
        descriptions: { description: 'Un parcours à découvrir en images.' },
        media: [
          { id: 'audio', type_code: 'audio', url: 'https://example.com/guide.mp3', title: 'Guide audio', position: 1 },
          { id: 'pdf', type_code: 'brochure_pdf', url: 'https://example.com/guide.pdf', title: 'Brochure du sentier', position: 2 },
          { id: 'photo', type_code: 'photo', url: 'https://example.com/trail.jpg', title: 'Vue du sentier', position: 3 },
          { id: 'video', type_code: 'video', url: 'https://example.com/trail.mp4', title: 'Au fil du sentier', position: 4 },
        ],
      },
    } as ObjectDetail);

    const gallery = screen.getByRole('region', { name: 'Photos et vidéos' });
    const description = screen.getByRole('heading', { name: 'Description' }).closest('article');
    expect(description).toHaveTextContent('Un parcours à découvrir en images.');
    expect(description?.nextElementSibling).toBe(gallery);
    expect(within(gallery).getAllByRole('button')).toHaveLength(2);
    expect(within(gallery).queryByText('Guide audio')).not.toBeInTheDocument();
    expect(within(gallery).queryByText('Brochure du sentier')).not.toBeInTheDocument();
    expect(within(gallery).getByRole('img', { name: 'Vue du sentier' })).toHaveAttribute('loading', 'lazy');
    expect(gallery.querySelector('video')).toHaveAttribute('preload', 'none');

    fireEvent.click(within(gallery).getByRole('button', { name: 'Ouvrir la vidéo 2 : Au fil du sentier' }));
    const dialog = screen.getByRole('dialog');
    const frame = dialog.querySelector('.detail-gallery-modal__frame')!;
    expect(frame.querySelector('video')).toHaveAttribute('src', 'https://example.com/trail.mp4');
    expect(frame.querySelector('img')).toBeNull();
    expect(dialog.querySelectorAll('.detail-gallery-modal__thumb')).toHaveLength(2);
    expect(dialog.querySelector('[src="https://example.com/guide.mp3"]')).toBeNull();
    expect(dialog.querySelector('[src="https://example.com/guide.pdf"]')).toBeNull();
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(frame.querySelector('img')).toHaveAttribute('src', 'https://example.com/trail.jpg');
  });

  it('resolves stage media IDs to their own photos and keeps each stage lightbox isolated from the main gallery', () => {
    renderDetail({
      id: 'iti-stage-gallery', name: 'Sentier des cascades', type: 'ITI',
      raw: {
        media: [
          { id: 'unrelated-photo', type_code: 'photo', url: 'https://example.com/overview.jpg', title: 'Vue générale', is_main: true },
          { id: 'cascade-photo', type_code: 'photo', url: 'https://example.com/cascade.jpg', title: 'Photo de la cascade' },
          { id: 'start-photo', type_code: 'photo', url: 'https://example.com/start.jpg', title: 'Photo du départ' },
        ],
        itinerary_details: {
          stages: [
            { id: 'start', name: 'Départ', description: 'Au parking.', media: [{ id: 'start-link', media_id: 'start-photo' }] },
            { id: 'cascade', name: 'Cascade', description_md: 'Contourner **le bassin**.', media: [{ id: 'cascade-link', media_id: 'cascade-photo' }] },
          ],
        },
      },
    } as ObjectDetail);

    const getStageCard = () => screen.getByRole('article', { name: 'Détail de l’étape sélectionnée' });
    expect(within(getStageCard()).getByRole('img')).toHaveAttribute('src', 'https://example.com/start.jpg');
    fireEvent.click(within(getStageCard()).getByRole('button', { name: 'Agrandir les photos de cette étape' }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('img')).toHaveLength(1);
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', 'https://example.com/start.jpg');
    expect(dialog).toHaveTextContent('Au parking.');
    expect(dialog.querySelector('[src="https://example.com/overview.jpg"]')).toBeNull();
    expect(dialog.querySelector('[src="https://example.com/cascade.jpg"]')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fermer la galerie' }));

    fireEvent.click(screen.getByRole('button', { name: 'Sélectionner l’étape 2 : Cascade' }));
    expect(within(getStageCard()).getByRole('img')).toHaveAttribute('src', 'https://example.com/cascade.jpg');
    fireEvent.click(within(getStageCard()).getByRole('button', { name: 'Agrandir les photos de cette étape' }));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('img')).toHaveLength(1);
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', 'https://example.com/cascade.jpg');
    expect(within(dialog).getByText('le bassin').tagName).toBe('STRONG');
    expect(dialog.querySelector('[src="https://example.com/start.jpg"]')).toBeNull();
    expect(dialog.querySelector('[src="https://example.com/overview.jpg"]')).toBeNull();
  });

  describe('itinerary map GPX download', () => {
    const createObjectURL = jest.fn<string, [Blob]>(() => 'blob:itinerary-gpx');
    const revokeObjectURL = jest.fn();
    let originalCreateObjectURL: PropertyDescriptor | undefined;
    let originalRevokeObjectURL: PropertyDescriptor | undefined;
    let anchorClick: jest.SpyInstance;
    let downloadedAnchor: HTMLAnchorElement | null;
    const track = { type: 'LineString', coordinates: [[55.4, -21.1], [55.5, -21.2]] };
    const makeItinerary = (raw: Record<string, unknown>) => ({
      id: 'iti-download', name: "Boucle de l'Été", type: 'ITI', raw,
    }) as ObjectDetail;

    beforeEach(() => {
      originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
      originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
      createObjectURL.mockClear();
      revokeObjectURL.mockClear();
      downloadedAnchor = null;
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
      anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        downloadedAnchor = this;
      });
    });

    afterEach(() => {
      anchorClick.mockRestore();
      if (originalCreateObjectURL) Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
      else Reflect.deleteProperty(URL, 'createObjectURL');
      if (originalRevokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
      else Reflect.deleteProperty(URL, 'revokeObjectURL');
    });

    it('fetches only on map download click, disables duplicate requests, and downloads the GPX with a safe name and cleanup', async () => {
      let resolveGpx!: (track: string) => void;
      mockGetObjectItineraryGpx.mockReturnValue(new Promise<string>((resolve) => { resolveGpx = resolve; }));
      renderDetail(makeItinerary({ itinerary_details: { track_geojson: track } }));
      const hero = screen.getByRole('region', { name: 'Carte du parcours' });
      const download = within(hero).getByRole('button', { name: 'Télécharger le GPX' });
      expect(download).toHaveAttribute('title', 'Télécharger le GPX');
      expect(mockGetObjectItineraryGpx).not.toHaveBeenCalled();
      expect(createObjectURL).not.toHaveBeenCalled();

      fireEvent.click(download);
      expect(mockGetObjectItineraryGpx).toHaveBeenCalledWith('iti-download', ['fr']);
      expect(within(hero).getByRole('button', { name: 'Préparation du GPX…' })).toBeDisabled();
      fireEvent.click(download);
      expect(mockGetObjectItineraryGpx).toHaveBeenCalledTimes(1);
      const payload = '<?xml version="1.0"?><gpx><trk><name>Été</name></trk></gpx>';
      await act(async () => resolveGpx(payload));

      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0][0];
      expect(blob.type).toBe('application/gpx+xml;charset=utf-8');
      const text = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsText(blob);
      });
      expect(text).toBe(payload);
      expect(anchorClick).toHaveBeenCalledTimes(1);
      expect(downloadedAnchor).toHaveAttribute('download', 'boucle-de-l-ete.gpx');
      expect(downloadedAnchor).toHaveAttribute('href', 'blob:itinerary-gpx');
      expect((downloadedAnchor as HTMLAnchorElement | null)?.isConnected).toBe(false);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:itinerary-gpx');
      expect(within(hero).getByRole('button', { name: 'Télécharger le GPX' })).toBeEnabled();
    });

    it('omits the map action without a trail, permits retry, and ignores a response after the drawer unmounts', async () => {
      const withoutTrack = renderDetail(makeItinerary({ itinerary_details: { stages: [{ name: 'Repère seul', lng: 55.4, lat: -21.1 }] } }));
      expect(within(screen.getByRole('region', { name: 'Carte du parcours' })).queryByRole('button', { name: /GPX/ })).not.toBeInTheDocument();
      expect(mockGetObjectItineraryGpx).not.toHaveBeenCalled();
      withoutTrack.unmount();

      let resolveRetry!: (track: string) => void;
      mockGetObjectItineraryGpx.mockRejectedValueOnce(new Error('GPX indisponible'))
        .mockReturnValueOnce(new Promise<string>((resolve) => { resolveRetry = resolve; }));
      const detail = renderDetail(makeItinerary({ itinerary_details: { track_geojson: track } }));
      const hero = screen.getByRole('region', { name: 'Carte du parcours' });
      fireEvent.click(within(hero).getByRole('button', { name: 'Télécharger le GPX' }));
      const retry = await within(hero).findByRole('button', { name: 'Réessayer le téléchargement GPX' });
      expect(retry).toBeEnabled();
      expect(createObjectURL).not.toHaveBeenCalled();
      fireEvent.click(retry);
      expect(mockGetObjectItineraryGpx).toHaveBeenCalledTimes(2);
      expect(within(hero).getByRole('button', { name: 'Préparation du GPX…' })).toBeDisabled();
      detail.unmount();
      await act(async () => resolveRetry('<gpx>stale response</gpx>'));
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(anchorClick).not.toHaveBeenCalled();
    });
  });

  it('4.3 : affiche les faits d’une activité encadrée (ASC, object_act)', () => {
    const data: ObjectDetail = {
      id: 'asc-1',
      name: 'Canyoning Fleurs Jaunes',
      type: 'ASC',
      raw: { activity: { duration_min: '180', min_participants: '2', max_participants: '6', guide_required: true } },
    } as ObjectDetail;
    renderDetail(data);
    // §5 : « Fiche activité » est désormais un onglet ET un titre de section ⇒ getAllByText.
    expect(screen.getAllByText('Fiche activité').length).toBeGreaterThan(0);
    expect(screen.getByText('180 min')).toBeInTheDocument();
    expect(screen.getByText('De 2 à 6 personnes')).toBeInTheDocument();
  });

  // Phase 4 — vue pilotée par configuration (ARCHETYPE_SECTIONS) : la dispatch est dérivée
  // de l'archétype (TYPE_ARCHETYPES), et chaque archétype ne rend QUE ses sections. Un type
  // VIS (LOI) ne doit jamais rendre les blocs spécifiques d'un autre archétype (menu RES,
  // faits ASC, dates FMA) — même quand la donnée est présente dans `raw` (la config exclut
  // ces sections). Verrouille les exclusions de l'archétype VIS (chemin sans test avant 4.x).
  it('un objet VIS (LOI) rend l’aperçu mais aucun bloc spécifique menu/activité/dates', () => {
    const data: ObjectDetail = {
      id: 'loi-1',
      name: 'Jardin des Parfums',
      type: 'LOI',
      raw: {
        fma_occurrences: [{ id: 'o1', start_at: '2026-07-14', end_at: '2026-07-18', state: 'scheduled' }],
        activity: { duration_min: '60' },
        cuisine_types: [{ code: 'creole', name: 'Créole' }],
        menus: [{ name: 'Carte', items: [{ name: 'Cari', price: '10', section: { name: 'Plats', position: 1 } }] }],
      },
    } as ObjectDetail;
    renderDetail(data);
    expect(document.getElementById('detail-section-overview')).not.toBeNull();
    expect(screen.queryByText('Cuisine & carte')).not.toBeInTheDocument();
    expect(screen.queryByText('Fiche activité')).not.toBeInTheDocument();
    expect(screen.queryByText('Prochaines dates')).not.toBeInTheDocument();
  });

  // Un type SRV (générique) : aperçu présent, aucun bloc spécifique de type même si raw en porte.
  it('un objet SRV rend l’aperçu sans bloc spécifique de type', () => {
    const data: ObjectDetail = {
      id: 'srv-1',
      name: 'Office de tourisme',
      type: 'SRV',
      raw: {
        activity: { duration_min: '60' },
        cuisine_types: [{ code: 'creole', name: 'Créole' }],
      },
    } as ObjectDetail;
    renderDetail(data);
    expect(document.getElementById('detail-section-overview')).not.toBeNull();
    expect(screen.queryByText('Cuisine & carte')).not.toBeInTheDocument();
    expect(screen.queryByText('Fiche activité')).not.toBeInTheDocument();
  });

  // PLAN 5 — onglets = sections réellement rendues : un objet sans tarifs/horaires/équipements/
  // médias/légal/notes ne doit afficher QUE l'onglet « Aperçu » (fini les onglets « Tarifs (0) »
  // qui mentent et défilent vers une ancre inexistante). L'onglet « Tarifs & horaires » est
  // désormais scindé en « Tarifs » et « Horaires » — les deux absents ici.
  it('omet les onglets vides : un objet sans donnée ne montre que « Aperçu »', () => {
    mockPrivateNoteAccess.data = false; // pas de droit d'écriture → pas d'onglet Notes internes
    const data: ObjectDetail = { id: 'srv-empty', name: 'Bureau d’information', type: 'SRV', raw: {} } as ObjectDetail;
    renderDetail(data);
    expect(screen.getByRole('button', { name: 'Aperçu' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tarifs/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Horaires/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Équipements/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Médias/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Notes internes/ })).not.toBeInTheDocument();
  });

  it('regroupe les engagements durables par thème, compte et détail au clic (aucun jeton brut)', () => {
    const data: ObjectDetail = {
      id: 'eco-1',
      name: 'Eco Lodge',
      type: 'HOT',
      raw: {
        sustainability_actions: [
          {
            object_action_id: 's-action-1',
            action: { name: 'Relevé eau', category: { name: 'Eau & assainissement' } },
            note: "Old_data D_Durable | L'hôtel limite la consommation. | review_required",
          },
          {
            object_action_id: 's-action-2',
            action: { name: 'Récupération de pluie', category: { name: 'Eau & assainissement' } },
          },
        ],
      },
    } as ObjectDetail;

    renderDetail(data);

    // The raw import/moderation tokens never reach the DOM, even before opening the modal.
    expect(screen.queryByText(/Old_data/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/review_required/i)).not.toBeInTheDocument();

    // Audit 3.4 : une pastille par thème avec son compte, pas une pastille par action.
    expect(screen.queryByRole('button', { name: /Relevé eau/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Eau & assainissement\s*2/ }));

    const dialog = screen.getByRole('dialog', { name: 'Eau & assainissement' });
    expect(dialog).toHaveAccessibleDescription('2 engagements');
    expect(within(dialog).getByText('Relevé eau')).toBeInTheDocument();
    expect(within(dialog).getByText('Récupération de pluie')).toBeInTheDocument();
    expect(within(dialog).getByText("L'hôtel limite la consommation.")).toBeInTheDocument();
    expect(screen.queryByText(/Old_data|review_required/i)).not.toBeInTheDocument();
  });

  it('renders a refined accommodation preview with collapsed intro, side contacts and protected internal cards', () => {
    const data: ObjectDetail = {
      id: 'hotel-1',
      name: 'Hotel Horizon Basalte',
      type: 'HOT',
      raw: {
        descriptions: [
          {
            description: 'Grand hotel panoramique avec spa, restauration et espaces evenementiels.',
            description_chapo: 'Version courte de la presentation.',
          },
        ],
        private_notes: [
          {
            id: 'private-1',
            body: 'Client VIP a prevenir avant toute fermeture exceptionnelle.',
            created_at: '2026-03-25T09:30:00.000Z',
            audience: 'private',
            category: 'urgent',
            is_pinned: true,
            created_by: {
              id: 'usr-2',
              display_name: 'Sophie Admin',
              avatar_url: null,
            },
          },
        ],
        address: {
          address1: '12 promenade du lagon',
          city: 'Saint-Pierre',
          postcode: '97410',
        },
        location: {
          latitude: -21.3391,
          longitude: 55.4781,
        },
        media: [
          {
            id: 'media-main',
            url: 'https://example.com/hotel-main.jpg',
            title: 'Facade ocean',
            is_main: true,
            credit: 'Studio Ocean',
            tags: ['facade', 'premium'],
          },
          {
            id: 'media-second',
            url: 'https://example.com/hotel-second.jpg',
            title: 'Spa',
            tags: ['spa'],
          },
        ],
        tags: [{ id: 'tag-1', name: 'Vue mer' }],
        labels: [{ id: 'label-1', name: 'Label prestige' }],
        badges: [{ id: 'badge-1', name: 'Signature' }],
        classifications: [
          { id: 'class-1', scheme: 'gites_epics', value: '3' },
          { id: 'class-2', scheme_name: 'Tourisme & Handicap', value_name: '4 handicaps' },
        ],
        sustainability_labels: [
          {
            value_id: 's-label-1',
            scheme_name: 'Clef Verte',
            value_name: 'Obtenu',
          },
        ],
        sustainability_actions: [
          {
            object_action_id: 's-action-1',
            action: { name: 'Reduction plastique', category: { name: 'Dechets' } },
            status: 'En place',
          },
        ],
        sustainability_action_labels: [
          { label: { value_name: 'Clef verte', scheme_name: 'Eco' }, action: { name: 'Gestion eau' } },
        ],
        payment_methods: [{ id: 'pay-1', name: 'CB' }, { id: 'pay-2', name: 'Cheque vacances' }],
        languages: [{ id: 'lang-1', name: 'Francais' }, { id: 'lang-2', name: 'Anglais' }],
        amenities: [
          { amenity: { id: 'amenity-1', name: 'Piscine chauffee', icon_url: 'https://example.com/icons/pool.svg' } },
          { amenity: { id: 'amenity-2', name: 'Spa', icon_url: 'https://example.com/icons/spa.svg' } },
          { amenity: { id: 'amenity-3', name: 'Balcon' } },
          { amenity: { id: 'amenity-4', name: 'Wifi' } },
          { amenity: { id: 'amenity-5', name: 'Parking' } },
        ],
        capacity: [{ code: { name: 'Personnes' }, value: 120 }],
        room_types: [
          { id: 'room-1', name: 'Suite ocean', capacity_adults: 4, beds: '2 queen', quantity: 6, amenities: ['Balcon'] },
        ],
        meeting_rooms: [
          { id: 'meeting-1', name: 'Salle Basalte', capacity_theatre: 80, capacity_classroom: 32, area_m2: 110, equipment: ['Projecteur'] },
        ],
        prices: [{ label: 'Suite ocean', amount: 240, currency: 'EUR', period_label: 'Haute saison' }],
        opening_times: {
          periods_current: [
            {
              label: 'Toute l annee',
              all_years: true,
              date_start: '2026-01-01',
              date_end: '2026-12-31',
              weekday_slots: {
                monday: [{ start: '07:00', end: '22:00' }],
                tuesday: [{ start: '07:00', end: '22:00' }],
              },
            },
          ],
        },
        contacts: [],
        actors: [{
          id: 'actor-1',
          name: 'Marie Horizon',
          role: 'Direction',
          visibility: 'public',
          contacts: [
            { id: 'actor-contact-1', kind: { code: 'email', name: 'Email' }, value: 'resa@horizon.re', is_primary: true },
            { id: 'actor-contact-2', kind: { code: 'phone', name: 'Telephone' }, value: '+262 262 10 10 10' },
          ],
        }],
        outgoing_relations: [
          {
            id: 'relation-1',
            relation_type: { name: 'A proximite' },
            target: { id: 'poi-1', name: 'Plage centrale', type: 'PNA' },
          },
        ],
        incoming_relations: [
          {
            id: 'relation-2',
            relation_type: { name: 'Dessert' },
            source: { id: 'srv-1', name: 'Navette lagon', type: 'SRV' },
          },
        ],
        organizations: [
          {
            id: 'org-1',
            name: 'Office Sud Premium',
            link_type: 'Commercialisation',
            contacts: [{ kind_code: 'email', value: 'admin@example.com' }],
          },
        ],
        memberships: [
          {
            id: 'membership-1',
            name: 'Club Premium',
            tier: 'Gold',
            status: 'Active',
            invoice_status: 'Payee',
            visibility_impact: 'Boostee',
            expires_at: '2026-12-31',
          },
        ],
        associated_objects: [{ id: 'poi-1', name: 'Plage centrale', type: 'PNA', relation_type: { name: 'A proximite' } }],
      },
    };

    renderDetail(data);

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByText('Description')).toBeInTheDocument();
    expect(screen.getByText('Version courte de la presentation.')).toBeInTheDocument();
    expect(screen.queryByText('Grand hotel panoramique avec spa, restauration et espaces evenementiels.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /lire la suite/i }));
    expect(screen.getByText('Version courte de la presentation.')).toBeInTheDocument();
    expect(screen.getByText('Grand hotel panoramique avec spa, restauration et espaces evenementiels.')).toBeInTheDocument();
    expect(screen.getByText('Distinctions')).toBeInTheDocument();
    expect(screen.getAllByText('Label prestige').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Signature').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Clef Verte · Obtenu').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Tourisme & Handicap · 4 handicaps').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /^Dechets\s*1/ })).toBeInTheDocument();
    expect(screen.getByText('Plan d’accès')).toBeInTheDocument();
    expect(screen.getByText('Informations équipe')).toBeInTheDocument();
    expect(screen.getAllByText('Client VIP a prevenir avant toute fermeture exceptionnelle.').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /actions de la note/i }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /afficher la note complete/i }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText('Sophie A.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fermer' }));
    expect(screen.getByRole('button', { name: /ajouter une note/i })).toBeInTheDocument();
    expect(screen.getByTestId('detail-map')).toBeInTheDocument();
    expect(screen.getByTestId('detail-map-zoom')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ouvrir dans google maps/i })).toHaveAttribute(
      'href',
      expect.stringContaining('google.com/maps/search'),
    );
    expect(screen.getByRole('link', { name: /itinéraire/i })).toHaveAttribute(
      'href',
      expect.stringContaining('google.com/maps/dir'),
    );
    const capacityKpi = screen.getByText('Personnes').closest('.detail-kpi');
    expect(capacityKpi).toHaveTextContent('120');
    expect(screen.getByRole('heading', { name: 'Équipements' })).toBeInTheDocument();
    expect(screen.getAllByText('Piscine chauffee').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Spa').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Balcon').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Wifi').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Parking').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /voir tous les équipements/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Telephone')).not.toBeInTheDocument();
    expect(screen.queryByText('Email')).not.toBeInTheDocument();
    expect(screen.getByText('+262 262 10 10 10')).toBeInTheDocument();
    expect(screen.getByText('resa@horizon.re')).toBeInTheDocument();
    expect(screen.getByText('Chambres')).toBeInTheDocument();
    expect(screen.getByText('Réunions et événements')).toBeInTheDocument();
    // §5 : l'onglet combiné « Tarifs & horaires » est scindé en deux — chaque libellé
    // apparaît désormais à la fois comme onglet ET comme titre de section (d'où getAllByText).
    expect(screen.getByRole('button', { name: /Tarifs/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Horaires/ })).toBeInTheDocument();
    expect(screen.getAllByText('Tarifs').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Horaires').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /voir la semaine/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByText(/^Semaine · /)[0]);
    expect(screen.getAllByText(/7 h/).length).toBeGreaterThan(0);
    expect(screen.getByText('Contact')).toBeInTheDocument();
    expect(screen.getByText('resa@horizon.re')).toBeInTheDocument();
    expect(screen.getByText('Équipe interne')).toBeInTheDocument();
    expect(screen.getByText('Marie Horizon')).toBeInTheDocument();
    // Audit 3.4 : les sections réservées le disent en toutes lettres, pas par un œil muet.
    expect(screen.getAllByText('Accès réservé')).toHaveLength(2);
    expect(screen.getByText('Réseau')).toBeInTheDocument();
    expect(screen.getByText('Office Sud Premium')).toBeInTheDocument();
    expect(screen.getByText('Navette lagon')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ouvrir la galerie photo/i })).toBeInTheDocument();
    expect(screen.getByText('2 photos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Miniature 1 — ouvrir la photo 2 dans la galerie/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /voir le media 2/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Photo Studio Ocean/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /ouvrir la galerie photo/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /image suivante dans la galerie/i })).toBeInTheDocument();
    expect(screen.queryByText('En images')).not.toBeInTheDocument();
  });

  it('navigates gallery images with the keyboard when the modal is open', () => {
    const data: ObjectDetail = {
      id: 'hotel-gallery',
      name: 'Hotel clavier',
      type: 'HOT',
      raw: {
        descriptions: {
          description: 'Hotel avec galerie navigable au clavier.',
        },
        address: {
          address1: '4 rue du lagon',
          city: 'Saint-Pierre',
        },
        location: {
          latitude: -21.3391,
          longitude: 55.4781,
        },
        media: [
          {
            id: 'media-main',
            url: 'https://example.com/hotel-main.jpg',
            title: 'Facade ocean',
            is_main: true,
          },
          {
            id: 'media-second',
            url: 'https://example.com/hotel-second.jpg',
            title: 'Spa',
          },
        ],
      },
    };

    renderDetail(data);

    fireEvent.click(screen.getByRole('button', { name: /ouvrir la galerie photo/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Facade ocean')).toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(within(dialog).getByText('Spa')).toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(within(dialog).getByText('Facade ocean')).toBeInTheDocument();
  });

  it('keeps the placeholder elegant and hides actors for an unauthorized user', () => {
    mockPrivateNoteAccess.data = false;
    useSessionStore.setState({
      role: 'tourism_agent',
      email: 'visitor@example.com',
    });

    const data: ObjectDetail = {
      id: 'hotel-2',
      name: 'Maison des Filaos',
      type: 'HOT',
      raw: {
        descriptions: {
          description: 'Maison d hotes de charme sans galerie photo complete.',
        },
        address: {
          address1: '3 rue des filaos',
          city: 'Etang-Sale',
        },
        location: {
          latitude: -21.2581,
          longitude: 55.3321,
        },
        contacts: [{ id: 'contact-1', label: 'Accueil', kind_code: 'phone', value: '+262 262 00 00 00' }],
        tags: [{ id: 'tag-1', name: 'Maison d hotes' }],
        actors: [{ id: 'actor-1', name: 'Equipe interne', role: 'Direction' }],
        organizations: [
          {
            id: 'org-1',
            name: 'Reseau Sud',
            link_type: 'Reseau',
            contacts: [{ kind_code: 'email', value: 'owner@example.com' }],
          },
        ],
      },
    };

    renderDetail(data);

    expect(screen.getByText('Aucune photo')).toBeInTheDocument();
    expect(screen.getByText('Maison d hotes de charme sans galerie photo complete.')).toBeInTheDocument();
    expect(screen.queryByText('Informations équipe')).not.toBeInTheDocument();
    expect(screen.queryByText('Équipe interne')).not.toBeInTheDocument();
    expect(screen.getByText('Reseau Sud')).toBeInTheDocument();
  });

  it('§208 — l\'équipe interne dit « coordonnées réservées » plutôt qu\'un vide silencieux quand contacts_restricted', () => {
    const data: ObjectDetail = {
      id: 'hotel-restricted-actor',
      name: 'Hotel Restreint',
      type: 'HOT',
      raw: {
        descriptions: { description: 'Hotel avec un acteur aux coordonnees reservees.' },
        actors: [{ id: 'actor-1', display_name: 'Jean Dupont', role: { name: 'Direction' }, contacts: [], contacts_restricted: true }],
      },
    };

    renderDetail(data);

    expect(screen.getByText('Équipe interne')).toBeInTheDocument();
    expect(screen.getByText('Jean Dupont')).toBeInTheDocument();
    expect(screen.getByText("Coordonnées réservées à l'organisation éditrice.")).toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------------------
  // Chantier 3a (2026-08-28) — doublon de contacts entre « Contact » et « Équipe interne ».
  // Les liens acteurs sont `partners` dans 783 cas sur 785 en production : leurs coordonnées
  // n'entrent donc PAS dans contacts.public, et le doublon visible est bien celui-ci —
  // la carte d'acteur qui répète un numéro déjà affiché en « Contact ».
  // ---------------------------------------------------------------------------------------
  it('3a — l\'équipe interne ne répète pas un numéro déjà affiché en « Contact » et montre le suivant', () => {
    const data: ObjectDetail = {
      id: 'hotel-dup-contact',
      name: 'Hotel Doublon',
      type: 'HOT',
      raw: {
        descriptions: { description: 'Hotel dont l exploitant porte le meme numero que la fiche.' },
        contacts: [{ id: 'contact-1', label: 'Accueil', kind_code: 'phone', value: '0262 49 64 59' }],
        actors: [
          {
            id: 'actor-1',
            display_name: 'Marie Exploitante',
            role: { name: 'Direction' },
            visibility: 'partners',
            contacts: [
              // MÊME numéro que la fiche, saisi au format international et sous un autre `kind`.
              { kind_code: 'mobile', value: '+262 262 49 64 59' },
              { kind_code: 'email', value: 'marie@doublon.re' },
            ],
          },
        ],
      },
    };

    renderDetail(data);

    // La fiche affiche bien son numéro…
    expect(screen.getByText('0262 49 64 59')).toBeInTheDocument();
    // …et la carte d'acteur ne le répète pas sous sa forme internationale.
    expect(screen.queryByText(/\+262 262 49 64 59/)).not.toBeInTheDocument();
    // Elle affiche la coordonnée SUIVANTE, qui, elle, n'est visible nulle part ailleurs.
    expect(screen.getByText('Marie Exploitante')).toBeInTheDocument();
    expect(screen.getByText(/marie@doublon\.re/)).toBeInTheDocument();
  });

  it('3a — un contact de fiche NON PUBLIC ne masque rien : le doublon n\'existe pas à l\'écran', () => {
    const data: ObjectDetail = {
      id: 'hotel-private-contact',
      name: 'Hotel Contact Interne',
      type: 'HOT',
      raw: {
        descriptions: { description: 'Le numero de la fiche est interne, celui de l acteur reste utile.' },
        contacts: [{ id: 'contact-1', label: 'Ligne interne', kind_code: 'phone', value: '0262 49 64 59', is_public: false }],
        actors: [
          {
            id: 'actor-1',
            display_name: 'Marie Exploitante',
            role: { name: 'Direction' },
            visibility: 'partners',
            contacts: [{ kind_code: 'mobile', value: '+262 262 49 64 59' }],
          },
        ],
      },
    };

    renderDetail(data);

    // Le contact interne n'est pas rendu en « Contact »…
    expect(screen.queryByText('0262 49 64 59')).not.toBeInTheDocument();
    // …donc la ligne de l'acteur DOIT rester : la masquer priverait le lecteur de la seule
    // occurrence visible de cette coordonnée.
    expect(screen.getByText(/\+262 262 49 64 59/)).toBeInTheDocument();
  });

  it('3a — un acteur dont toutes les coordonnées sont déjà visibles garde sa carte, SANS le message « réservées »', () => {
    const data: ObjectDetail = {
      id: 'hotel-all-dup',
      name: 'Hotel Tout Doublon',
      type: 'HOT',
      raw: {
        descriptions: { description: 'L exploitant ne porte que des coordonnees deja affichees.' },
        contacts: [{ id: 'contact-1', label: 'Accueil', kind_code: 'phone', value: '0262 49 64 59' }],
        actors: [
          {
            id: 'actor-1',
            display_name: 'Marie Exploitante',
            role: { name: 'Direction' },
            visibility: 'partners',
            contacts: [{ kind_code: 'mobile', value: '+262 262 49 64 59' }],
            contacts_restricted: false,
          },
        ],
      },
    };

    renderDetail(data);

    expect(screen.getByText('Marie Exploitante')).toBeInTheDocument();
    expect(screen.getByText('Direction')).toBeInTheDocument();
    expect(screen.queryByText(/\+262 262 49 64 59/)).not.toBeInTheDocument();
    // §208 — le message « réservées » signifie un REFUS SERVEUR. L'employer ici serait un
    // mensonge sur la cause : le serveur a bien émis la coordonnée, elle est simplement
    // déjà sous les yeux du lecteur.
    expect(screen.queryByText("Coordonnées réservées à l'organisation éditrice.")).not.toBeInTheDocument();
  });

  it('shows only the three most recent team notes by default and lets the user expand the list', () => {
    const data: ObjectDetail = {
      id: 'hotel-notes',
      name: 'Hotel Notes',
      type: 'HOT',
      raw: {
        descriptions: {
          description: 'Hotel avec carnet interne riche.',
        },
        private_notes: [
          {
            id: 'note-1',
            body: 'Premiere note',
            created_at: '2026-03-20T08:00:00.000Z',
            audience: 'private',
            category: 'general',
            is_pinned: false,
            created_by: {
              id: 'usr-1',
              display_name: 'Alice',
              avatar_url: null,
            },
          },
          {
            id: 'note-2',
            body: 'Deuxieme note',
            created_at: '2026-03-21T08:00:00.000Z',
            audience: 'private',
            category: 'important',
            is_pinned: false,
            created_by: {
              id: 'usr-1',
              display_name: 'Alice',
              avatar_url: null,
            },
          },
          {
            id: 'note-3',
            body: 'Troisieme note',
            created_at: '2026-03-22T08:00:00.000Z',
            audience: 'private',
            category: 'internal',
            is_pinned: false,
            created_by: {
              id: 'usr-1',
              display_name: 'Alice',
              avatar_url: null,
            },
          },
          {
            id: 'note-4',
            body: 'Quatrieme note',
            created_at: '2026-03-23T08:00:00.000Z',
            audience: 'private',
            category: 'followup',
            is_pinned: false,
            created_by: {
              id: 'usr-1',
              display_name: 'Alice',
              avatar_url: null,
            },
          },
          {
            id: 'note-5',
            body: 'Cinquieme note',
            created_at: '2026-03-24T08:00:00.000Z',
            audience: 'private',
            category: 'urgent',
            is_pinned: false,
            created_by: {
              id: 'usr-1',
              display_name: 'Alice',
              avatar_url: null,
            },
          },
        ],
      },
    };

    renderDetail(data);

    expect(screen.getByText('Informations équipe')).toBeInTheDocument();
    expect(screen.getAllByText('Cinquieme note').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Quatrieme note').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Troisieme note').length).toBeGreaterThan(0);
    expect(screen.queryByText('Deuxieme note')).not.toBeInTheDocument();
    expect(screen.queryByText('Premiere note')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /voir plus \(2\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /exporter les notes/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /voir plus \(2\)/i }));

    expect(screen.getAllByText('Deuxieme note').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Premiere note').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /voir moins/i })).toBeInTheDocument();
  });

  it('shows the note author short label in the team notes list', () => {
    const data: ObjectDetail = {
      id: 'hotel-author-note',
      name: 'Hotel Author Note',
      type: 'HOT',
      raw: {
        descriptions: { description: 'Hotel avec auteur de note.' },
        private_notes: [
          {
            id: 'note-author',
            body: 'Rappeler le prestataire avant la saison.',
            created_at: '2026-05-19T08:00:00.000Z',
            audience: 'private',
            category: 'general',
            created_by: {
              id: 'usr-2',
              display_name: 'Sophie Admin',
              avatar_url: null,
              email: 'sophie.admin@oti.re',
            },
          },
        ],
      },
    };

    renderDetail(data);

    expect(screen.getByText('Sophie A.')).toBeInTheDocument();
  });

  it('opens a dialog with the full note body when the user clicks a team note preview', async () => {
    const longBody = `Fiche retiree de la publication SIT - fermeture administrative. ${'Detail complementaire. '.repeat(12)}`.trimEnd();

    const data: ObjectDetail = {
      id: 'hotel-long-note',
      name: 'Hotel Long Note',
      type: 'HOT',
      raw: {
        descriptions: {
          description: 'Hotel avec note longue.',
        },
        private_notes: [
          {
            id: 'note-long',
            body: longBody,
            created_at: '2026-05-19T08:00:00.000Z',
            audience: 'private',
            category: 'important',
            is_pinned: true,
            created_by: {
              id: 'usr-1',
              display_name: 'Alice',
              avatar_url: null,
            },
          },
        ],
      },
    };

    renderDetail(data);

    fireEvent.click(screen.getByRole('button', { name: /afficher la note complete/i }));

    const dialog = await screen.findByRole('dialog');
    expect(screen.getByRole('heading', { name: /note interne/i })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(longBody);
  });

  it('lets an authorized user edit an existing private note', async () => {
    mockUpdateMutateAsync.mockResolvedValue({
      id: 'private-edit',
      body: 'Note mise a jour',
      audience: 'private',
      category: 'important',
      is_pinned: true,
      created_at: '2026-03-24T08:00:00.000Z',
      updated_at: '2026-03-26T08:00:00.000Z',
    });

    const data: ObjectDetail = {
      id: 'hotel-edit-note',
      name: 'Hotel Note Editable',
      type: 'HOT',
      raw: {
        descriptions: {
          description: 'Hotel avec note modifiable.',
        },
        private_notes: [
          {
            id: 'private-edit',
            body: 'Note initiale',
            created_at: '2026-03-24T08:00:00.000Z',
            audience: 'private',
            category: 'important',
            is_pinned: true,
            can_edit: true,
            can_delete: true,
            created_by: {
              id: 'usr-2',
              display_name: 'Sophie Admin',
              avatar_url: null,
            },
          },
        ],
      },
    };

    renderDetail(data);

    fireEvent.click(screen.getByRole('button', { name: /actions de la note/i }));
    fireEvent.click(screen.getByRole('button', { name: /modifier/i }));
    fireEvent.change(screen.getByPlaceholderText(/modifier cette note interne/i), {
      target: { value: 'Note mise a jour' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^enregistrer$/i }));

    await waitFor(() => {
      expect(mockUpdateMutateAsync).toHaveBeenCalledWith({
        noteId: 'private-edit',
        body: 'Note mise a jour',
        category: 'important',
        isPinned: true,
        isArchived: false,
      });
    });
  });

  it('renders itinerary stats, practical notes, related objects and map links from nested itinerary payloads', () => {
    const data: ObjectDetail = {
      id: 'iti-1',
      name: 'Sentier des trois remparts',
      type: 'ITI',
      raw: {
        descriptions: {
          description: 'Grande boucle avec belvederes et portions forestieres.',
        },
        address: {
          address1: 'Depart au parking forestier',
          city: 'Cilaos',
        },
        location: {
          latitude: -21.127,
          longitude: 55.471,
        },
        media: [{ id: 'media-1', url: 'https://example.com/iti.jpg', title: 'Belvedere' }],
        tags: [{ id: 'tag-1', name: 'Panorama' }],
        itinerary: {
          distance_km: 12.5,
          duration_min: 252,
          difficulty_level: 'Intermediaire',
          elevation_gain: 540,
          is_loop: true,
          track: 'track-data',
          track_format: 'gpx',
        },
        itinerary_details: {
          practices: [{ id: 'practice-1', name: 'Randonnee' }],
          info: { summary: 'Depart tres tot conseille' },
          associated_objects: [{ id: 'poi-1', name: 'Belvedere des hauts', type: 'PNA', relation_type: { name: 'Etape' } }],
          sections: [{ id: 'section-1' }],
          stages: [{ id: 'stage-1' }],
        },
        relations: {
          out: [{ relation_type: { name: 'Acces' }, target: { id: 'srv-1', name: 'Parking forestier', type: 'SRV' } }],
        },
        contacts: [{ id: 'contact-1', label: 'Info sentier', kind: 'phone', value: '+262 262 11 11 11' }],
      },
    };

    renderDetail(data);

    expect(screen.getByRole('region', { name: 'Carte du parcours' })).toBeInTheDocument();
    // §5 : « Avant de partir » est désormais un onglet ET un titre de section ⇒ getAllByText.
    expect(screen.getAllByText('Avant de partir').length).toBeGreaterThan(0);
    const figures = screen.getByRole('list', { name: 'Chiffres du parcours' });
    expect(within(figures).getByText('Distance').closest('li')).toHaveTextContent('12,5 km');
    expect(within(figures).getByText('Durée').closest('li')).toHaveTextContent('4 h 12 min');
    expect(screen.getByText('Difficulté')).toBeInTheDocument();
    expect(screen.getByText('Dénivelé positif')).toBeInTheDocument();
    expect(screen.getAllByText('Randonnee').length).toBeGreaterThan(0);
    expect(screen.getByText('Disponible (gpx)')).toBeInTheDocument();
    expect(screen.getByText('À voir aussi')).toBeInTheDocument();
    expect(screen.getByText('Belvedere des hauts')).toBeInTheDocument();
    expect(screen.getByText('Parking forestier')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /itinéraire/i })).toHaveAttribute(
      'href',
      expect.stringContaining('google.com/maps/dir'),
    );
  });

  // Audit 3.4 : la charge réelle ne porte que des identifiants sur les relations et des lignes
  // d'organisation sans nom — rien de tout cela ne doit atteindre l'écran.
  it('nomme les relations et les rôles, et écarte les lignes sans nom', () => {
    const uses = '0f6d2a10-1111-4c2e-9d31-5a9e0c7b1a01';
    renderDetail({
      id: 'act-1',
      name: 'Sortie canyon',
      type: 'ACT',
      raw: {
        outgoing_relations: [{ relation_type_id: uses, target: { id: 'pna-1', name: 'Canyon Fleurs Jaunes', type: 'PNA' } }],
        incoming_relations: [{ relation_type_id: '22222222-2222-4222-8222-222222222222', source: { id: 'iti-9', name: 'Boucle des cascades', type: 'ITI' } }],
        parent_objects: [{ id: 'pna-1', name: 'Canyon Fleurs Jaunes', type: 'PNA', relation_type: { id: uses, name: 'Se pratique sur le site' } }],
        org_links: [{ org_object_id: 'org-1', role_id: 'role-1', is_primary: true }],
        organizations: [
          { id: 'org-1', name: 'OTi du Sud', role: { id: 'role-1', code: 'publisher', name: 'Publisher principal' }, contacts: [] },
          { id: 'org-2', name: 'Maison du Volcan', role: { code: 'contributor', name: 'ORG contributrice' }, contacts: [] },
        ],
      },
    } as unknown as ObjectDetail);

    const related = screen.getByRole('heading', { name: 'À voir aussi' }).closest('article')!;
    expect(within(related).getByText('Se pratique sur le site')).toBeInTheDocument();
    expect(within(related).getByText('Boucle des cascades')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
    expect(within(related).queryByText(/^(Sortant|Entrant|Associe)$/)).not.toBeInTheDocument();

    const network = screen.getByRole('heading', { name: 'Réseau' }).closest('article')!;
    expect(within(network).getByText('OTi du Sud').closest('.detail-network__card')).toHaveTextContent('Éditeur');
    expect(within(network).getByText('Maison du Volcan').closest('.detail-network__card')).toHaveTextContent('Contributeur');
    expect(network.querySelectorAll('.detail-network__card')).toHaveLength(2);
    expect(network.textContent).not.toMatch(/Lien non pr|PARTENAIRE|PUBLISHER|Publisher|ORG contributrice/);
  });

  it('écrit le niveau sur 5 avec son mot, et les prix en euros', () => {
    renderDetail({
      id: 'iti-level', name: 'Boucle des hauts', type: 'ITI',
      raw: {
        itinerary: { distance_km: 8, difficulty_level: 3, elevation_gain: 200 },
        prices: [{ label: 'Accompagnement', amount: 28, currency: 'EUR' }],
      },
    } as unknown as ObjectDetail);
    expect(screen.getByText('3 sur 5 · moyen')).toBeInTheDocument();
    expect(screen.getByText('€')).toBeInTheDocument();
    expect(screen.queryByText('EUR')).not.toBeInTheDocument();
  });

  // Audit 3.4 : sans photo, une ligne, et l'éditeur peut aller l'ajouter.
  it('dit « Aucune photo » sur une ligne et propose à l’éditeur de l’ajouter', () => {
    const data = { id: 'no-photo', name: 'Sans image', type: 'RES', raw: { location: { city: 'Cilaos' } } } as unknown as ObjectDetail;
    const onEditSection = jest.fn();
    const { unmount } = renderDetail(data, onEditSection);
    expect(screen.getByText('Aucune photo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une photo' }));
    expect(onEditSection).toHaveBeenCalledWith('05');
    unmount();
    renderDetail(data);
    expect(screen.queryByRole('button', { name: 'Ajouter une photo' })).not.toBeInTheDocument();
  });

  it('renders the group policy as a practical fact (the table was parsed then dropped)', () => {
    const data: ObjectDetail = {
      id: 'hotel-groups',
      name: 'Hotel Horizon',
      type: 'HOT',
      raw: {
        group_policies: [{ min_size: 8, max_size: 40, group_only: true, notes: 'Sur réservation' }],
      },
    };
    renderDetail(data);
    expect(screen.getByText('Groupes')).toBeInTheDocument();
    expect(screen.getByText(/8–40 pers\./)).toBeInTheDocument();
    expect(screen.getByText(/Réservé aux groupes/)).toBeInTheDocument();
    expect(screen.getByText(/Sur réservation/)).toBeInTheDocument();
  });

  it('renders a video media with a <video> element in the hero, never a broken <img>', () => {
    const data: ObjectDetail = {
      id: 'hotel-video',
      name: 'Hotel Horizon',
      type: 'HOT',
      raw: {
        media: [
          {
            id: 'm-vid',
            url: 'https://example.com/presentation.mp4',
            title: 'Visite video',
            type_code: 'video',
            is_main: true,
          },
          { id: 'm-photo', url: 'https://example.com/second.jpg', title: 'Spa', type_code: 'photo' },
        ],
      },
    };
    renderDetail(data);
    expect(document.querySelector('video.detail-hero__img')).not.toBeNull();
    expect(document.querySelector('img.detail-hero__img')).toBeNull();
  });

  it('uses the media description as the hero image alt text (fallback: title, then name)', () => {
    const data: ObjectDetail = {
      id: 'hotel-alt',
      name: 'Hotel Horizon',
      type: 'HOT',
      raw: {
        media: [
          {
            id: 'm-1',
            url: 'https://example.com/main.jpg',
            title: 'Facade',
            description: 'Vue de la facade cote ocean',
            is_main: true,
          },
          { id: 'm-2', url: 'https://example.com/second.jpg', title: 'Spa' },
        ],
      },
    };
    renderDetail(data);
    expect(screen.getByAltText('Vue de la facade cote ocean')).toBeInTheDocument();
  });

  it('renders a reservation-platform contact as its platform name with a favicon link', () => {
    const data: ObjectDetail = {
      id: 'hotel-booking',
      name: 'Le Lagon Bleu',
      type: 'HOT',
      raw: {
        descriptions: { description: 'Hotel test.' },
        contacts: [
          {
            id: 'oc-book',
            kind_code: 'booking_engine',
            value: 'https://www.booking.com/hotel/re/lagon.html?aid=1',
            is_public: true,
            position: 1,
          },
        ],
      },
    };

    const { container } = renderDetail(data);

    // The platform name is shown instead of the raw URL.
    expect(screen.getByText('Booking.com')).toBeInTheDocument();
    expect(screen.queryByText(/booking\.com\/hotel\/re\/lagon/)).not.toBeInTheDocument();

    // The link still points to the full URL.
    const link = screen.getByRole('link', { name: /Booking\.com/i });
    expect(link.getAttribute('href')).toContain('booking.com/hotel/re/lagon');

    // The favicon is rendered.
    expect(
      container.querySelector('img[src="https://icons.duckduckgo.com/ip3/booking.com.ico"]'),
    ).toBeInTheDocument();
  });

  it('falls back to a lucide icon when a contact favicon fails to load', () => {
    const data: ObjectDetail = {
      id: 'hotel-fav-error',
      name: 'Le Lagon Bleu',
      type: 'HOT',
      raw: {
        descriptions: { description: 'Hotel test.' },
        contacts: [
          {
            id: 'oc-book',
            kind_code: 'booking_engine',
            value: 'https://www.booking.com/hotel/re/lagon.html?aid=1',
            is_public: true,
            position: 1,
          },
        ],
      },
    };

    const { container } = renderDetail(data);
    const favicon = container.querySelector(
      'img[src="https://icons.duckduckgo.com/ip3/booking.com.ico"]',
    ) as HTMLImageElement;
    expect(favicon).toBeInTheDocument();

    fireEvent.error(favicon);

    // After the image errors, the favicon is gone and the platform name is still shown.
    expect(
      container.querySelector('img[src="https://icons.duckduckgo.com/ip3/booking.com.ico"]'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Booking.com')).toBeInTheDocument();
  });

  it('renders the overview description as Markdown when the resource carries description_md', () => {
    const data: ObjectDetail = {
      id: 'hotel-md',
      name: 'Hotel Markdown',
      type: 'HOT',
      raw: {
        description: 'Texte simple.',
        description_md: '## Titre vedette\n\nTexte simple.',
      },
    } as ObjectDetail;

    renderDetail(data);

    // The *_md sibling is rendered via MarkdownContent → a real <h2>, not the literal "## Titre".
    expect(screen.getByRole('heading', { name: 'Titre vedette' })).toBeInTheDocument();
    expect(screen.queryByText('## Titre vedette')).not.toBeInTheDocument();
  });

  it('horaires : la pastille est rouge quand le statut affiché est « Fermé » (open_now false)', () => {
    // 2026-07-02 est un jeudi ; 23:30 à La Réunion est après le dernier créneau.
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-02T23:30:00+04:00'));
    try {
      const data: ObjectDetail = {
        id: 'res-pulse',
        name: 'Table du soir',
        type: 'RES',
        raw: {
          // Statut officiel explicite : la pastille doit le suivre.
          open_now: false,
          opening_periods: [
            {
              label: 'Année en cours',
              date_start: '2026-01-01',
              date_end: '2026-12-31',
              opening_schedules: [
                {
                  schedule_type: { name: 'Hebdomadaire' },
                  opening_time_periods: [
                    {
                      opening_time_period_weekdays: [{ weekday: { code: 'thu', name: 'Jeudi' } }],
                      opening_time_frames: [
                        { start_time: '11:30', end_time: '16:00' },
                        { start_time: '17:30', end_time: '21:00' },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      } as ObjectDetail;

      const { container } = renderDetail(data);

      expect(screen.getByText('Fermé actuellement')).toBeInTheDocument();
      expect(screen.getByText('Période en cours')).toBeInTheDocument();
      expect(container.querySelector('.detail-opening-hero__pulse')).toHaveClass(
        'detail-opening-hero__pulse--closed',
      );
    } finally {
      jest.useRealTimers();
    }
  });

  const highSeason = {
    label: 'Haute saison',
    slots: ['00:00-23:59'],
    weekdays: ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'],
  };
  const shuttle = { label: 'Navette aeroport', slots: ['07:00-21:00'], weekdays: ['lun', 'mer', 'ven'] };

  function renderHours(openingTimes: unknown, instant: string) {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(instant));
    return renderDetail({
      id: 'hot-hours',
      name: 'Hôtel Basalte',
      type: 'HOT',
      raw: { opening_times: openingTimes },
    } as unknown as ObjectDetail);
  }

  function readCards(container: HTMLElement) {
    return Array.from(container.querySelectorAll('article.detail-opening-period')).map((card) => ({
      label: card.querySelector('strong')?.textContent,
      today: card.querySelector('.detail-opening-period__today')?.textContent,
      summary: card.querySelector('summary')?.textContent,
    }));
  }

  it.each([
    ['ordre initial', [highSeason, shuttle]],
    ['ordre inversé', [shuttle, highSeason]],
  ])('horaires : chaque plage reste autonome (%s), sans dates ni statut déduit', (_, openings) => {
    try {
      const { container } = renderHours(openings, '2026-12-25T12:00:00+04:00');
      const cards = readCards(container);

      expect(cards.map((card) => card.label)).toEqual(openings.map((opening) => opening.label));
      expect(cards).toEqual(expect.arrayContaining([
        { label: 'Haute saison', today: '00 h – 23 h 59', summary: 'Semaine · Haute saison' },
        { label: 'Navette aeroport', today: '7 h – 21 h', summary: 'Semaine · Navette aeroport' },
      ]));
      expect(screen.getByText('Vendredi 25 décembre 2026')).toBeInTheDocument();
      expect(screen.getByText(/Dates de validité non précisées pour ces horaires/)).toBeInTheDocument();
      expect(screen.queryByText('Période en cours')).not.toBeInTheDocument();
      expect(container.querySelector('.detail-opening-hero')).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('horaires : un jour sans navette à La Réunion n’annonce pas le lieu fermé', () => {
    try {
      // Encore mercredi en UTC, déjà jeudi à La Réunion.
      const { container } = renderHours([highSeason, shuttle], '2026-12-23T21:00:00Z');

      expect(readCards(container).map((card) => card.today)).toEqual(['00 h – 23 h 59', 'Pas de créneau ce jour']);
      expect(screen.queryByText(/Fermé/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  const period = (label: string, dateStart: string, dateEnd: string) => ({
    label,
    date_start: dateStart,
    date_end: dateEnd,
    weekday_slots: { monday: [{ start: '07:00', end: '22:00' }] },
  });

  it('horaires : des plages qui se chevauchent sont signalées, aucune n’est « En cours »', () => {
    try {
      renderHours(
        { periods_current: [period('Haute saison', '2026-01-01', '2026-12-31'), period('Fêtes', '2026-12-28', '2027-01-03')] },
        '2026-12-28T12:00:00+04:00',
      );

      expect(screen.getByText(/se chevauchent/)).toBeInTheDocument();
      expect(screen.queryByText('Période en cours')).not.toBeInTheDocument();
      expect(screen.queryByText(/Ouvert|Fermé|ferme à|ouvre à/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['2026-01-05', true],
    ['2026-01-12', true],
    ['2026-01-19', false],
  ])('horaires : bornes de validité incluses (%s)', (day, current) => {
    try {
      const { container } = renderHours(
        { periods_current: [period('Été austral', '2026-01-05', '2026-01-12')] },
        `${day}T12:00:00+04:00`,
      );

      expect(screen.queryByText('Période en cours') !== null).toBe(current);
      expect(readCards(container)[0].today).toBe(current ? '7 h – 22 h' : 'Hors période');
    } finally {
      jest.useRealTimers();
    }
  });

  const friday = (label: string, dateStart: string, dateEnd: string, start = '07:00', end = '21:00') => ({
    label,
    date_start: dateStart,
    date_end: dateEnd,
    weekday_slots: { friday: [{ start, end }] },
  });
  const past = friday('Haute saison', '2025-01-01', '2025-12-31');
  const active = friday('Navette', '2026-01-01', '2026-12-31');

  it.each([
    ['active en second', [past, active]],
    ['active en premier', [active, past]],
  ])('horaires : la navette seule datée courante n’affirme ni ouvert ni fermé (%s)', (_, periods) => {
    try {
      const { container } = renderHours({ periods_current: periods }, '2026-12-25T10:00:00+04:00');

      expect(readCards(container)).toHaveLength(2);
      expect(screen.getByText(/Du .*2025 au .*2025/)).toBeInTheDocument();
      expect(screen.getByText(/Du .*2026 au .*2026/)).toBeInTheDocument();
      expect(screen.getByText('Période en cours').closest('article')).toHaveTextContent('Navette');
      expect(container.querySelector('.detail-opening-hero')).not.toBeInTheDocument();
      expect(screen.queryByText(/Ouvert|Fermé|ferme à|ouvre à/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    [true, 'Ouvert actuellement'],
    [false, 'Fermé actuellement'],
  ])('horaires : open_now=%s prime sur plusieurs plages, sans fin de service', (openNow, label) => {
    try {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-12-25T10:00:00+04:00'));
      const { container } = renderDetail({
        id: 'hot-open-now',
        name: 'Hôtel Basalte',
        type: 'HOT',
        raw: { open_now: openNow, opening_times: { periods_current: [past, active] } },
      } as unknown as ObjectDetail);

      expect(screen.getByText(label)).toBeInTheDocument();
      expect(container.querySelectorAll('.detail-opening-hero')).toHaveLength(1);
      expect(container.querySelector('.detail-opening-card > .detail-opening-hero')).toBeInTheDocument();
      expect(
        container.querySelector('.detail-opening-hero__pulse')?.classList.contains('detail-opening-hero__pulse--closed'),
      ).toBe(!openNow);
      expect(screen.queryByText(/ferme à|ouvre à/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['passé', [friday('A', '2025-01-01', '2025-12-31'), friday('B', '2025-06-01', '2026-12-31')]],
    ['futur', [friday('B', '2026-01-01', '2027-12-31'), friday('A', '2027-01-01', '2027-12-31')]],
  ])('horaires : un chevauchement uniquement %s n’empêche pas d’identifier la période en cours', (_, periods) => {
    try {
      const { container } = renderHours({ periods_current: periods }, '2026-12-25T10:00:00+04:00');

      expect(screen.getByText('Période en cours').closest('article')).toHaveTextContent('B');
      expect(container.querySelector('.detail-opening-hero')).not.toBeInTheDocument();
      expect(screen.queryByText(/Ouvert|Fermé|ferme à|ouvre à/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  const year = (start: string, end: string) => friday('Nuit', '2026-01-01', '2026-12-31', start, end);

  it.each([
    ['nuit à venir, le matin', year('18:00', '11:00'), '10:00'],
    ['nuit à venir, le soir', year('18:00', '11:00'), '19:00'],
    ['nuit commencée la veille', {
      ...year('07:00', '21:00'),
      weekday_slots: {
        thursday: [{ start: '18:00', end: '02:00' }],
        friday: [{ start: '07:00', end: '21:00' }],
      },
    }, '01:00'],
    ['heure invalide', year('07:00', '29:00'), '10:00'],
    ['jour non renseigné', { ...year('07:00', '21:00'), weekday_slots: { monday: [{ start: '07:00', end: '21:00' }] } }, '10:00'],
    ['bornes inversées', friday('Inversée', '2026-12-31', '2026-01-01'), '10:00'],
    ['borne invalide', friday('Invalide', '2026-02-30', '2026-12-31'), '10:00'],
  ])('horaires : aucun statut calculé (%s)', (_, openingPeriod, time) => {
    try {
      const { container } = renderHours({ periods_current: [openingPeriod] }, `2026-12-25T${time}:00+04:00`);

      expect(readCards(container)).toHaveLength(1);
      expect(container.querySelector('.detail-opening-hero')).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  const makeObject = (id: string, name: string, type: string, raw: Record<string, unknown>): ObjectDetail =>
    ({ id, name, type, raw } as ObjectDetail);

  it('écrit les montants en clair : fourchette, virgule, « Sur devis », jamais « n/a »', () => {
    const { container } = renderDetail(makeObject('prices-2', 'Musée', 'SRV', {
      prices: [
        { label: 'Adulte', amount: 12.5, amount_max: 14, currency: 'EUR' },
        { label: 'Groupe', amount: null, indication_code: 'devis' },
        { label: 'Enfant', amount: null },
      ],
    }));
    const amounts = [...container.querySelectorAll('.detail-tariff-row__amount')].map((node) => node.textContent?.replace(/\s+/g, ' '));
    expect(amounts).toEqual(['12,50 – 14 €', 'Sur devis', 'Non renseigné']);
  });

  describe('horaires par plage : une plage ne ferme jamais le lieu à tort', () => {
    const WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const everyDayWithoutTimes = Object.fromEntries(WEEK.map((day) => [day, []]));
    const hours = (...periods: Array<Record<string, unknown>>) => ({ opening_times: { periods_current: periods } });
    const texts = (container: HTMLElement, selector: string) => [...container.querySelectorAll(selector)].map((node) => node.textContent);
    const today = (container: HTMLElement) => texts(container, '.detail-opening-period__today');
    const week = (container: HTMLElement) => texts(container, 'table.detail-opening-week td');
    const card = (raw: Record<string, unknown>) => renderDetail(makeObject('hot-h', 'Hôtel', 'HOT', raw));
    const phone = { contacts: [{ id: 'c1', label: 'Accueil', kind_code: 'phone', value: '+262 262 00 00 00' }] };
    const hoursCard = () => within(document.querySelector<HTMLElement>('#detail-section-hours')!);

    it('sans heures : appeler pour confirmer, et ajouter les horaires pour un éditeur', () => {
      const onEditSection = jest.fn();
      renderDetail(makeObject('hot-h', 'Hôtel', 'HOT', { ...hours({ all_years: true, weekday_slots: everyDayWithoutTimes }), ...phone }), onEditSection);

      expect(hoursCard().getByRole('link', { name: 'Appeler pour confirmer' })).toHaveAttribute('href', 'tel:+262262000000');
      fireEvent.click(hoursCard().getByRole('button', { name: 'Ajouter les horaires' }));
      expect(onEditSection).toHaveBeenCalledWith('14');
    });

    it.each([
      ['des heures sont saisies', { thursday: [{ start: '09:00', end: '17:00' }] }],
      ['le jour est marqué fermé', {}],
    ])('aucune action quand %s', (_, weekdaySlots) => {
      const closedDays = Object.keys(weekdaySlots).length ? [] : ['thursday'];
      renderDetail(makeObject('hot-h', 'Hôtel', 'HOT', { ...hours({ all_years: true, closed_days: closedDays, weekday_slots: weekdaySlots }), ...phone }), jest.fn());

      expect(hoursCard().queryByRole('link', { name: 'Appeler pour confirmer' })).not.toBeInTheDocument();
      expect(hoursCard().queryByRole('button', { name: 'Ajouter les horaires' })).not.toBeInTheDocument();
    });

    it('sans téléphone ni droit d’édition, la carte reste sans action', () => {
      card(hours({ all_years: true, weekday_slots: everyDayWithoutTimes }));

      expect(hoursCard().queryByRole('link')).not.toBeInTheDocument();
      expect(hoursCard().queryByRole('button')).not.toBeInTheDocument();
    });

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-07-02T10:00:00+04:00')); // un jeudi
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('ouvert tous les jours, sans heures', () => {
      const { container } = card(hours({ all_years: true, weekday_slots: everyDayWithoutTimes }));

      expect(today(container)).toEqual(['Ouvert, horaires non précisés']);
      expect(screen.getByText('Tous les jours')).toBeInTheDocument();
      expect(week(container)).toEqual(Array(7).fill('Ouvert'));
      expect(container.querySelector('.detail-opening-hero')).not.toBeInTheDocument();
    });

    it('un jour absent de la semaine n’est pas annoncé fermé', () => {
      const { container } = card(hours({ all_years: true, weekday_slots: { monday: [] } }));

      expect(today(container)).toEqual(['Pas de créneau ce jour']);
      expect(week(container)).toEqual(['Ouvert', ...Array(6).fill('Pas de créneau')]);
    });

    it('un jour marqué fermé se lit « Fermé »', () => {
      const { container } = card(hours({ all_years: true, closed_days: ['thursday'], weekday_slots: {} }));

      expect(today(container)).toEqual(['Fermé']);
      expect(screen.getByText('Fermé : Jeu.')).toBeInTheDocument();
      expect(week(container)).toEqual([...Array(3).fill('Pas de créneau'), 'Fermé', ...Array(3).fill('Pas de créneau')]);
    });

    it('une période sans aucun jour n’affirme ni « Ouvert » ni « Fermé »', () => {
      const { container } = card(hours({ label: 'Toute l’année', all_years: true, closed_days: [], weekday_slots: {} }));

      expect(today(container)).toEqual(['Horaires non précisés']);
      expect(container.querySelector('#detail-section-hours')).not.toHaveTextContent(/Fermé|Ouvert/);
      expect(container.querySelector('#detail-section-hours summary')).not.toBeInTheDocument();
    });

    it('une saison terminée reste « Hors période », ses jours lisibles', () => {
      const { container } = card(hours({ all_years: false, date_start: '2025-06-01', date_end: '2025-08-31', weekday_slots: everyDayWithoutTimes }));

      expect(today(container)).toEqual(['Hors période']);
      expect(week(container)).toEqual(Array(7).fill('Ouvert'));
      expect(screen.queryByText('Période en cours')).not.toBeInTheDocument();
    });

    it('une saison annuelle vaut encore l’année suivante, sans citer d’année', () => {
      const { container } = card(hours({ all_years: true, date_start: '2024-06-01', date_end: '2024-08-31', weekday_slots: everyDayWithoutTimes }));

      expect(today(container)).toEqual(['Ouvert, horaires non précisés']);
      expect(screen.getByText('Du 1 juin au 31 août, chaque année')).toBeInTheDocument();
      expect(screen.getByText('Période en cours')).toBeInTheDocument();
    });

    it('une saison annuelle à cheval sur le nouvel an est en cours en janvier', () => {
      jest.setSystemTime(new Date('2027-01-10T12:00:00+04:00'));
      const { container } = card(hours({ all_years: true, date_start: '2000-12-15', date_end: '2001-01-15', weekday_slots: everyDayWithoutTimes }));

      expect(today(container)).toEqual(['Ouvert, horaires non précisés']);
      expect(screen.getByText('Du 15 décembre au 15 janvier, chaque année')).toBeInTheDocument();
    });

    it('une fermeture en cours l’emporte sur la période habituelle, quels que soient ses jours', () => {
      const { container } = card(hours(
        { all_years: true, weekday_slots: everyDayWithoutTimes },
        { label: 'Congés', all_years: false, is_closure: true, date_start: '2026-07-01', date_end: '2026-07-02', weekday_slots: { thursday: [{ start: '09:00', end: '12:00' }] } },
      ));

      expect(today(container)).toEqual(['Fermé (fermeture en cours)', 'Fermé']);
      expect(screen.getByText('Fermeture en cours')).toBeInTheDocument();
    });

    it.each([
      ['bornes inversées', '2026-12-31', '2026-01-01'],
      ['début illisible', '2026-02-30', '2026-12-31'],
      ['fin illisible', '2026-07-01', 'bientôt'],
    ])('une fermeture aux dates inexploitables ne ferme aucun service (%s)', (_, dateStart, dateEnd) => {
      const { container } = card({
        open_now: true,
        ...hours(
          { all_years: true, weekday_slots: everyDayWithoutTimes },
          { label: 'Travaux', all_years: false, is_closure: true, date_start: dateStart, date_end: dateEnd, weekday_slots: {} },
        ),
      });

      expect(today(container)).toEqual(['Ouvert, horaires non précisés', 'Dates à vérifier']);
      expect(screen.queryByText('Fermeture en cours')).not.toBeInTheDocument();
      expect(screen.getByText('Ouvert actuellement')).toBeInTheDocument();
    });

    it('une fermeture sans aucune date reste en cours', () => {
      const { container } = card(hours(
        { all_years: true, weekday_slots: everyDayWithoutTimes },
        { all_years: true, is_closure: true, weekday_slots: {} },
      ));

      expect(today(container)).toEqual(['Fermé (fermeture en cours)', 'Fermé']);
      expect(screen.getByText('Fermeture en cours')).toBeInTheDocument();
    });

    it('une fermeture à venir ne ferme rien aujourd’hui', () => {
      const { container } = card(hours(
        { all_years: true, weekday_slots: everyDayWithoutTimes },
        { all_years: false, is_closure: true, date_start: '2026-08-01', date_end: '2026-08-15', weekday_slots: {} },
      ));

      expect(today(container)).toEqual(['Ouvert, horaires non précisés', 'Hors période']);
      expect(screen.queryByText('Fermeture en cours')).not.toBeInTheDocument();
    });

    it('le tableau par période distingue « Ouvert », « Fermé » et « Pas de créneau », sans la fermeture', () => {
      const { container } = renderDetail(makeObject('loi-2', 'Musée', 'LOI', hours(
        { label: 'Été', date_start: '2026-06-01', date_end: '2026-08-31', weekday_slots: { monday: [], tuesday: [] } },
        { label: 'Hiver', date_start: '2026-09-01', date_end: '2026-12-31', closed_days: ['sunday'], weekday_slots: { monday: [{ start: '09:00', end: '12:00' }] } },
        { label: 'Congés', all_years: false, is_closure: true, date_start: '2026-08-01', date_end: '2026-08-15', weekday_slots: {} },
      )));
      const grid = container.querySelector('.detail-week-grid') as HTMLElement;

      expect(texts(grid, '.detail-week-grid__head')).toEqual(['Jour', 'Été', 'Hiver']);
      const cells = texts(grid, '.detail-week-grid__slot');
      expect(cells.filter((cell) => cell === 'Ouvert')).toHaveLength(2);
      expect(cells.filter((cell) => cell === 'Fermé')).toHaveLength(1);
      expect(cells.filter((cell) => cell === 'Pas de créneau')).toHaveLength(10);
      expect(cells).toContain('09:00–12:00');
    });

    it.each([
      ['America/Martinique', 'Jeudi 2 juillet 2026', '9 h – 12 h'],
      ['Mars/Olympus', 'Vendredi 3 juillet 2026', '14 h – 18 h'],
      [undefined, 'Vendredi 3 juillet 2026', '14 h – 18 h'],
    ])('le jour suit le fuseau de l’établissement autour de minuit (%s)', (zone, date, slot) => {
      jest.setSystemTime(new Date('2026-07-03T02:00:00Z'));
      const { container } = card({
        business_timezone: zone,
        ...hours({ all_years: true, weekday_slots: { thursday: [{ start: '09:00', end: '12:00' }], friday: [{ start: '14:00', end: '18:00' }] } }),
      });

      expect(screen.getByText(date)).toBeInTheDocument();
      expect(today(container)).toEqual([slot]);
    });

    it('le statut du serveur ne s’affiche qu’une fois, dans la carte des horaires', () => {
      const { container } = card({
        open_now: true,
        capacity: [{ code: { name: 'Personnes' }, value: 120 }],
        ...hours({ all_years: true, weekday_slots: everyDayWithoutTimes }),
      });

      expect(screen.getAllByText('Ouvert actuellement')).toHaveLength(1);
      expect(container.querySelectorAll('.detail-opening-hero')).toHaveLength(1);
    });

    it('le papier reçoit la semaine de chaque plage, sans avoir à la déplier', () => {
      const { container } = card(hours({ all_years: true, weekday_slots: everyDayWithoutTimes }));
      const details = container.querySelector('details.detail-opening-period__week') as HTMLDetailsElement;
      expect(details).not.toHaveAttribute('open');

      act(() => { window.dispatchEvent(new Event('beforeprint')); });
      expect(details).toHaveAttribute('open');
      act(() => { window.dispatchEvent(new Event('afterprint')); });
      expect(details).not.toHaveAttribute('open');
    });
  });

  // ── PLAN 8.5 — intégrité des onglets : chaque onglet visible expose sa cible via
  //    aria-controls, il existe EXACTEMENT un élément portant cet id, et cliquer
  //    l'onglet appelle scrollIntoView sur cette cible (aucune ancre cassée). ──
  function expectEveryDetailTabToHaveTarget() {
    const nav = screen.getByRole('navigation', { name: /sections de la fiche/i });
    const tabs = within(nav).getAllByRole('button');
    expect(tabs.length).toBeGreaterThan(0);
    const scrollSpy = Element.prototype.scrollIntoView as jest.Mock;
    for (const tab of tabs) {
      const targetId = tab.getAttribute('aria-controls');
      expect(targetId).toBeTruthy();
      const targets = document.querySelectorAll(`[id="${targetId}"]`);
      expect(targets).toHaveLength(1); // une cible unique, jamais d'ancre cassée
      scrollSpy.mockClear();
      fireEvent.click(tab);
      expect(scrollSpy).toHaveBeenCalled();
      expect(scrollSpy.mock.instances).toContain(targets[0]);
    }
  }

  describe('§8.5 intégrité des onglets — chaque onglet visible a exactement une cible', () => {
    const hoursRaw = {
      opening_times: {
        periods_current: [
          {
            label: 'Toute l’année',
            date_start: '2026-01-01',
            date_end: '2026-12-31',
            weekday_slots: {
              monday: [{ start: '09:00', end: '18:00' }],
              tuesday: [{ start: '09:00', end: '18:00' }],
            },
          },
        ],
      },
    };

    const cases: Array<{ name: string; data: ObjectDetail }> = [
      { name: 'objet générique vide', data: makeObject('empty-1', 'Bureau', 'SRV', {}) },
      { name: 'horaires seuls (sans tarifs)', data: makeObject('hours-1', 'Point info', 'SRV', hoursRaw) },
      { name: 'tarifs seuls (sans horaires)', data: makeObject('prices-1', 'Musée', 'SRV', { prices: [{ label: 'Adulte', amount: 12, currency: 'EUR' }] }) },
      { name: 'objet avec médias', data: makeObject('media-1', 'Hôtel', 'HOT', { media: [{ id: 'm1', url: 'https://example.com/a.jpg', title: 'A', is_main: true }, { id: 'm2', url: 'https://example.com/b.jpg', title: 'B' }] }) },
      { name: 'FMA date canonique seule', data: makeObject('fma-canon', 'Fête', 'FMA', { fma: [{ event_start_date: '2099-07-14', event_end_date: '2099-07-18' }] }) },
      { name: 'FMA avec occurrences', data: makeObject('fma-occ', 'Fête', 'FMA', { fma_occurrences: [{ id: 'o1', start_at: '2099-07-14', end_at: '2099-07-18', state: 'scheduled' }] }) },
      { name: 'RES cuisines seules', data: makeObject('res-cui', 'Table', 'RES', { cuisine_types: [{ code: 'creole', name: 'Créole' }] }) },
      { name: 'RES carte complète', data: makeObject('res-menu', 'Table', 'RES', { menus: [{ name: 'Carte', items: [{ name: 'Cari poulet', price: '14', section: { name: 'Plats', position: 1 } }] }] }) },
      { name: 'ASC faits activité', data: makeObject('asc-1', 'Canyoning', 'ASC', { activity: { duration_min: '180', min_participants: '2', max_participants: '6', guide_required: true } }) },
      {
        name: 'ITI étapes + profil + géométrie',
        data: makeObject('iti-1', 'Boucle du Piton', 'ITI', {
          itinerary_details: {
            stages: [{ id: 's1', name: 'Belvédère', description: 'Vue panoramique', extra: { kind: 'viewpoint' } }],
            profiles: [
              { id: 'p1', position_m: 0, elevation_m: 100 },
              { id: 'p2', position_m: 500, elevation_m: 180 },
              { id: 'p3', position_m: 1000, elevation_m: 260 },
            ],
            track_geojson: { type: 'LineString', coordinates: [[55.4, -21.1], [55.5, -21.2]] },
          },
        }),
      },
      { name: 'objet avec notes internes', data: makeObject('notes-1', 'Hôtel Notes', 'HOT', { private_notes: [{ id: 'n1', body: 'Note interne', created_at: '2026-01-05T08:00:00.000Z', audience: 'private', category: 'general', created_by: { id: 'usr-1', display_name: 'Alice', avatar_url: null } }] }) },
    ];

    it.each(cases)('aucune ancre cassée — $name', ({ data }) => {
      renderDetail(data);
      expectEveryDetailTabToHaveTarget();
    });
  });

  // ── PLAN 8.6 — matrice type→sections : chaque fixture reçoit des données ÉTRANGÈRES
  //    (menu + activité + occurrences FMA + étapes ITI) et l'on prouve que seul
  //    l'archétype du type rend ses sections — jamais celles d'un autre. ──
  describe('§8.6 matrice type→sections — la config d’archétype empêche toute fuite inter-type', () => {
    const foreignRaw = {
      cuisine_types: [{ code: 'creole', name: 'Créole' }],
      menus: [{ name: 'Carte', items: [{ name: 'Cari poulet', price: '14', section: { name: 'Plats', position: 1 } }] }],
      activity: { duration_min: '180', min_participants: '2', max_participants: '6', guide_required: true },
      fma_occurrences: [{ id: 'o1', start_at: '2099-07-14', end_at: '2099-07-18', state: 'scheduled' }],
      itinerary_details: { stages: [{ id: 's1', name: 'Cascade', description: 'Belvédère', extra: { kind: 'viewpoint' } }] },
    };

    type SectionExpect = { menu: boolean; activity: boolean; event: boolean; itinerary: boolean };
    const NONE: SectionExpect = { menu: false, activity: false, event: false, itinerary: false };
    const matrix: Array<[string, SectionExpect]> = [
      ['HOT', NONE], ['HPA', NONE], ['HLO', NONE], ['CAMP', NONE], ['RVA', NONE],
      ['RES', { menu: true, activity: false, event: false, itinerary: false }],
      ['ASC', { menu: false, activity: true, event: false, itinerary: false }],
      ['ACT', { menu: false, activity: true, event: false, itinerary: false }],
      ['ITI', { menu: false, activity: false, event: false, itinerary: true }],
      ['FMA', { menu: false, activity: false, event: true, itinerary: false }],
      ['LOI', NONE], ['PCU', NONE], ['PNA', NONE], ['PRD', NONE],
      ['PSV', NONE], ['VIL', NONE], ['COM', NONE], ['SPU', NONE],
    ];

    it.each(matrix)('%s : ne rend que les sections de son archétype', (code, expected) => {
      renderDetail(makeObject(`obj-${code}`, `Fiche ${code}`, code, foreignRaw));

      // L'aperçu (conteneur d'ancre) est toujours présent, quel que soit le type.
      expect(document.getElementById('detail-section-overview')).not.toBeNull();

      // Cuisine & carte (RES uniquement) — libellé partagé onglet + titre ⇒ getAllByText.
      if (expected.menu) {
        expect(screen.getAllByText('Cuisine & carte').length).toBeGreaterThan(0);
      } else {
        expect(screen.queryByText('Cuisine & carte')).not.toBeInTheDocument();
      }

      // Fiche activité (ASC/ACT uniquement).
      if (expected.activity) {
        expect(screen.getAllByText('Fiche activité').length).toBeGreaterThan(0);
      } else {
        expect(screen.queryByText('Fiche activité')).not.toBeInTheDocument();
      }

      // Section de dates (FMA uniquement) — « Prochaine date » et/ou « Toutes les dates ».
      if (expected.event) {
        // « Toutes les dates » n'est qu'un titre de section (l'onglet s'appelle « Dates ») ⇒ 1 seul.
        expect(screen.queryByText('Toutes les dates')).toBeInTheDocument();
      } else {
        expect(screen.queryByText('Toutes les dates')).not.toBeInTheDocument();
        expect(screen.queryByText('Prochaine date')).not.toBeInTheDocument();
      }

      // Étapes du parcours (ITI uniquement) — titre de section (l'onglet s'appelle « Étapes »).
      if (expected.itinerary) {
        expect(screen.getByText("Étapes du parcours")).toBeInTheDocument();
      } else {
        expect(screen.queryByText("Étapes du parcours")).not.toBeInTheDocument();
      }
    });
  });

  // ---------------------------------------------------------------------------------------
  // 2026-08-28 — la carte d'acteur mène à sa fiche CRM. Deux gardes : accès au module /crm
  // (éditeur ou plus, via le registre NAV_ITEMS) ET périmètre CRM sur cette fiche
  // (contacts_restricted, qui EST le prédicat api.can_read_actor_contacts).
  // ---------------------------------------------------------------------------------------
  const actorLinkData: ObjectDetail = {
    id: 'hotel-crm-link',
    name: 'Hotel Lien CRM',
    type: 'HOT',
    raw: {
      descriptions: { description: 'Hotel dont l acteur mene au CRM.' },
      actors: [
        {
          id: 'actor-42',
          display_name: 'Mme Mélissa Fontaine',
          role: { name: 'Exploitant' },
          contacts: [{ kind: { code: 'mobile', name: 'Mobile' }, value: '0692068575' }],
          contacts_restricted: false,
          // `visibility: 'partners'` (pas 'public') tient le mobile de l'acteur HORS de
          // « Contact » (chantier 3a) : sinon la dédup §3a le retire de la carte équipe car
          // il serait déjà visible ailleurs, et le test ci-dessous ne pourrait rien asserter
          // sur la ligne meta À L'INTÉRIEUR du lien.
          visibility: 'partners',
        },
      ],
    },
  };

  it('éditeur + acteur dans le périmètre CRM : la carte est un lien vers /crm?acteur=', () => {
    useSessionStore.setState({ role: 'super_admin', canEditObjects: true });

    renderDetail(actorLinkData);

    // Nom accessible EXACT : si l'icône (censée être aria-hidden) fuyait du texte, le nom
    // accessible ne serait plus cette chaîne pile — getByRole avec une chaîne exacte (pas une
    // regex) est donc lui-même une assertion sur l'icône, en plus du test dédié ci-dessous.
    const link = screen.getByRole('link', { name: 'Ouvrir la fiche CRM de Mme Mélissa Fontaine' });
    expect(link).toHaveAttribute('href', '/crm?acteur=actor-42');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
    // Finding 1 (revue) : sans ça, un mousedown sur le <a> démarre un drag de lien natif
    // (Chrome/Firefox) qui avale la sélection à la souris de la coordonnée affichée dans la carte.
    expect(link).toHaveAttribute('draggable', 'false');

    // Finding 2 (revue) : l'invariant de conception est que la branche <a> rend EXACTEMENT le
    // même contenu que la branche <div> (rôle + coordonnée) — le lien ne change que l'affordance,
    // jamais l'information. On l'assert avec within(link) pour prouver que ce contenu est bien
    // À L'INTÉRIEUR de l'ancre, pas seulement présent ailleurs sur la page.
    expect(within(link).getByText('Exploitant')).toBeInTheDocument();
    expect(within(link).getByText('Mobile: 0692068575')).toBeInTheDocument();

    // Finding 3 (revue) : l'icône CRM ne doit jamais devenir annonçable au lecteur d'écran.
    const icon = link.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('lecteur seul (canEditObjects=false) : pas de lien, mais l’acteur reste affiché', () => {
    // Membre d'ORG en lecture seule : il voit l'équipe (son e-mail est celui de l'ORG)
    // mais /crm lui est masqué — la garde retire l'AFFORDANCE, jamais l'information.
    useSessionStore.setState({
      role: 'tourism_agent',
      email: 'membre@oti.re',
      canEditObjects: false,
    });

    renderDetail({
      ...actorLinkData,
      id: 'hotel-crm-readonly',
      raw: {
        ...actorLinkData.raw,
        organizations: [
          {
            id: 'org-1',
            name: 'OTI du Sud',
            link_type: 'Editeur',
            contacts: [{ kind_code: 'email', value: 'membre@oti.re' }],
          },
        ],
      },
    });

    expect(screen.getByText('Mme Mélissa Fontaine')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /fiche CRM/i })).not.toBeInTheDocument();
  });

  it('éditeur hors périmètre CRM (contacts_restricted) : pas de lien, message §208 conservé', () => {
    useSessionStore.setState({ role: 'super_admin', canEditObjects: true });

    renderDetail({
      id: 'hotel-crm-restricted',
      name: 'Hotel Hors Perimetre',
      type: 'HOT',
      raw: {
        descriptions: { description: 'Fiche publiee par une autre ORG.' },
        actors: [
          {
            id: 'actor-43',
            display_name: 'Jean Dupont',
            role: { name: 'Direction' },
            contacts: [],
            contacts_restricted: true,
          },
        ],
      },
    });

    expect(screen.getByText('Jean Dupont')).toBeInTheDocument();
    expect(screen.getByText("Coordonnées réservées à l'organisation éditrice.")).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /fiche CRM/i })).not.toBeInTheDocument();
  });
});

/**
 * Rendu du logo de label DANS le tiroir.
 *
 * Distinct de la garde de `utils.test.ts`, qui ne prouve que le portage parser :
 * ici on verifie que la chip emet vraiment une balise <img>. Les deux sont
 * necessaires — le parser peut porter `iconUrl` sans que le composant l'affiche,
 * et c'est exactement l'ecart qui rend un cablage « fait » invisible a l'ecran.
 *
 * Les assertions portent sur LA CHIP, pas sur la page : le libelle du label
 * apparait aussi dans l'aria-label et dans d'autres sections, donc un
 * `getByText` global remonte plusieurs noeuds et ne prouve rien de precis.
 */
describe('ObjectDetailView — logos de labels', () => {
  afterEach(settleDocumentLoads);

  it('rend le logo dans la chip ET conserve le libelle', () => {
    const { container } = renderDetail({
      id: 'obj-logo',
      name: 'Fiche logo',
      raw: {
        id: 'obj-logo',
        name: 'Fiche logo',
        classifications: [
          {
            id: 'class-logo',
            scheme: 'gites_epics',
            value: '3',
            scheme_icon_url: 'https://cdn.example/labels/gites_epics.png',
          },
        ],
      },
    });

    const chip = container.querySelector('.detail-chip--distinction');
    expect(chip).not.toBeNull();

    const logo = chip!.querySelector('img.detail-chip__logo');
    expect(logo).toHaveAttribute('src', 'https://cdn.example/labels/gites_epics.png');
    // Decoratif : le sens passe par le texte, jamais par l'image.
    expect(logo).toHaveAttribute('alt', '');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    // Le logo DECORE le libelle, il ne le remplace pas.
    expect(chip!.textContent).toContain('Gites de France');
  });

  it('n emet aucune img quand le schema n a pas de logo', () => {
    const { container } = renderDetail({
      id: 'obj-nologo',
      name: 'Fiche sans logo',
      raw: {
        id: 'obj-nologo',
        name: 'Fiche sans logo',
        classifications: [{ id: 'class-nologo', scheme: 'hot_stars', value: '3' }],
      },
    });

    const chip = container.querySelector('.detail-chip--distinction');
    expect(chip).not.toBeNull();
    // Pas de <img src=""> parasite : un src vide relance une requete sur la page.
    expect(container.querySelector('.detail-chip__logo')).toBeNull();
    expect(chip!.textContent?.trim()).not.toBe('');
  });
});
