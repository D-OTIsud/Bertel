/**
 * Les PARCOURS de la fiche — l'état est PRODUIT, jamais posé à la main.
 *
 * La revue a montré la limite des suites par composant : une assertion qui reçoit
 * `approved`, `discardedRubrics` ou un `formCache` en prop ne prouve rien du câblage. Quatre
 * sabotages du câblage passaient au vert. Ces tests-là partent donc des SERVICES
 * (`listMySubmissions`, `localStorage`) et vont jusqu'à ce que le partenaire voit.
 *
 * Ils traversent `PortalFichePage` → `PortalFicheEditor` → `PortalFicheHub` → l'écran de
 * rubrique, avec les vraies requêtes React Query et le vrai état d'édition.
 */
import { useState } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PortalFichePage } from './PortalFichePage';
import { portalDraftKey, portalFormKey, writePortalDraft, writePortalForms, writePortalSent } from './usePortalDraft';
import { actorPortalPermissions, KIND_OPTIONS, portalModules } from './__fixtures__/portal-fixtures';
import { PORTAL_RUBRICS } from './portal-rubrics';
import { MODULE_KEY_MAP } from '../object-editor/editor-state';
import type { ObjectWorkspacePermissions } from '../../services/object-workspace';
import * as portal from '../../services/portal';
import * as explorerQueries from '../../hooks/useExplorerQueries';
import { getPortalPhotoWorkspace } from '../../services/portal-photos';
import { useSessionStore } from '../../store/session-store';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';

jest.mock('../../services/portal');
jest.mock('../../services/write-compatibility', () => ({
  readWriteCompatibility: jest.fn().mockResolvedValue({ compatible: true, clientVersion: 2, minimumClientVersion: 2, serverWriteContractVersion: 2 }),
}));
jest.mock('../../lib/supabase', () => ({
  ...jest.requireActual('../../lib/supabase'),
  getApiClient: jest.fn(),
}));
jest.mock('../../hooks/useExplorerQueries');
jest.mock('../../services/portal-photos', () => ({ ...jest.requireActual('../../services/portal-photos'), getPortalPhotoWorkspace: jest.fn() }));

/**
 * Un routeur qui change VRAIMENT la query et provoque un rendu, comme l'App Router. Sans
 * lui, la seconde rubrique n'est jamais « ouverte depuis une rubrique » : le cas de
 * l'historique ne se produit pas et le test le manque.
 */
let applyQuery: (query: string) => void = () => {};
const queryOf = (href: string) => href.split('?')[1] ?? '';
/** La pile d'historique, pour de vrai : `back()` retombe sur l'entrée précédente, pas sur
 *  le hub par convention — sans quoi une entrée de trop resterait invisible. */
let historyStack: string[] = [''];
const routerPush = jest.fn((href: string) => {
  historyStack.push(queryOf(href));
  applyQuery(queryOf(href));
});
const routerReplace = jest.fn((href: string) => {
  historyStack[historyStack.length - 1] = queryOf(href);
  applyQuery(queryOf(href));
});
const routerBack = jest.fn(() => {
  historyStack.pop();
  applyQuery(historyStack[historyStack.length - 1] ?? '');
});
let searchParams = new URLSearchParams('');
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, replace: routerReplace, back: routerBack }),
  useSearchParams: () => searchParams,
}));

const mockedPortal = portal as jest.Mocked<typeof portal>;
const mockedQueries = explorerQueries as jest.Mocked<typeof explorerQueries>;

const OBJ = 'HOTRUN0001';
const USER = 'u1';
const FLOOR = ['legal', 'publication', 'media', 'provider', 'relationships', 'places'];

/** Une fiche d'hébergement avec le catalogue des genres de contact (sans lui, écrire est refusé). */
function fixture(over: Record<string, unknown> = {}): ObjectWorkspaceModules {
  return portalModules({
    contacts: { objectItems: [], webItems: [], kindOptions: KIND_OPTIONS, roleOptions: [] },
    ...over,
  });
}

const submission = (over: Partial<portal.MySubmission> = {}): portal.MySubmission => ({
  id: 's1',
  objectId: OBJ,
  objectName: 'Villa Vanille',
  note: null,
  status: 'approved',
  submittedAt: '2026-09-01T08:00:00.000Z',
  resolvedAt: '2026-09-02T08:00:00.000Z',
  changes: [],
  ...over,
});

const fiche = (over: Partial<portal.PortalFiche> = {}): portal.PortalFiche => ({
  id: OBJ,
  name: 'Villa Vanille',
  objectType: 'HOT',
  status: 'published',
  updatedAt: null,
  openSubmission: null,
  lastResolved: { status: 'approved', resolvedAt: '2026-09-02T08:00:00.000Z' },
  officeEmail: null,
  officePhone: null,
  ...over,
});

function primeServices(
  modules: ObjectWorkspaceModules = fixture(),
  // `{}` n'est PAS l'objet d'un partenaire : `accessReason` y rend `null` partout, et la
  // suite ne voit alors jamais le refus de droits que le serveur oppose à TOUT compte
  // portail. Les parcours qui veulent l'état réel passent `actorPortalPermissions()`.
  permissions: ObjectWorkspacePermissions = {} as never,
) {
  mockedQueries.loadObjectWorkspace.mockResolvedValue({
    id: OBJ,
    name: 'Villa Vanille',
    type: 'HOT',
    detail: {} as never,
    modules,
    permissions,
  });
  mockedPortal.getPortalSectionVisibility.mockResolvedValue({ floorModules: FLOOR, maskedModules: [] });
  mockedPortal.listMySubmissions.mockResolvedValue([]);
  mockedPortal.listMyPortalFiches.mockResolvedValue([fiche()]);
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <PortalFichePage objectId={OBJ} />
    </QueryClientProvider>,
  );
  return view;
}

