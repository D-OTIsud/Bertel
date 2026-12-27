// Point 11 : l'aperçu « E-mail » est le courriel réellement envoyé, et les actions d'envoi et de
// partage restent atteignables (en-tête au bureau, barre fixe sur téléphone).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ListComposeView from './ListComposeView';
import { useSessionStore } from '@/store/session-store';
import { useServiceAvailability } from '@/hooks/useServiceAvailability';
import { useObjectSearch } from '@/features/object-editor/useObjectSearch';
import { ensureListShareLink, getList, LIST_EMAIL_PLACES_LABEL, ListEmailReviewChangedError, sendListByEmail, setListItems, shareList, updateList, type ObjectListDetail, type ObjectListItem } from '@/services/lists';

jest.mock('@/services/service-availability', () => ({
  getServiceAvailability: jest.fn(() => Promise.resolve({ translation: false, imageAnalysis: false, email: true })),
}));
jest.mock('@/services/lists', () => ({
  ...jest.requireActual('@/services/lists'),
  getList: jest.fn(),
  getListEmailContext: jest.fn(async () => ({ generations: {} })),
  shareList: jest.fn(),
  ensureListShareLink: jest.fn(),
  setListItems: jest.fn(),
  sendListByEmail: jest.fn(),
  updateList: jest.fn(),
}));
jest.mock('@/features/object-editor/useObjectSearch', () => ({ useObjectSearch: jest.fn() }));
jest.mock('@/hooks/useServiceAvailability', () => ({ useServiceAvailability: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/features/lists/OtiTemplate', () => ({
  __esModule: true,
  default: ({ mapSnapshot }: { mapSnapshot?: { url: string } | null }) => (
    <div data-testid="oti-template" data-map={mapSnapshot?.url ?? ''} />
  ),
  itemsToOtiPois: (items: { objectId: string }[]) => items.map((item, i) => ({ id: item.objectId, lat: -21.3 - i / 100, lon: 55.5 })),
}));
// La carte réelle (MapLibre) cadre ses points au montage puis fige un cliché : le témoin fait de même.
const mockMapMounts: string[] = [];
jest.mock('@/features/lists/OtiMapRecapLazy', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return {
    __esModule: true,
    default: ({ pois, onSnapshot }: { pois: { id: string }[]; onSnapshot?: (shot: unknown) => void }) => {
      React.useEffect(() => {
        mockMapMounts.push(pois.map((poi) => poi.id).join(','));
        onSnapshot?.({ url: 'data:image/jpeg;base64,CARTE', ratio: 21 / 9, pins: [] });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- cadrage au montage seulement, comme la carte.
      }, []);
      return null;
    },
  };
});

function place(n: number): ObjectListItem {
  return {
    objectId: `P${n}`, position: n - 1, noteFr: n === 1 ? 'Ma table préférée' : null, noteEn: null,
    card: { id: `P${n}`, name: `Lieu ${n}`, type: 'HOT', image: null, city: 'Le Tampon', description: null, raw: {} },
    phone: null, web: null,
  };
}

function detail(overrides: Partial<ObjectListDetail> = {}): ObjectListDetail {
  return {
    id: 'list-1', kind: 'static', name: 'Week-end en famille', nameEn: null, recipientLabel: null,
    introFr: 'Bonjour !', introEn: null, template: 'carnet', accent: 'teal', lang: 'fr',
    coverUrl: null, effectiveCoverUrl: null, showMap: false, status: 'draft', filters: null, filtersUrl: null,
    shareToken: null, shareEnabled: false, shareExpiresAt: null, updatedAt: null, resolvedFrom: 'items',
    items: [1, 2, 3, 4, 5].map(place),
    createdBy: 'user-1', creatorName: null, orgObjectId: 'ORG1', lastActivityAt: null, isArchived: false,
    isFeatured: false, featureRequestedAt: null, canEdit: true, canManageFeature: false,
    canProposeFeature: false, canRestore: false, canManageSharing: true,
    ...overrides,
  };
}

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><ListComposeView listId="list-1" /></QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockMapMounts.length = 0;
  useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, status: 'ready', userId: 'user-1',
    orgId: 'ORG1', role: 'tourism_agent', userName: 'Conseillère', email: 'conseil@example.invalid', avatarUrl: null,
    demoMode: false, canEditObjects: true });
  jest.mocked(useServiceAvailability).mockReturnValue({ translation: false, imageAnalysis: false, email: true });
  jest.mocked(getList).mockResolvedValue(detail());
  jest.mocked(useObjectSearch).mockImplementation(() => ({ results: [], loading: false }) as unknown as ReturnType<typeof useObjectSearch>);
});

