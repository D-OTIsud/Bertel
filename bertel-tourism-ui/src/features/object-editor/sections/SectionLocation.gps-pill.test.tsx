import type { ReactNode } from 'react';
import { render, renderHook } from '@testing-library/react';

jest.mock('../../../hooks/useExplorerQueries', () => ({
  useLocationReferenceOptionsQuery: () => ({ data: { lieuDits: [] }, isLoading: false, isError: false }),
}));

jest.mock('../widgets/geocode-address', () => ({
  geocodeAddress: jest.fn(),
  searchAddresses: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../components/markdown/MarkdownEditorLazy', () => ({
  MarkdownEditorLazy: ({ value, onChange, ariaLabel }: { value: string; onChange: (md: string) => void; ariaLabel: string }) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

jest.mock('react-map-gl/maplibre', () => ({
  Map: ({ children }: { children?: ReactNode }) => <div data-testid="location-pin-map">{children}</div>,
  Marker: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  NavigationControl: () => null,
}));

import { useObjectEditorState } from '../useObjectEditorState';
import { SectionLocation } from './SectionLocation';
import type { ObjectWorkspaceModules } from '../../../services/object-workspace-parser';
import type { ObjectWorkspacePermissions } from '../../../services/object-workspace';

const perms = {} as ObjectWorkspacePermissions;

function modules(main: Partial<Record<string, string>>): ObjectWorkspaceModules {
  return {
    generalInfo: { name: 'A', commercialVisibility: 'full' },
    location: {
      main: {
        recordId: null,
        address1: '38 Chemin du Bel Air',
        address1Suite: '',
        address2: '',
        address3: '',
        postcode: '',
        city: '',
        codeInsee: '',
        lieuDit: '',
        direction: '',
        latitude: '-21.27',
        longitude: '55.46',
        zoneTouristique: '',
        ...main,
      },
      places: [],
      zoneCodes: [],
    },
    publication: {
      status: 'draft',
      publishedAt: '',
      isEditing: true,
      moderation: { availability: 'available', pendingCount: 0, unavailableReason: null, items: [] },
      printPublications: { availability: 'available', selectionCount: 0, unavailableReason: null, items: [] },
    },
  } as unknown as ObjectWorkspaceModules;
}

function pill(container: HTMLElement) {
  return container.querySelector('#section-02 .fs__head .fs-pill') as HTMLElement;
}

describe('SectionLocation — pastille GPS', () => {
  it('ne dit jamais « Géocodé » en vert quand la commune obligatoire manque', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules({ city: '', codeInsee: '' })));
    const { container } = render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(pill(container)).toHaveTextContent('Coordonnées GPS présentes');
    expect(pill(container)).toHaveClass('neutral');
    expect(pill(container)).not.toHaveClass('ok');
    expect(container).not.toHaveTextContent(/Géocodé/);
  });

  it('reste positive quand GPS et commune sont renseignés', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules({ city: 'Entre-Deux' })));
    const { container } = render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(pill(container)).toHaveTextContent('Coordonnées GPS présentes');
    expect(pill(container)).toHaveClass('ok');
  });

  it('signale toujours un GPS manquant, indépendamment de la commune', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modules({ latitude: '', longitude: '', city: 'Entre-Deux' })));
    const { container } = render(<SectionLocation editor={result.current} permissions={perms} />);
    expect(pill(container)).toHaveTextContent('GPS manquant');
    expect(pill(container)).toHaveClass('warn');
  });
});