/** La même page, mais la query vit dans un état React : la navigation re-rend pour de vrai. */
function Harness({ initial }: { initial: string }) {
  const [query, setQuery] = useState(initial);
  applyQuery = setQuery;
  searchParams = new URLSearchParams(query);
  return <PortalFichePage objectId={OBJ} />;
}

function renderRouted(initial = '', reactStrictMode = false) {
  historyStack = initial ? [initial] : [''];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness initial={initial} />
    </QueryClientProvider>,
    { reactStrictMode },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  searchParams = new URLSearchParams('');
  historyStack = [''];
  useSessionStore.setState({ userId: USER, role: 'actor', demoMode: false } as never);
});

test('Accessibilité et Équipements se valident séparément sans écraser les autres données, puis partent ensemble', async () => {
  const modules = fixture();
  Object.assign(modules.characteristics, {
    selectedLanguages: [], selectedEnvironmentCodes: ['mountain'], selectedPaymentCodes: [],
    selectedAmenityCodes: ['acc_unknown'],
    amenityGroups: [
      { familyCode: 'general', familyLabel: 'Général', options: [{ id: 'wifi', code: 'wifi', label: 'Wi-Fi', disabilityTypes: [] }] },
      { familyCode: 'accessibility', familyLabel: 'Accessibilité', options: [{ id: 'parking', code: 'acc_pmr_parking', label: 'Places PMR', disabilityTypes: ['motor'] }] },
    ],
    paymentOptions: [{ id: 'card', code: 'carte_bleue', label: 'Carte bancaire' }],
  });
  primeServices(modules);
  mockedPortal.submitActorFiche.mockResolvedValue({ submissionId: 'accessibility-send', taskId: 'task', changeCount: 1, assigneeCount: 1 });
  const view = renderRouted();
  async function open(label: string) {
    const lists = await screen.findAllByRole('list', { name: 'Les rubriques de votre fiche' });
    await userEvent.click(within(lists[0]).getByText(label));
  }
  function task(label: string) {
    return within(screen.getAllByRole('list', { name: 'Les rubriques de votre fiche' })[0]).getByText(label).closest('li')!;
  }
  await open('Accessibilité');
  await userEvent.click(await screen.findByLabelText('Places PMR'));
  await userEvent.click(screen.getByRole('button', { name: 'Valider' }));
  await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
  expect(task('Accessibilité')).toHaveTextContent('Modifié — à envoyer');
  expect(task('Équipements et moyens de paiement')).not.toHaveTextContent('Modifié — à envoyer');

  await open('Équipements et moyens de paiement');
  expect(screen.queryByLabelText('Places PMR')).not.toBeInTheDocument();
  await userEvent.click(screen.getByLabelText('Wi-Fi'));
  await userEvent.click(screen.getByLabelText('Carte bancaire'));
  await userEvent.click(screen.getByRole('button', { name: 'Valider' }));
  await open('Accessibilité');
  expect(screen.getByLabelText('Places PMR')).toBeChecked();
  await userEvent.click(screen.getByLabelText('Places PMR'));
  await userEvent.click(screen.getByRole('button', { name: 'Valider' }));
  await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
  expect(task('Accessibilité')).not.toHaveTextContent('Modifié — à envoyer');
  expect(task('Équipements et moyens de paiement')).toHaveTextContent('Modifié — à envoyer');
  await userEvent.click(screen.getByRole('button', { name: 'Envoyer à l’office' }));
  await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
  await waitFor(() => expect(mockedPortal.submitActorFiche).toHaveBeenCalledTimes(1));
  expect(mockedPortal.submitActorFiche.mock.calls[0][1]).toEqual([expect.objectContaining({
    payload: { amenities: [{ amenity_code: 'acc_unknown' }, { amenity_code: 'wifi' }], languages: [],
      payment_methods: [{ payment_method_code: 'carte_bleue' }], environment_tags: [{ environment_tag_code: 'mountain' }] },
    metadata: expect.objectContaining({ section: 'characteristics', field: 'Équipements et moyens de paiement' }),
  })]);
  view.unmount();
  mockedPortal.listMySubmissions.mockResolvedValue([submission({
    id: 'accessibility-send',
    changes: [{ id: 'c1', section: 'characteristics', field: 'Équipements et moyens de paiement', status: 'approved', reviewNote: null, reviewerLabel: null }],
  })]);
  renderRouted('rubrique=accessibility');
  expect(await screen.findByLabelText('Places PMR')).not.toBeChecked();
  expect(task('Accessibilité')).not.toHaveTextContent('Accepté');
  expect(task('Équipements et moyens de paiement')).toHaveTextContent('Accepté');
  expect(screen.queryByText(/l’office a accepté votre envoi/)).not.toBeInTheDocument();
  await open('Équipements et moyens de paiement');
  expect(await screen.findByLabelText('Wi-Fi')).toBeChecked();
  expect(screen.getByLabelText('Carte bancaire')).toBeChecked();
  expect(screen.queryByText(/acc_unknown/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Envoyer à l’office' })).not.toBeInTheDocument();
});

test.each([false, true])('Photos ouvre le bon accès au workspace writesEnabled=%s sans modifier les autres rubriques', async writesEnabled => {
  primeServices();
  mockedPortal.getPortalSectionVisibility.mockResolvedValue({ floorModules: FLOOR.filter(module => module !== 'media'), maskedModules: [] });
  jest.mocked(getPortalPhotoWorkspace).mockResolvedValue({
    published: [{ id: '00000000-0000-4000-a000-00000000f301', url: 'https://example.test/real-photo.jpg', title: 'Façade', description: '', credit: '',
      position: 1, isMain: true, portalDocumentId: null, textSnapshot: { revision: 'text-1', title: 'Façade', description: null, title_i18n: {}, description_i18n: {} } }],
    proposals: [], capacity: { limit: 20, used: 1, published: 1, reserved: 0, remaining: 19 },
    orderSnapshot: [{ id: '00000000-0000-4000-a000-00000000f301', position: 1, isMain: true, revision: 'order-1' }],
    orderNeedsNormalization: false, writesEnabled, analysisEnabled: false,
  });
  renderRouted();
  const open = await screen.findByRole('button', { name: writesEnabled ? 'Gérer vos photos' : 'Voir vos photos' });
  if (writesEnabled) {
    expect(screen.getByText(/Vous pouvez retirer et réordonner/)).toBeInTheDocument();
  } else {
    expect(screen.queryByText(/Vous pouvez retirer et réordonner/)).not.toBeInTheDocument();
    expect(screen.getByText('Contactez votre office de tourisme.')).toBeInTheDocument();
  }
  await userEvent.click(open);
  expect(await screen.findByRole('button', { name: 'Détails de Façade' })).toBeInTheDocument();
  if (writesEnabled) expect(screen.getByRole('button', { name: 'Ajouter' })).toBeEnabled();
  else {
    expect(screen.getByText('La galerie est actuellement en consultation.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ajouter' })).toBeDisabled();
  }
  expect(screen.queryByRole('button', { name: 'Envoyer à l’office' })).not.toBeInTheDocument();
  expect(jest.mocked(getPortalPhotoWorkspace)).toHaveBeenCalledWith(OBJ);
  expect(mockedQueries.loadObjectWorkspace.mock.calls.length).toBeLessThan(4);
  expect(mockedPortal.submitActorFiche).not.toHaveBeenCalled();
});

describe('parcours — les DROITS d’un compte portail (D7)', () => {
  it('les trois sondes serveur refusent tout, et le partenaire garde quand même un chemin d’entrée', async () => {
    // ═══════════════════════════════════════════════════════════════════════════════
    // LE test que les sept suites du portail ne pouvaient pas faire : elles passaient
    // `permissions: {} as never`, un objet VIDE pour lequel `accessReason` rend `null`
    // partout — donc l'exact contraire de ce que vit un partenaire.
    // ═══════════════════════════════════════════════════════════════════════════════
    const permissions = await actorPortalPermissions();

    // PRÉMISSE, pas la preuve : on vérifie qu'on est bien dans le cas fautif. CHAQUE
    // module du portail porte un refus d'écriture canonique DIRECTE — c'est D7 qui
    // fonctionne, pas une rubrique indisponible. Sans cette boucle, un objet devenu
    // permissif un jour rendrait le parcours ci-dessous vert pour la mauvaise raison.
    const access = permissions as unknown as Record<string, { disabledReason: string | null }>;
    for (const rubric of PORTAL_RUBRICS) {
      expect(access[MODULE_KEY_MAP[rubric.module]]?.disabledReason).toEqual(expect.any(String));
    }

    primeServices(fixture(), permissions);
    renderRouted('');

    const list = await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
    // Aucune rubrique fermée, et le compteur ne dit pas « 0 sur 0 ».
    expect(within(list).queryAllByText('Indisponible pour le moment')).toHaveLength(0);
    expect(screen.queryByText(/sur 0 renseignée/)).not.toBeInTheDocument();

    // Et le chemin va jusqu'au bout : ouvrir, saisir, valider, envoyer. Avec la jambe
    // `readDisabledReason`, la ligne est un `<span>` inerte : rien de tout ceci n'existe.
    await userEvent.click(within(list).getByText('Vos coordonnées'));
    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692 45 12 30');
    await userEvent.click(screen.getByRole('button', { name: 'Valider' }));

    expect(await screen.findByRole('button', { name: 'Envoyer à l’office' })).toBeInTheDocument();
  });
});

describe('parcours — la saisie en cours survit à un RECHARGEMENT', () => {
  it('ce qui a été tapé sans « Valider » est retrouvé après un démontage complet', async () => {
    // Le scénario le plus probable sur un téléphone : un appel entrant, ou l'onglet tué
    // par le système, au milieu d'un formulaire. Le brouillon n'est écrit que depuis
    // `dirtySections`, qui ne bouge qu'au clic sur « Valider » : entre les deux, tout ce
    // qui a été tapé disparaissait sans un mot.
    jest.useFakeTimers({ advanceTimers: true });
    primeServices();
    searchParams = new URLSearchParams('rubrique=contacts');
    const first = renderPage();

    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692 45 12 30');
    await waitFor(() => expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).not.toBeNull());
    // Rien n'a été validé : le brouillon des modules, lui, reste vide.
    expect(window.localStorage.getItem(portalDraftKey(USER, OBJ))).toBeNull();

    first.unmount();
    jest.useRealTimers();
    primeServices();
    renderPage();

    expect(await screen.findByLabelText('Téléphone')).toHaveValue('0692 45 12 30');
  });

  it('« Quitter sans garder » l’oublie pour de bon, jusque dans le stockage', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    primeServices();
    searchParams = new URLSearchParams('rubrique=contacts');
    const first = renderPage();

    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692');
    await userEvent.click(screen.getByRole('button', { name: 'Retour sans changer' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Quitter sans garder' }));
    await waitFor(() => {
      const raw = window.localStorage.getItem(portalFormKey(USER, OBJ));
      expect(raw === null || !raw.includes('0692')).toBe(true);
    });

    first.unmount();
    jest.useRealTimers();
    primeServices();
    renderPage();

    expect(await screen.findByLabelText('Téléphone')).toHaveValue('');
  });

  it('INTERROMPU dans la fenêtre de temporisation : la saisie est quand même écrite', async () => {
    // LE test qui prouve la fermeture. Tous les autres attendent l'écriture AVANT de
    // démonter — ils prouvent donc l'inverse. Ici : aucune pause, aucun timer avancé, et
    // le débounce se réarme à chaque frappe. C'est l'exact scénario « appel entrant ».
    primeServices();
    searchParams = new URLSearchParams('rubrique=contacts');
    const first = renderPage();

    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692 45 12 30');
    // La temporisation de 800 ms N’EST PAS écoulée : rien n’a encore été écrit.
    expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).toBeNull();

    first.unmount();

    expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).not.toBeNull();
    primeServices();
    renderPage();
    expect(await screen.findByLabelText('Téléphone')).toHaveValue('0692 45 12 30');
  });

  it('la page qui se CACHE (appel entrant, onglet en arrière-plan) écrit sur-le-champ', async () => {
    // `pagehide` et `visibilitychange -> hidden` sont les seuls signaux fiables sur mobile ;
    // `beforeunload` n'y est ni garanti ni souhaitable (il empêche la mise en bfcache).
    primeServices();
    searchParams = new URLSearchParams('rubrique=contacts');
    renderPage();
    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692');
    expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).toBeNull();

    window.dispatchEvent(new Event('pagehide'));

    expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).toContain('0692');
  });

  it('mémoire pleine : on le DIT au lieu de laisser la saisie redevenir volatile', async () => {
    primeServices();
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    searchParams = new URLSearchParams('rubrique=contacts');
    renderPage();

    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692');
    window.dispatchEvent(new Event('pagehide'));

    expect(
      await screen.findByText(/Nous ne pouvons plus garder vos modifications sur cet appareil/),
    ).toBeInTheDocument();
    setItem.mockRestore();
  });
  it('« Annuler mes modifications » efface AUSSI la saisie non validée', async () => {
    // La saisie en cours et le brouillon sont deux clés : abandonner tout doit emporter
    // les deux, sinon la rubrique se rouvre avec un texte que le partenaire croit effacé.
    jest.useFakeTimers({ advanceTimers: true });
    primeServices();
    searchParams = new URLSearchParams('rubrique=contacts');
    renderPage();

    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692 45 12 30');
    await userEvent.click(screen.getByRole('button', { name: 'Valider' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Annuler mes modifications' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Effacer' }));

    await waitFor(() => expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).toBeNull());
    expect(window.localStorage.getItem(portalDraftKey(USER, OBJ))).toBeNull();
    jest.useRealTimers();
  });
  it('l’office a retouché la rubrique entre-temps : la saisie n’est PAS rejouée', async () => {
    // Rejouer un formulaire pris sur l'ancienne valeur ferait renvoyer une donnée périmée
    // sans que le partenaire le sache.
    jest.useFakeTimers({ advanceTimers: true });
    primeServices();
    searchParams = new URLSearchParams('rubrique=contacts');
    const first = renderPage();
    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692');
    await waitFor(() => expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).not.toBeNull());
    first.unmount();
    jest.useRealTimers();

    primeServices(
      fixture({
        contacts: {
          objectItems: [
            { id: 'c9', kindId: 'k-phone', kindCode: 'phone', kindLabel: 'Téléphone', value: '0262 11 11 11', isPublic: true, isPrimary: true },
          ],
          webItems: [],
          kindOptions: KIND_OPTIONS,
          roleOptions: [],
        },
      }),
    );
    renderPage();

    expect(await screen.findByLabelText('Téléphone')).toHaveValue('0262 11 11 11');
  });
});