// Un lieu ajouté reçoit ses coordonnées publiques au retour de l'enregistrement.
describe('lieu ajouté parmi les quatre premiers : confirmer une fois l’aperçu stabilisé', () => {
  let prompt: jest.SpyInstance;
  beforeEach(() => {
    prompt = jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.invalid');
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
  });
  afterEach(() => { prompt.mockRestore(); });

  const found = { id: 'P4', name: 'Lieu 4', type: 'HOT', status: 'published', city: 'Le Tampon', code: '',
    card: { id: 'P4', name: 'Lieu 4', type: 'HOT', location: { city: 'Le Tampon' } } };

  async function addFourth(saved: ObjectListItem) {
    const three = [1, 2, 3].map(place);
    jest.mocked(getList).mockResolvedValue(detail({ items: three }));
    let finish!: (value: ObjectListDetail) => void;
    jest.mocked(setListItems).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    jest.mocked(useObjectSearch).mockImplementation((query: string) => ({
      results: query ? [found] : [], loading: false,
    }) as unknown as ReturnType<typeof useObjectSearch>);
    renderView();
    fireEvent.change(await screen.findByLabelText('Ajouter un lieu par nom ou commune'), { target: { value: 'Lieu' } });
    fireEvent.click(screen.getByRole('button', { name: /Lieu 4/ }));
    await waitFor(() => expect(setListItems).toHaveBeenCalled());
    return () => act(async () => finish(detail({ items: [...three, saved] })));
  }

  it('coordonnées arrivées après le clic : rien n’est demandé ni envoyé avant relecture', async () => {
    const finish = await addFourth({ ...place(4), phone: '0262 11 22 33' });
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    expect(prompt).not.toHaveBeenCalled();
    await finish();
    expect(await screen.findByRole('status')).toHaveTextContent('L’aperçu a été actualisé');
    expect(screen.getByTitle('Aperçu de l’e-mail').getAttribute('srcdoc')).toContain('0262 11 22 33');
    expect(prompt).not.toHaveBeenCalled();
    expect(sendListByEmail).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('rien de visible ne change : l’adresse est demandée dès la fin de l’enregistrement', async () => {
    const finish = await addFourth(place(4));
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    expect(prompt).not.toHaveBeenCalled();
    await finish();
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    expect(prompt).toHaveBeenCalledTimes(1);
  });
});

// La couleur d'accent et la couverture n'ont pas de valeur optimiste : l'aperçu les montre à la réponse.
it('accent en cours d’enregistrement au clic : on attend, puis on laisse relire', async () => {
  const prompt = jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.invalid');
  jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
  let finish!: (value: ObjectListDetail) => void;
  jest.mocked(updateList).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  try {
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Accent Or' }));
    await waitFor(() => expect(updateList).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    expect(prompt).not.toHaveBeenCalled();
    await act(async () => finish(detail({ accent: 'gold' })));
    expect(await screen.findByRole('status')).toHaveTextContent('L’aperçu a été actualisé');
    expect(sendListByEmail).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    expect(prompt).toHaveBeenCalledTimes(1);
  } finally { prompt.mockRestore(); }
});

it('liste dynamique : l’aperçu annonce les résultats actuels, actualisés à l’envoi', async () => {
  jest.mocked(getList).mockResolvedValue(detail({ kind: 'dynamic' }));
  renderView();
  await screen.findByTitle('Aperçu de l’e-mail');
  expect(document.getElementById('list-send-hint'))
    .toHaveTextContent('Liste dynamique : l’aperçu montre les résultats actuels ; la sélection est actualisée à l’envoi.');
});

it('liste dynamique : premiers lieux changés, relecture demandée et rien d’envoyé', async () => {
  const prompt = jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.invalid');
  jest.mocked(getList).mockResolvedValue(detail({ kind: 'dynamic' }));
  jest.mocked(sendListByEmail).mockRejectedValueOnce(new ListEmailReviewChangedError([
    { objectId: null, label: LIST_EMAIL_PLACES_LABEL, reviewed: 'Lieu 1\nLieu 2', saved: 'Lieu 2\nLieu 6' },
  ]));
  try {
    renderView();
    await screen.findByTitle('Aperçu de l’e-mail');
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    const panel = await screen.findByRole('region', { name: 'Envoi suspendu' });
    expect(panel).toHaveTextContent('Les premiers lieux de cette liste dynamique ont changé. Aucun e-mail n’a été envoyé.');
    expect(panel).toHaveTextContent('Résultats actuels');
    expect(sendListByEmail).toHaveBeenCalledWith('list-1', 'voyageur@example.invalid', expect.objectContaining({
      reviewed: expect.objectContaining({ items: null, places: [1, 2, 3, 4].map((n) => ({ objectId: `P${n}`, name: `Lieu ${n}` })) }),
    }));
    fireEvent.click(within(panel).getByRole('button', { name: /Relire/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('Résultats actuels affichés.');
    expect(sendListByEmail).toHaveBeenCalledTimes(1);
  } finally { prompt.mockRestore(); }
});

it('montre dans l’aperçu E-mail le courriel envoyé : les 4 premiers lieux et le lien', async () => {
  renderView();
  const frame = await screen.findByTitle('Aperçu de l’e-mail');
  const html = frame.getAttribute('srcdoc') ?? '';
  expect(html).toContain('Week-end en famille');
  expect(html).toContain('Ma table préférée');
  expect(html).toContain('04 · Lieu 4');
  expect(html).not.toContain('Lieu 5');
  expect(html).toContain('1 autre lieu dans la sélection complète');
  expect(screen.getByText(/L’e-mail contient les 4 premiers lieux et un lien public vers les 5/)).toBeInTheDocument();
  expect(document.querySelector('#list-preview [data-testid="oti-template"]')).toBeNull();
});

it('en mode E-mail, garde la carte figée pour l’impression', async () => {
  jest.mocked(getList).mockResolvedValue(detail({ showMap: true }));
  renderView();
  await screen.findByTitle('Aperçu de l’e-mail');
  await waitFor(() => expect(document.querySelector('.oti-print-portal [data-testid="oti-template"]'))
    .toHaveAttribute('data-map', 'data:image/jpeg;base64,CARTE'));
});

it('recadre la carte d’impression quand les lieux changent', async () => {
  jest.mocked(getList).mockResolvedValue(detail({ showMap: true }));
  jest.mocked(setListItems).mockImplementation(() => new Promise(() => {}));
  renderView();
  await waitFor(() => expect(mockMapMounts).toEqual(['P1,P2,P3,P4,P5']));
  fireEvent.click(screen.getByRole('button', { name: 'Retirer Lieu 5' }));
  await waitFor(() => expect(mockMapMounts.at(-1)).toBe('P1,P2,P3,P4'));
});

it('fermer « Partager par lien » rend le focus à « Partager »', async () => {
  jest.mocked(getList).mockResolvedValue(detail({ shareEnabled: true, shareToken: 'jeton' }));
  renderView();
  const opener = await screen.findByRole('button', { name: 'Partager' });
  opener.focus();
  fireEvent.click(opener);
  const lien = await screen.findByRole('button', { name: 'Gérer le lien partagé' });
  lien.focus();
  fireEvent.click(lien);
  const dialog = await screen.findByRole('dialog', { name: 'Partager par lien' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Fermer' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(opener).toHaveFocus();
});

it('« Partager » propose lien, impression et adresses sans créer de lien à l’ouverture', async () => {
  renderView();
  fireEvent.click(await screen.findByRole('button', { name: 'Partager' }));
  const sheet = await screen.findByRole('dialog', { name: 'Partager' });
  expect(within(sheet).getByRole('button', { name: 'Partager par lien' })).toBeEnabled();
  expect(within(sheet).getByRole('button', { name: 'Imprimer' })).toBeEnabled();
  expect(within(sheet).getByRole('button', { name: 'Copier les adresses e-mail' })).toBeInTheDocument();
  expect(shareList).not.toHaveBeenCalled();
  expect(ensureListShareLink).not.toHaveBeenCalled();
});

it('sur téléphone, garde « Partager » et « Envoyer » dans une barre en bas de l’écran', async () => {
  const original = window.matchMedia;
  const media = original('(width < 64rem)');
  window.matchMedia = (query) => (query === '(width < 64rem)' ? { ...media, matches: true } : original(query));
  try {
    renderView();
    const bar = await screen.findByRole('group', { name: 'Envoyer ou partager' });
    expect(bar).toHaveClass('sticky', 'bottom-0');
    expect(within(bar).getByRole('button', { name: 'Partager' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Envoyer' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Envoyer la liste' })).toBeNull();
  } finally { window.matchMedia = original; }
});
