import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, renderHook } from '@testing-library/react';

jest.mock('../../../hooks/useExplorerQueries', () => ({
  useLocationReferenceOptionsQuery: () => ({
    data: { lieuDits: ['Bras-Long', 'Centre Ville', 'La Plaine des Cafres'] },
    isLoading: false,
    isError: false,
  }),
}));

jest.mock('../widgets/geocode-address', () => ({
  geocodeAddress: jest.fn(),
  searchAddresses: jest.fn(),
}));

jest.mock('../../../components/markdown/MarkdownEditorLazy', () => ({
  MarkdownEditorLazy: ({ value, onChange, ariaLabel }: { value: string; onChange: (md: string) => void; ariaLabel: string }) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

jest.mock('react-map-gl/maplibre', () => ({
  Map: ({ children, onClick }: { children?: ReactNode; onClick?: (e: { lngLat: { lat: number; lng: number } }) => void }) => (
    <button type="button" data-testid="location-pin-map" onClick={() => onClick?.({ lngLat: { lat: -21.2, lng: 55.5 } })}>
      {children}
    </button>
  ),
  Marker: ({ children }: { children?: ReactNode }) => <div data-testid="location-pin-marker">{children}</div>,
  NavigationControl: () => null,
}));
import { useObjectEditorState } from '../useObjectEditorState';
import { SectionLocation } from './SectionLocation';
import { geocodeAddress, searchAddresses } from '../widgets/geocode-address';
import type { ObjectWorkspaceModules } from '../../../services/object-workspace-parser';
import type { ObjectWorkspacePermissions } from '../../../services/object-workspace';

const geocodeAddressMock = geocodeAddress as jest.Mock;
const searchAddressesMock = searchAddresses as jest.Mock;

beforeEach(() => {
  searchAddressesMock.mockReset();
  searchAddressesMock.mockResolvedValue([]);
  geocodeAddressMock.mockReset();
});

const BAN_HIT = {
  latitude: '-21.271070',
  longitude: '55.467030',
  label: '38 Chemin Dijoux 97414 Entre-Deux',
  name: '38 Chemin Dijoux',
  postcode: '97414',
  city: 'Entre-Deux',
  citycode: '97403',
  score: 0.82,
};

const perms = {} as ObjectWorkspacePermissions;

function modules(): ObjectWorkspaceModules {
  return {
    generalInfo: { name: 'A', commercialVisibility: 'full' },
    location: {
      main: {
        recordId: null,
        address1: '38 Chemin du Bel Air',
        address1Suite: '',
        address2: '',
        address3: '',
        postcode: '97414',
        city: "L'Entre-Deux",
        codeInsee: '',
        lieuDit: 'Bras-Long',
        direction: '',
        latitude: '',
        longitude: '',
        zoneTouristique: '',
      },
      places: [],
      zoneCodes: [],
    },
    publication: {
      status: 'published',
      publishedAt: '',
      isEditing: true,
      moderation: {
        availability: 'available',
        pendingCount: 1,
        unavailableReason: null,
        items: [
          {
            id: 'chg-demo-lieudit',
            targetTable: 'object_location',
            action: 'update',
            status: 'pending',
            submittedAt: '2026-03-12',
            reviewedAt: '',
            appliedAt: '',
            reviewNote: '',
            summary: 'lieu_dit · Bras-Long -> Bras Long',
            field: 'lieu_dit',
            beforeValue: 'Bras-Long',
            afterValue: 'Bras Long',
            submittedByLabel: 'Jean Martin · Prestataire',
          },
        ],
      },
      printPublications: { availability: 'available', selectionCount: 0, unavailableReason: null, items: [] },
    },
  } as unknown as ObjectWorkspaceModules;
}

describe('SectionLocation', () => {
  it('renders the address into the controlled field', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(screen.getByDisplayValue('38 Chemin du Bel Air')).toBeInTheDocument();
  });

  it('marks a place as having no postal address without changing its GPS or stored address', () => {
    const draft = modules();
    draft.location.main.latitude = '-21.27';
    draft.location.main.longitude = '55.46';
    function Harness() {
      const editor = useObjectEditorState('o1', draft);
      return <SectionLocation editor={editor} permissions={perms} />;
    }
    render(<Harness />);

    const choice = screen.getByRole('checkbox', { name: 'Ce lieu n’a pas d’adresse postale' });
    fireEvent.click(choice);
    expect(choice).toBeChecked();
    expect(screen.queryByDisplayValue('38 Chemin du Bel Air')).not.toBeInTheDocument();
    expect(screen.getByDisplayValue('97414')).toBeInTheDocument();
    expect(screen.getByDisplayValue('-21.27')).toBeInTheDocument();
    expect(screen.getByDisplayValue('55.46')).toBeInTheDocument();
    fireEvent.click(choice);
    expect(screen.getByDisplayValue('38 Chemin du Bel Air')).toBeInTheDocument();
  });

  it('shows pending lieu-dit review with validate action', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(screen.getByText('Bras-Long')).toHaveClass('pending-value--current');
    expect(screen.getByText('Bras Long')).toHaveClass('pending-value--proposed');
    expect(screen.getByRole('button', { name: 'Valider' })).toBeInTheDocument();
  });

  it('asks for confirmation before committing coordinates from the map', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    act(() => {
      fireEvent.click(screen.getByTestId('location-pin-map'));
    });
    expect(result.current.draft.location.main.latitude).toBe('');
    expect(screen.getByRole('group', { name: 'Confirmer le déplacement du repère GPS' })).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Oui' }));
    });
    expect(result.current.draft.location.main.latitude).toBe('-21.200000');
    expect(result.current.draft.location.main.longitude).toBe('55.500000');
  });

  it('reverts a pending map move when the user declines', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    act(() => {
      fireEvent.click(screen.getByTestId('location-pin-map'));
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Non' }));
    });
    expect(result.current.draft.location.main.latitude).toBe('');
    expect(screen.queryByRole('group', { name: 'Confirmer le déplacement du repère GPS' })).not.toBeInTheDocument();
  });

  it('formats address on blur', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    const address = screen.getByDisplayValue('38 Chemin du Bel Air');
    fireEvent.change(address, { target: { value: '12 rue de la gare' } });
    fireEvent.blur(address);
    expect(result.current.draft.location.main.address1).toBe('12 Rue de la Gare');
  });

  it('uses a combobox for lieu-dit with corpus suggestions', () => {
    const base = modules();
    base.publication.moderation = {
      availability: 'available',
      pendingCount: 0,
      unavailableReason: null,
      items: [],
    };
    const { result } = renderHook(() => useObjectEditorState('o1', base));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    const lieuDit = screen.getByRole('combobox', { name: 'Lieu-dit' });
    fireEvent.change(lieuDit, { target: { value: 'centre' } });
    fireEvent.click(screen.getByRole('option', { name: 'Centre Ville' }));
    expect(result.current.draft.location.main.lieuDit).toBe('Centre Ville');
  });

  it('does not surface object_zone commune codes (itinerary-only concern)', () => {
    const base = modules();
    base.location.zoneCodes = ['97416'];
    const { result } = renderHook(() => useObjectEditorState('o1', base));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(screen.queryByText('Communes associées')).not.toBeInTheDocument();
    expect(screen.queryByText('97416')).not.toBeInTheDocument();
  });

  it('no longer renders Bureau postal nor Zone touristique', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(screen.queryByText('Bureau postal')).not.toBeInTheDocument();
    expect(screen.queryByText(/zone touristique/i)).not.toBeInTheDocument();
  });

  it.each(['combobox', 'textbox'] as const)('links one inline publication error to the empty Commune %s until corrected', (role) => {
    const draft = modules();
    draft.location.main.city = ' ';
    if (role === 'combobox') draft.location.zoneOptions = [{ code: '97411', label: 'Saint-Pierre' }];
    function Harness() {
      const editor = useObjectEditorState('o1', draft);
      return <SectionLocation editor={editor} permissions={perms} />;
    }
    render(<Harness />);
    const commune = screen.getByRole(role, { name: 'Commune' });
    const message = 'À compléter avant publication.';
    expect(screen.getByText(message)).toHaveAttribute('id', commune.getAttribute('aria-describedby'));
    expect(commune).toHaveAccessibleDescription(message);
    expect(commune).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(commune, { target: { value: role === 'combobox' ? '97411' : 'Saint-Pierre' } });
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(commune).not.toHaveAttribute('aria-invalid');
    expect(commune).not.toHaveAttribute('aria-describedby');
  });

  it('accepts a standalone INSEE code even if the GPS still needs attention', () => {
    const draft = modules();
    draft.location.main.city = '';
    draft.location.main.codeInsee = '97411';
    const { result } = renderHook(() => useObjectEditorState('o1', draft));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(screen.queryByText('À compléter avant publication.')).not.toBeInTheDocument();
  });

  it('uses a ref_commune select for Commune and snaps the legacy city text to its option', () => {
    const base = modules();
    base.location.zoneOptions = [
      { code: '97414', label: "L'Entre-Deux" },
      { code: '97411', label: 'Saint-Pierre' },
    ];
    const { result } = renderHook(() => useObjectEditorState('o1', base));
    render(<SectionLocation editor={result.current} permissions={perms} />);

    const commune = screen.getByRole('combobox', { name: 'Commune' });
    // Legacy row (city text, no INSEE code) snaps to the matching option.
    expect(commune).toHaveValue('97414');

    fireEvent.change(commune, { target: { value: '97411' } });
    expect(result.current.draft.location.main.codeInsee).toBe('97411');
    expect(result.current.draft.location.main.city).toBe('Saint-Pierre');
  });

  it('falls back to a free-text Commune input when the commune catalog is empty', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    const commune = screen.getByRole('textbox', { name: 'Commune' });
    expect(commune).toHaveValue("L'Entre-Deux");
    fireEvent.change(commune, { target: { value: 'Le Tampon' } });
    expect(result.current.draft.location.main.city).toBe('Le Tampon');
  });

  it("edits the plan d'accès text into object_location.direction (moved from §04)", () => {
    const base = modules();
    base.location.main.direction = "Suivre la D27 jusqu'au village";
    const { result } = renderHook(() => useObjectEditorState('o1', base));
    render(<SectionLocation editor={result.current} permissions={perms} />);

    const direction = screen.getByLabelText("Descriptif du plan d'accès") as HTMLTextAreaElement;
    expect(direction.value).toBe("Suivre la D27 jusqu'au village");
    fireEvent.change(direction, { target: { value: 'Au rond-point, 2e sortie' } });
    expect(result.current.draft.location.main.direction).toBe('Au rond-point, 2e sortie');
  });

  it('geocodes AND standardizes the address on a confident BAN match', async () => {
    geocodeAddressMock.mockResolvedValue(BAN_HIT);
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);

    const button = screen.getByRole('button', { name: "Géocoder l'adresse" });
    expect(button).toBeEnabled();
    await act(async () => {
      fireEvent.click(button);
    });

    expect(geocodeAddressMock).toHaveBeenCalledWith({
      address1: '38 Chemin du Bel Air',
      postcode: '97414',
      city: "L'Entre-Deux",
    });
    const main = result.current.draft.location.main;
    expect(main.latitude).toBe('-21.271070');
    expect(main.longitude).toBe('55.467030');
    // Standardized (BAN) address replaces the free-text one.
    expect(main.address1).toBe('38 Chemin Dijoux');
    expect(main.postcode).toBe('97414');
    expect(main.city).toBe('Entre-Deux');
    expect(main.codeInsee).toBe('97403');
    expect(screen.getByText(/adresse standardisée/i)).toBeInTheDocument();
  });

  it('applies nothing on a low-confidence BAN match and says so', async () => {
    geocodeAddressMock.mockResolvedValue({ ...BAN_HIT, score: 0.41 });
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "Géocoder l'adresse" }));
    });

    const main = result.current.draft.location.main;
    expect(main.latitude).toBe('');
    expect(main.address1).toBe('38 Chemin du Bel Air');
    expect(screen.getByText(/correspondance incertaine/i)).toBeInTheDocument();
  });

  it('does not write a commune outside the admin-defined ref_commune scope (BAN pick)', async () => {
    geocodeAddressMock.mockResolvedValue({ ...BAN_HIT, citycode: '97499', city: 'Hors Scope' });
    const base = modules();
    base.location.zoneOptions = [
      { code: '97414', label: "L'Entre-Deux" },
      { code: '97411', label: 'Saint-Pierre' },
    ];
    const { result } = renderHook(() => useObjectEditorState('o1', base));
    render(<SectionLocation editor={result.current} permissions={perms} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "Géocoder l'adresse" }));
    });

    const main = result.current.draft.location.main;
    // Standardized street + GPS still apply…
    expect(main.address1).toBe('38 Chemin Dijoux');
    expect(main.latitude).toBe('-21.271070');
    // …but the out-of-scope commune is NOT written (admin scope preserved).
    expect(main.codeInsee).toBe('');
    expect(main.city).toBe("L'Entre-Deux");
    expect(screen.getByText(/hors du périmètre/i)).toBeInTheDocument();
  });

  it('fills the standardized address, commune and GPS from an autocomplete pick', async () => {
    jest.useFakeTimers();
    try {
      searchAddressesMock.mockResolvedValue([BAN_HIT]);
      const { result } = renderHook(() => useObjectEditorState('o1', modules()));
      render(<SectionLocation editor={result.current} permissions={perms} />);

      const address = screen.getByRole('combobox', { name: 'Adresse' });
      fireEvent.change(address, { target: { value: '38 chemin dij' } });
      await act(async () => {
        jest.advanceTimersByTime(350);
      });

      fireEvent.click(await screen.findByRole('option', { name: /38 Chemin Dijoux 97414 Entre-Deux/ }));

      const main = result.current.draft.location.main;
      expect(main.address1).toBe('38 Chemin Dijoux');
      expect(main.postcode).toBe('97414');
      expect(main.city).toBe('Entre-Deux');
      expect(main.codeInsee).toBe('97403');
      expect(main.latitude).toBe('-21.271070');
      expect(main.longitude).toBe('55.467030');
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows a not-found message when the geocoder has no match (coords untouched)', async () => {
    geocodeAddressMock.mockResolvedValue(null);
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "Géocoder l'adresse" }));
    });

    expect(screen.getByText(/adresse introuvable/i)).toBeInTheDocument();
    expect(result.current.draft.location.main.latitude).toBe('');
  });

  it('shows a service-unavailable message when the geocoder throws', async () => {
    geocodeAddressMock.mockRejectedValue(new Error('503'));
    const { result } = renderHook(() => useObjectEditorState('o1', modules()));
    render(<SectionLocation editor={result.current} permissions={perms} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "Géocoder l'adresse" }));
    });

    expect(screen.getByText(/indisponible/i)).toBeInTheDocument();
    expect(result.current.draft.location.main.latitude).toBe('');
  });

  it('disables the geocode button when the address is empty', () => {
    const base = modules();
    base.location.main.address1 = '';
    const { result } = renderHook(() => useObjectEditorState('o1', base));
    render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(screen.getByRole('button', { name: "Géocoder l'adresse" })).toBeDisabled();
  });
});