describe('parcours — ce que l’office a fait (IMPORTANT 7)', () => {
  function primeApproved() {
    primeServices();
    mockedPortal.listMySubmissions.mockResolvedValue([
      submission({
        changes: [
          { id: 'c1', section: 'pricing', field: 'Vos tarifs', status: 'approved', reviewNote: null, reviewerLabel: null },
        ],
      }),
    ]);
  }

  it('une soumission résolue `approved` PRODUIT le badge « Accepté — mise en ligne en cours »', async () => {
    primeApproved();

    renderPage();

    const list = await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
    const pricing = within(list).getByText('Vos tarifs').closest('a');
    expect(pricing).toHaveTextContent('Accepté — mise en ligne en cours');
  });

  it('`applied` ne produit RIEN : la machine a déjà réécrit la fiche', async () => {
    primeServices();
    mockedPortal.listMySubmissions.mockResolvedValue([
      submission({
        changes: [
          { id: 'c1', section: 'pricing', field: 'Vos tarifs', status: 'applied', reviewNote: null, reviewerLabel: null },
        ],
      }),
    ]);

    renderPage();

    const list = await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
    expect(within(list).getByText('Vos tarifs').closest('a')).not.toHaveTextContent('Accepté');
  });

  it('la NOTICE de la rubrique acceptée montre ce qui avait été envoyé', async () => {
    // Sans l'instantané, la notice s'afficherait sans date ni contenu — c'est-à-dire sans
    // ce qui empêche justement la ressaisie.
    writePortalSent(USER, OBJ, {
      pricing: { submittedAt: '2026-09-01T08:00:00.000Z', lines: ['À partir de 90 € par nuit'] },
    });
    primeApproved();
    searchParams = new URLSearchParams('rubrique=pricing');

    renderPage();

    const notice = await screen.findByText(/Mise en ligne en cours : l’office a accepté votre envoi du 1 septembre/);
    expect(within(notice.closest('.notice') as HTMLElement).getByText('À partir de 90 € par nuit')).toBeInTheDocument();
    // La liste, visible à côté sur ordinateur, montre la même valeur acceptée et non l'ancienne.
    const list = screen.getByRole('list', { name: 'Les rubriques de votre fiche' });
    expect(within(list).getByText('Vos tarifs').closest('a')).toHaveTextContent('À partir de 90 € par nuit');
  });

  it('l’instantané SURVIT tant qu’un report manuel est attendu, et part quand tout est appliqué', async () => {
    writePortalSent(USER, OBJ, {
      pricing: { submittedAt: '2026-09-01T08:00:00.000Z', lines: ['À partir de 90 € par nuit'] },
    });
    primeApproved();
    const view = renderPage();
    await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
    // Un report est en attente : l'instantané reste, la notice en a besoin.
    expect(window.localStorage.getItem(`portal-sent:${USER}:${OBJ}`)).not.toBeNull();
    view.unmount();

    primeServices();
    mockedPortal.listMySubmissions.mockResolvedValue([
      submission({
        changes: [
          { id: 'c1', section: 'pricing', field: 'Vos tarifs', status: 'applied', reviewNote: null, reviewerLabel: null },
        ],
      }),
    ]);
    renderPage();

    await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
    await waitFor(() => expect(window.localStorage.getItem(`portal-sent:${USER}:${OBJ}`)).toBeNull());
  });
});

