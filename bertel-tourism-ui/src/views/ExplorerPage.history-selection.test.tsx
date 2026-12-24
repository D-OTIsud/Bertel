// Same fixture and page mocks as the recovered ExplorerPage.selection suite.
// Keep the two real URL hooks mounted alongside the real page, query hooks and toolbar.
import type {CSSProperties,ReactNode} from 'react';
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {toast} from 'sonner';
import ExplorerPage from '@/views/ExplorerPage';
import {useExplorerUrlSync} from '@/hooks/useExplorerUrlSync';
import {useExplorerContextSync} from '@/hooks/useExplorerContextSync';
import {buildSearchParams} from '@/lib/explorer-search-params';
import {useExplorerViewStore} from '@/store/explorer-view-store';
import {useExplorerStore} from '@/store/explorer-store';
import {useUiStore} from '@/store/ui-store';
import {useSessionStore} from '@/store/session-store';
import {fetchExplorerCardsPage,listObjectMarkers} from '@/services/rpc';
import {createListFromSelection} from '@/services/lists';

import type {ObjectCard} from '@/types/domain';

const mockEaseTo = jest.fn();
const mockFitBounds = jest.fn();
let mockClustered = false;


jest.mock('react-map-gl/maplibre', () => {
  const React = require('react') as typeof import('react');
  return {
    Map: React.forwardRef(function MockMap({ children }: { children: ReactNode }, ref) {
      const surfaceRef = React.useRef<HTMLDivElement>(null);
      React.useImperativeHandle(ref, () => ({
        getMap: () => ({ easeTo: mockEaseTo, fitBounds: mockFitBounds, getCanvas: () => surfaceRef.current }),
        easeTo: mockEaseTo,
        unproject: ([x, y]: number[]) => ({ lng: 55.35 + x / 1000, lat: -21.15 - y / 1000 }),
      }));
      return <div ref={surfaceRef} tabIndex={-1} data-testid="map-surface">{children}</div>;
    }),
    Marker: ({ children, longitude, latitude, style }: {
      children: ReactNode;
      longitude: number;
      latitude: number;
      style?: CSSProperties;
    }) => <div data-testid="map-marker" data-longitude={longitude} data-latitude={latitude} style={style}>{children}</div>,
    Popup: ({ children, longitude, latitude, focusAfterOpen, className }: {
      children: ReactNode;
      longitude: number;
      latitude: number;
      focusAfterOpen?: boolean;
      className?: string;
    }) => <div data-testid="map-popup" className={className} data-longitude={longitude} data-latitude={latitude} data-focus-after-open={String(focusAfterOpen)}>{children}</div>,
    Source: ({ children }: { children: ReactNode }) => <>{children}</>,
    Layer: () => null,
    NavigationControl: () => null,
  };
});

jest.mock('use-supercluster', () => ({
  __esModule: true,
  default: ({ points }: { points: unknown[] }) => ({
    clusters: mockClustered ? [{
      type: 'Feature',
      id: 1,
      properties: { cluster: true, point_count: 2, typeCounts: { HLO: 2 } },
      geometry: { type: 'Point', coordinates: [55.5, -21.1] },
    }] : points,
    supercluster: { getClusterExpansionZoom: () => 13 },
  }),
}));

jest.mock('@/hooks/useItiTracks', () => ({ useItiTracks: () => ({ tracks: [], isLoading: false }) }));

jest.mock('@/components/explorer/MapLegend', () => ({ MapLegend: () => null }));

let mockSearch = new URLSearchParams();
const mockRouter = {push:jest.fn(),replace:jest.fn()};
const mockDatabase = jest.fn(()=>{throw Error('No service calls in this lab');});
jest.mock('next/navigation',()=>({useSearchParams:()=>mockSearch,useRouter:()=>mockRouter}));
jest.mock('@/lib/supabase',()=>({getApiClient:()=>mockDatabase(),getSupabaseClient:()=>mockDatabase()}));
jest.mock('@/services/rpc',()=>({...jest.requireActual('@/services/rpc'),fetchExplorerCardsPage:jest.fn(),listObjectMarkers:jest.fn()}));
jest.mock('@/services/lists',()=>({...jest.requireActual('@/services/lists'),createListFromSelection:jest.fn()}));
jest.mock('@/services/explorer-reference',()=>({listExplorerReferences:async()=>({})}));
jest.mock('@/services/thesaurus-generation',()=>({...jest.requireActual('@/services/thesaurus-generation'),
  fetchThesaurusGeneration:jest.fn(async()=>null)}));
jest.mock('@/hooks/useMediaQuery',()=>({useMediaQuery:()=>false}));
jest.mock('@/components/explorer/FiltersPanel',()=>({FiltersPanel:()=>null}));
jest.mock('@/components/explorer/ExplorerActiveFilters',()=>({ExplorerActiveFilters:()=>null}));
jest.mock('@/components/explorer/ResultsList',()=>({
  ResultsList: ({ selectionAction }: { selectionAction?: React.ReactNode }) => selectionAction ?? null,
}));
jest.mock('@/components/explorer/NameMatchBand',()=>({NameMatchBand:()=>null}));
jest.mock('@/features/explorer/export/ExportExcelModal',()=>({ExportExcelModal:()=>null}));