describe('parcours — un brouillon écarté nomme ce qu’il a perdu (IMPORTANT 8)', () => {
  it('les rubriques non reprises sont NOMMÉES depuis le brouillon réellement stocké', async () => {
    const taken = fixture();
    writePortalDraft(
      USER,
      OBJ,
      taken,
      { pricing: { prices: [{ indicationCode: 'principal', amount: '90' }] } },
      'ma piscine est en travaux',
    );
    // L'office a retouché LA tranche que le brouillon portait.
    primeServices(
      fixture({
        pricing: {
          prices: [{ indicationCode: 'principal', kindCode: 'adulte', amount: '120', amountMax: '', unitCode: '' }],
          priceKindOptions: [],
          priceUnitOptions: [],
          priceTypeOptions: [],
          discounts: [],
          promotions: [],
          unavailableReason: null,
        },
      }),
    );

    renderPage();

    const notice = await screen.findByRole('status', { name: 'Modifications non reprises' });
    expect(notice).toHaveTextContent('Vos tarifs');
    // …et le message, lui, n'écrase rien : il survit.
    expect(notice).toHaveTextContent('Votre message à l’office a été gardé');
  });
});

describe('parcours — l’historique tient au plus UNE entrée de rubrique', () => {
  async function openFromList(label: string) {
    const lists = await screen.findAllByRole('list', { name: 'Les rubriques de votre fiche' });
    await userEvent.click(within(lists[0]).getByText(label));
  }

  it('hub → rubrique POUSSE, rubrique → rubrique REMPLACE', async () => {
    primeServices();
    renderRouted('');

    await openFromList('Vos coordonnées');
    expect(routerPush).toHaveBeenCalledWith(`/espace/fiches/${OBJ}?rubrique=contacts`, { scroll: false });
    expect(routerReplace).not.toHaveBeenCalled();

    // La liste reste cliquable pendant la saisie (deux colonnes ≥ 1024 px). Enchaîner deux
    // rubriques ne doit PAS empiler une seconde entrée : « Retour à la fiche » ramènerait
    // sinon sur la rubrique précédente, et il faudrait appuyer deux fois.
    await openFromList('Vos tarifs');
    expect(routerReplace).toHaveBeenCalledWith(`/espace/fiches/${OBJ}?rubrique=pricing`, { scroll: false });
    expect(routerPush).toHaveBeenCalledTimes(1);
  });

  it('« Retour à la fiche » revient en UN seul geste après deux rubriques enchaînées', async () => {
    primeServices();
    renderRouted('');

    await openFromList('Vos coordonnées');
    await openFromList('Vos tarifs');
    routerBack.mockClear();
    routerPush.mockClear();

    await userEvent.click(screen.getByRole('link', { name: /Retour à la fiche/ }));

    // UN seul geste, et on est SUR LA FICHE — pas sur la rubrique précédente.
    expect(routerBack).toHaveBeenCalledTimes(1);
    expect(routerPush).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.querySelector('.portal-fiche-page')).toHaveAttribute('data-view', 'hub'),
    );
    expect(screen.queryByRole('heading', { level: 2, name: 'Vos coordonnées' })).not.toBeInTheDocument();
  });

  it('arrivé directement sur ?rubrique= (lien partagé), le retour POUSSE au lieu de sortir du site', async () => {
    primeServices();
    renderRouted('rubrique=contacts');

    await userEvent.click(await screen.findByRole('link', { name: /Retour à la fiche/ }));

    // Aucune entrée n'a été poussée par cette page : `back()` ferait SORTIR du site.
    expect(routerBack).not.toHaveBeenCalled();
    expect(routerPush).toHaveBeenCalledWith(`/espace/fiches/${OBJ}`, { scroll: false });
  });
});

describe('parcours — corriger un refus puis le renvoyer', () => {
  function primeRejected(reviewNote: string | null = 'Le numéro ne répond plus.') {
    primeServices();
    mockedPortal.listMySubmissions.mockResolvedValue([
      submission({
        status: 'rejected',
        changes: [
          { id: 'c1', section: 'contacts', field: 'Vos coordonnées', status: 'rejected', reviewNote, reviewerLabel: null },
        ],
      }),
    ]);
    searchParams = new URLSearchParams('rubrique=contacts');
  }

  async function correct() {
    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692 45 12 30');
    await userEvent.click(screen.getByRole('button', { name: 'Valider' }));
  }

  const contactsRow = () =>
    within(screen.getByRole('list', { name: 'Les rubriques de votre fiche' })).getByText('Vos coordonnées').closest('a');

  it('motif affiché, une seule ligne à relire, « En vérification » après confirmation', async () => {
    primeRejected();
    mockedPortal.submitActorFiche.mockResolvedValue({ submissionId: 's2', taskId: 't', changeCount: 1, assigneeCount: 1 });
    renderPage();

    expect(
      await screen.findByText('Le numéro ne répond plus.', { selector: '.portal-office-note__text' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Vous avez envoyé une mise à jour/)).not.toBeInTheDocument();
    await correct();
    // La navigation est simulée sans rendu : la rubrique reste montée, la liste aussi.
    expect(contactsRow()).toHaveTextContent('Corrigé, à envoyer');

    await userEvent.click(screen.getByRole('button', { name: 'Relire et envoyer' }));
    expect(screen.getAllByRole('button', { name: 'Retirer de l’envoi' })).toHaveLength(1);
    expect(screen.getByText('Ancienne valeur de la fiche').nextElementSibling).toHaveTextContent('Pas renseigné');
    expect(screen.getByText('Nouvelle valeur').nextElementSibling).toHaveTextContent('0692 45 12 30');
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));

    await waitFor(() => expect(contactsRow()).toHaveTextContent('Envoyé — en vérification'));
    expect(mockedPortal.submitActorFiche).toHaveBeenCalledTimes(1);
  });

  it('envoi en échec : la correction reste validée et enregistrée', async () => {
    primeRejected();
    mockedPortal.submitActorFiche.mockRejectedValue(new Error('réseau'));
    renderPage();
    await correct();
    await userEvent.click(screen.getByRole('button', { name: 'Relire et envoyer' }));
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Rien n’est perdu');
    await waitFor(() => expect(window.localStorage.getItem(portalDraftKey(USER, OBJ))).toContain('0692 45 12 30'));
  });

  it('sans motif, et valider sans rien changer ne rend rien envoyable', async () => {
    primeRejected(null);
    renderPage();

    expect(await screen.findByText('L’office a refusé cette modification, sans motif précisé.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Valider' }));

    expect(contactsRow()).toHaveTextContent('À reprendre');
    expect(screen.queryByRole('button', { name: /envoyer/i })).not.toBeInTheDocument();
  });

  it('une saisie non validée bloque l’envoi et n’est pas effacée', async () => {
    primeRejected();
    renderPage();
    await correct();
    await userEvent.type(screen.getByLabelText('Téléphone'), ' 99');
    await userEvent.click(screen.getByRole('button', { name: 'Relire et envoyer' }));

    expect(screen.getByText(/Une saisie n’est pas encore validée/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reprendre « Vos coordonnées »' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));

    expect(mockedPortal.submitActorFiche).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).toContain('99');

    // Au clavier : le focus reste sur le titre APRÈS la fermeture réelle de la fenêtre.
    screen.getByRole('button', { name: 'Reprendre « Vos coordonnées »' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // Laisse Radix jouer son retour de focus différé.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(document.getElementById('portal-rubric-title')).toHaveFocus();
  });
});

describe('parcours — les saisies non validées', () => {
  it('restent enregistrées quand aucun brouillon n’est validé', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    primeServices();
    writePortalForms(USER, OBJ, fixture(), {
      contacts: { phone: '0692', email: '', website: '', emailError: null, writeError: null },
    });
    renderPage();
    await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });

    // Passé la temporisation d'écriture du brouillon (vide ici).
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    expect(window.localStorage.getItem(portalFormKey(USER, OBJ))).toContain('0692');
    jest.useRealTimers();
  });

  it('ne bloquent plus l’envoi après un retour aux valeurs initiales', async () => {
    primeServices();
    renderRouted('rubrique=contacts');
    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692 45 12 30');
    await userEvent.click(screen.getByRole('button', { name: 'Valider' }));
    await userEvent.click(
      within(screen.getByRole('list', { name: 'Les rubriques de votre fiche' })).getByText('Vos coordonnées'),
    );

    await userEvent.type(screen.getByLabelText('Téléphone'), ' 99{Backspace}{Backspace}{Backspace}');
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer à l’office' }));

    expect(screen.queryByText(/pas encore validée/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Envoyer' })).not.toHaveAttribute('aria-disabled');
  });
});