const cards=(...ids:string[])=>ids.map(id=>({id,name:id,type:'HOT',status:'published',location:{city:'Saint-Pierre',lat:-21.2,lon:55.4},labels:[],tagChips:[]} as ObjectCard));
const page=(...ids:string[])=>({cards:cards(...ids),cursors:{},labelRankCounts:{labelled:0,equivalent:0},totalCount:ids.length});
const select=()=>screen.getByRole('button',{name:/^Sélectionner (les )?(\d+ )?fiches? localisées?$/});
const state=useExplorerStore.getState;
const initial={filters:state(),ui:useUiStore.getState(),view:useExplorerViewStore.getState(),session:useSessionStore.getState()};
function Mounted(){
  useExplorerUrlSync();
  useExplorerContextSync();
  return <ExplorerPage/>;
}
function pending(){
  let finish!:(v:ObjectCard[])=>void;
  const promise=new Promise<ObjectCard[]>(resolve=>{finish=resolve;});
  return {promise,finish};
}

const lasso = () => screen.getByRole('button', { name: 'Selection par lasso' });
const route = (href: string) => {
  history.replaceState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
};
const tick = async (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllTimers();
  jest.useRealTimers();
  history.replaceState(null, '', '/');
  useExplorerStore.setState(initial.filters, true);
  useSessionStore.setState(initial.session, true);
  useUiStore.setState(initial.ui, true);
  useExplorerViewStore.setState(initial.view, true);
});

it.each(['carte','split','liste','table'] as const)('does not select A between popstate and the delayed router mirror in %s', async mode => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.spyOn(Storage.prototype,'setItem').mockImplementation(() => {});
  const info = jest.spyOn(toast,'info');
  useExplorerViewStore.setState({viewMode: mode});
  useExplorerStore.setState({selectedObjectIds:['far']});
  useSessionStore.setState({status:'ready',canEditObjects:true,role:'super_admin',orgId:'org-1'});
  mockSearch = buildSearchParams(state());
  const a = '/explorer?' + mockSearch;
  history.replaceState(null,'',a);
  const marker = pending();
  jest.mocked(listObjectMarkers).mockReset().mockResolvedValueOnce(cards('a1','a2'))
    .mockImplementationOnce(() => marker.promise);
  jest.mocked(fetchExplorerCardsPage).mockReset().mockResolvedValueOnce(page('a1','a2'))
    .mockResolvedValueOnce(page('b1','b2','b3'));
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const tree = () => <QueryClientProvider client={client}><Mounted/></QueryClientProvider>;
  const view = render(tree());
  try {
    await waitFor(() => expect(select()).toHaveAttribute('aria-disabled','false'));
    const map = mode === 'carte' || mode === 'split';
    if (map) {
      expect(screen.getByTestId('map-surface')).toBeInTheDocument();
      fireEvent.click(lasso());
      expect(view.container.querySelector('.map-panel__lasso-overlay')).toBeInTheDocument();
    }
    const blocked = () => {
      fireEvent.click(select());
      expect(state().selectedObjectIds).toEqual(['far']);
      expect(select()).toHaveAttribute('aria-disabled','true');
      expect(info).not.toHaveBeenCalled();
      expect(createListFromSelection).not.toHaveBeenCalled();
      if (map) {
        expect(lasso()).toBeDisabled();
        expect(view.container.querySelector('.map-panel__lasso-overlay')).toBeNull();
      }
    };
    const b = a + '&search=cilaos';
    const overlay = view.container.querySelector<HTMLDivElement>('.map-panel__lasso-overlay');
    const trace = (type: string, clientX: number, clientY: number) =>
      overlay?.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY }));
    if (overlay) {
      overlay.setPointerCapture = jest.fn();
      overlay.hasPointerCapture = () => false;
      act(() => {
        trace('pointerdown', 0, 0);
        trace('pointermove', 100, 0);
        trace('pointermove', 100, 100);
      });
    }
    // Both traversals can arrive before Next mirrors either entry.
    const previous = select();
    act(() => {
      route(b);
      trace('pointerup', 0, 100);
      previous.click();
      route(a);
    });
    expect(state().selectedObjectIds).toEqual(['far']);
    expect(select()).toHaveAttribute('aria-disabled','false');
    expect(view.container.querySelector('.map-panel__lasso-overlay')).toBeNull();
    // Interrupt a term before either debounce expires. 01-E restores only the term.
    act(() => state().setSearch('interrompu'));
    await tick(125);
    act(() => { route(b); route(a); });
    expect(state().common.search).toBe('');
    await tick(300);
    expect(location.search).not.toContain('interrompu');
    expect(listObjectMarkers).toHaveBeenCalledTimes(1);
    expect(select()).toHaveAttribute('aria-disabled','false');
    if (map) fireEvent.click(lasso());
    act(() => route(b));
    expect(state().common.search).toBe('');
    blocked();
    mockSearch = new URLSearchParams(location.search);
    view.rerender(tree());
    expect(state().common.search).toBe('cilaos');
    await tick(249);
    blocked();
    expect(listObjectMarkers).toHaveBeenCalledTimes(1);
    await tick(51);
    expect(listObjectMarkers).toHaveBeenCalledTimes(2);
    blocked();
    await act(async () => { marker.finish(cards('b1','b2')); await marker.promise; });
    await waitFor(() => expect(select()).toHaveAttribute('aria-disabled','false'));
    fireEvent.click(select());
    expect(state().selectedObjectIds).toEqual(['b1','b2']);
    expect(info).toHaveBeenCalledTimes(1);
    expect(createListFromSelection).not.toHaveBeenCalled();
    expect(mockDatabase).not.toHaveBeenCalled();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  } finally { view.unmount(); client.clear(); }
});