describe('parcours — la rubrique retenue pendant une vérification (IMPORTANT 6)', () => {
  it('remodifier une rubrique en vérification l’écrit sur la ligne ET dans la barre', async () => {
    primeServices();
    mockedPortal.listMyPortalFiches.mockResolvedValue([
      fiche({ openSubmission: { id: 's9', submittedAt: '2026-09-02T08:00:00.000Z' }, lastResolved: null }),
    ]);
    mockedPortal.listMySubmissions.mockResolvedValue([
      submission({
        id: 's9',
        status: 'pending',
        resolvedAt: null,
        changes: [
          { id: 'c1', section: 'contacts', field: 'Vos coordonnées', status: 'pending', reviewNote: null, reviewerLabel: null },
        ],
      }),
    ]);
    searchParams = new URLSearchParams('rubrique=contacts');

    renderPage();

    await userEvent.type(await screen.findByLabelText('Téléphone'), '0692 45 12 30');
    await userEvent.click(screen.getByRole('button', { name: 'Valider' }));

    const list = await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
    expect(within(list).getByText('Vos nouveaux changements sont gardés ici.')).toBeInTheDocument();
    expect(
      screen.getByText(
        '1 rubrique modifiée · gardée sur cet appareil, à envoyer quand l’office aura terminé sa vérification.',
      ),
    ).toBeInTheDocument();
  });
});

describe('parcours — une valeur acceptée, pas encore en ligne, survit au rechargement', () => {
  const tarif = (amount: string) => fixture({
    pricing: {
      prices: [{
        recordId: 'p1', kindId: 'k1', kindCode: 'adulte', kindLabel: 'Adulte', unitId: 'u1', unitCode: 'par_nuit',
        unitLabel: 'Par nuit', amount, amountMax: '', currency: 'EUR', seasonCode: '', indicationCode: 'principal',
        ageMinEnfant: '', ageMaxEnfant: '', ageMinJunior: '', ageMaxJunior: '', validFrom: '', validTo: '',
        conditions: '', source: '', periods: [],
      }],
      priceKindOptions: [{ id: 'k1', code: 'adulte', label: 'Adulte' }],
      priceUnitOptions: [{ id: 'u1', code: 'par_nuit', label: 'Par nuit' }],
      priceTypeOptions: [], discounts: [], promotions: [], unavailableReason: null,
    },
  });
  const envoi = (id: string, section: string, submittedAt: string, status = 'pending') => submission({
    id, submittedAt, status, resolvedAt: status === 'pending' ? null : '2026-09-10T08:00:00.000Z',
    changes: [{ id: `${id}-1`, section, field: section, status, reviewNote: null, reviewerLabel: null }],
  });
  const accepted = () => envoi('tarif', 'pricing', '2026-09-01T08:00:00.000Z', 'approved');

  function load(history: portal.MySubmission[], amount = '20', query = 'rubrique=pricing') {
    primeServices(tarif(amount));
    mockedPortal.listMySubmissions.mockResolvedValue(history);
    return renderRouted(query);
  }
  async function sendFromBar(submissionId: string) {
    mockedPortal.submitActorFiche.mockResolvedValueOnce({ submissionId, taskId: 't', changeCount: 1, assigneeCount: 1 });
    await userEvent.click(await screen.findByRole('button', { name: 'Envoyer à l’office' }));
    await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Envoyer' })).not.toBeInTheDocument());
  }
  async function typeAndValidate(label: string, value: string) {
    const field = await screen.findByLabelText(label);
    await userEvent.clear(field);
    await userEvent.type(field, value);
    await userEvent.click(screen.getByRole('button', { name: 'Valider' }));
  }
  /** Le partenaire envoie 25 € ; la fiche en ligne dit 20 €. */
  async function send25() {
    const view = load([]);
    await typeAndValidate('À partir de', '25');
    await sendFromBar('tarif');
    view.unmount();
  }
  const row = () =>
    within(screen.getAllByRole('list', { name: 'Les rubriques de votre fiche' })[0]).getByText('Vos tarifs').closest('li')!;

  it('le champ repart de 25 € avec la date de SON envoi, même après l’envoi des seules coordonnées, sans rien à envoyer', async () => {
    await send25();

    // En vérification : la valeur envoyée reste dans le champ.
    let view = load([envoi('tarif', 'pricing', '2026-09-01T08:00:00.000Z')]);
    expect(await screen.findByLabelText('À partir de')).toHaveValue(25);
    view.unmount();

    // L'office accepte le tarif, puis le partenaire n'envoie que ses coordonnées.
    view = load([accepted()], '20', 'rubrique=contacts');
    await typeAndValidate('Téléphone', '0262000000');
    await sendFromBar('contacts');
    expect(mockedPortal.submitActorFiche.mock.calls[1][1].map((change) => change.metadata?.section)).toEqual(['contacts']);
    view.unmount();

    load([envoi('contacts', 'contacts', '2026-09-05T08:00:00.000Z'), accepted()]);
    expect(await screen.findByLabelText('À partir de')).toHaveValue(25);
    expect(screen.getByText(/l’office a accepté votre envoi du 1 septembre/)).toBeInTheDocument();
    expect(row()).toHaveTextContent('À partir de 25 €');
    expect(row()).not.toHaveTextContent('20 €');
    expect(row()).toHaveTextContent('Accepté — mise en ligne en cours');
    expect(screen.queryByRole('button', { name: 'Envoyer à l’office' })).not.toBeInTheDocument();
  });

  it.each([
    ['20', false], ['20', true], ['25', false], ['22', false],
  ] as const)('un retour volontaire à 20 € survit au rechargement, en ligne %s € (strict=%s)', async (published, strict) => {
    await send25();
    const view = load([accepted()]);
    expect(await screen.findByLabelText('À partir de')).toHaveValue(25);
    await typeAndValidate('À partir de', '20');
    view.unmount();

    primeServices(tarif(published));
    mockedPortal.listMySubmissions.mockResolvedValue([accepted()]);
    const restored = renderRouted('rubrique=pricing', strict);
    expect(await screen.findByLabelText('À partir de')).toHaveValue(20);
    await waitFor(() => expect(row()).toHaveTextContent('Modifié — à envoyer'));
    if (published === '22') {
      expect(screen.getByText(/L’office a modifié cette rubrique/)).toHaveTextContent('22 €');
      restored.unmount();
      load([accepted()], published);
      expect(await screen.findByLabelText('À partir de')).toHaveValue(20);
      expect(screen.getByText(/L’office a modifié cette rubrique/)).toHaveTextContent('22 €');
      await userEvent.click(screen.getByRole('button', { name: 'Envoyer à l’office' }));
      await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
      expect(await screen.findByText(/certaines rubriques ont aussi changé/)).toBeInTheDocument();
    } else {
      expect(screen.queryByText(/L’office a modifié cette rubrique/)).not.toBeInTheDocument();
    }
    expect(mockedPortal.submitActorFiche).toHaveBeenCalledTimes(1);
  });

  it('si la fiche en ligne a bougé depuis l’envoi, la valeur envoyée n’est pas reposée et l’écran le dit', async () => {
    await send25();
    load([accepted()], '22');
    expect(await screen.findByLabelText('À partir de')).toHaveValue(22);
    expect(screen.getByText(/Les champs ci-dessous montrent la version en ligne/)).toBeInTheDocument();
    expect(row()).toHaveTextContent('En ligne : À partir de 22 €');
    expect(row()).toHaveTextContent('Accepté : À partir de 25 €');
  });

  it('sans rien de gardé sur cet appareil, la version en ligne et l’acceptation sont distinguées, sans valeur inventée', async () => {
    load([accepted()]);
    expect(await screen.findByLabelText('À partir de')).toHaveValue(20);
    expect(screen.getByText(/La valeur acceptée n’est pas disponible sur cet appareil/)).toBeInTheDocument();
    expect(row()).toHaveTextContent('En ligne : À partir de 20 €');
    expect(row()).toHaveTextContent('Valeur acceptée non disponible sur cet appareil');
  });

  it.each(['20', '25', '22'])('29 € non validés restent dans le champ après actualisation à %s € en ligne', async (published) => {
    await send25();
    const view = load([accepted()]);
    const field = await screen.findByLabelText('À partir de');
    await userEvent.clear(field);
    await userEvent.type(field, '29');
    view.unmount();
    load([accepted()], published);
    expect(await screen.findByLabelText('À partir de')).toHaveValue(29);
    expect(row()).toHaveTextContent('À partir de 25 €');
    if (published === '25') {
      expect(row()).not.toHaveTextContent('mise en ligne en cours');
      expect(screen.queryByText(/dès qu’il l’aura recopié/)).not.toBeInTheDocument();
    }
    if (published === '22') {
      expect(screen.getByText(/L’office a modifié cette rubrique/)).toHaveTextContent('22 €');
    } else {
      expect(screen.queryByText(/L’office a modifié cette rubrique/)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Envoyer à l’office' })).not.toBeInTheDocument();
    expect(mockedPortal.submitActorFiche).toHaveBeenCalledTimes(1);
  });

  it('une divergence sur le tarif ne supprime pas les coordonnées en cours de saisie', async () => {
    await send25();
    const view = load([accepted()]);
    const price = await screen.findByLabelText('À partir de');
    await userEvent.clear(price);
    await userEvent.type(price, '29');
    act(() => applyQuery('rubrique=contacts'));
    await userEvent.type(await screen.findByLabelText('Téléphone'), '0262000000');
    view.unmount();

    load([accepted()], '22', 'rubrique=contacts');
    expect(await screen.findByLabelText('Téléphone')).toHaveValue('0262000000');
    expect(screen.queryByText(/L’office a modifié cette rubrique/)).not.toBeInTheDocument();
    act(() => applyQuery('rubrique=pricing'));
    expect(await screen.findByLabelText('À partir de')).toHaveValue(29);
    expect(screen.getByText(/L’office a modifié cette rubrique/)).toHaveTextContent('22 €');
    expect(mockedPortal.submitActorFiche).toHaveBeenCalledTimes(1);
  });

  it('une autre soumission du même module ne reprend ni les lignes ni la date du précédent envoi', async () => {
    await send25();
    load([envoi('autre', 'pricing', '2026-09-06T08:00:00.000Z', 'approved')]);
    expect(await screen.findByLabelText('À partir de')).toHaveValue(20);
    expect(screen.getByText(/l’office a accepté votre envoi du 6 septembre/)).toBeInTheDocument();
    expect(screen.queryByText(/25 €/)).not.toBeInTheDocument();
    expect(row()).toHaveTextContent('Valeur acceptée non disponible sur cet appareil');
  });

  it('un accès direct ne rouvre pas une rubrique masquée et un autre compte ne reprend pas l’envoi', async () => {
    await send25();
    primeServices(tarif('20'));
    mockedPortal.getPortalSectionVisibility.mockResolvedValue({ floorModules: FLOOR, maskedModules: ['pricing'] });
    mockedPortal.listMySubmissions.mockResolvedValue([accepted()]);
    const masked = renderRouted('rubrique=pricing');
    await screen.findByRole('list', { name: 'Les rubriques de votre fiche' });
    expect(screen.queryByText('Vos tarifs')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('À partir de')).not.toBeInTheDocument();
    expect(screen.queryByText(/25 €/)).not.toBeInTheDocument();
    masked.unmount();
    useSessionStore.setState({ userId: 'u2' });
    load([accepted()]);
    expect(await screen.findByLabelText('À partir de')).toHaveValue(20);
    expect(row()).toHaveTextContent('Valeur acceptée non disponible sur cet appareil');
    expect(screen.queryByText(/25 €/)).not.toBeInTheDocument();
  });
});
