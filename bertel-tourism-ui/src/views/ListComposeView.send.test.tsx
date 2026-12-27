// MET-02/MET-03/MET-04/A11Y-01/A11Y-07 — l'envoi doit persister la version confirmée
// (nom, destinataire, intro, notes, ordre) avant sendListByEmail, ne jamais faire la course
// avec un autosave en vol, et le réordonnancement doit être accessible au clavier/clic.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import ListComposeView from './ListComposeView';
import { useSessionStore } from '@/store/session-store';
import { useServiceAvailability } from '@/hooks/useServiceAvailability';
import {
  getList,
  shareList,
  ensureListShareLink,
  duplicateList,
  ListEmailReviewChangedError,
  ListEmailUnknownError,
  LIST_EMAIL_UNKNOWN_MESSAGE,
  LIST_EMAIL_RESEND_CONFIRMATION,
  sendListByEmail,
  setListItems,
  updateList,
  type ObjectListDetail,
  type ObjectListItem,
} from '@/services/lists';

// `lists` imports this service directly; mock it before requireActual so the lightweight
// session fixture used by this view suite does not need Zustand's static store methods.
jest.mock('@/services/service-availability', () => ({
  getServiceAvailability: jest.fn(() => Promise.resolve({ translation: false, imageAnalysis: false, email: true })),
}));
jest.mock('@/services/lists', () => ({
  ...jest.requireActual('@/services/lists'),
  getList: jest.fn(),
  getListEmailContext: jest.fn(async () => ({ generations: {} })),
  updateList: jest.fn(),
  setListItems: jest.fn(),
  deleteList: jest.fn(),
  shareList: jest.fn(),
  ensureListShareLink: jest.fn(),
  duplicateList: jest.fn(),
  sendListByEmail: jest.fn(),
}));

jest.mock('@/features/object-editor/useObjectSearch', () => ({
  useObjectSearch: () => ({ results: [], loading: false }),
}));
jest.mock('@/hooks/useServiceAvailability', () => ({ useServiceAvailability: jest.fn() }));

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/features/lists/OtiTemplate', () => ({
  __esModule: true,
  default: ({ internalServiceLabels = false, name, intro, lang }: { internalServiceLabels?: boolean; name?: string; intro?: string | null; lang?: string }) => (
    <div data-testid="oti-template" data-internal={internalServiceLabels} data-name={name} data-intro={intro ?? ''} data-lang={lang} />
  ),
  itemsToOtiPois: () => [],
}));
jest.mock('@/features/lists/ChannelFrame', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

function item(objectId: string, name: string, noteFr: string | null = null): ObjectListItem {
  return {
    objectId,
    position: 0,
    noteFr,
    noteEn: null,
    card: { id: objectId, name, type: 'HOT', image: null, city: null, description: null, raw: {} },
    phone: null,
    web: null,
  };
}

function baseDetail(overrides: Partial<ObjectListDetail> = {}): ObjectListDetail {
  return {
    id: 'list-1',
    kind: 'static',
    name: 'Ma sélection',
    nameEn: null,
    recipientLabel: null,
    introFr: null,
    introEn: null,
    template: 'carnet',
    accent: 'teal',
    lang: 'fr',
    coverUrl: null,
    effectiveCoverUrl: null,
    showMap: false,
    status: 'draft',
    filters: null,
    filtersUrl: null,
    shareToken: null,
    shareEnabled: false,
    shareExpiresAt: null,
    updatedAt: null,
    resolvedFrom: 'items',
    items: [],
    // Ces tests couvrent le flux ÉDITEUR (MET-02/A11Y) — canEdit doit rester vrai, sans quoi
    // le nouveau garde-fou lecture-seule (§listes 2026-09-07) désactiverait les champs testés.
    createdBy: 'user-1',
    creatorName: null,
    orgObjectId: 'ORG1',
    lastActivityAt: null,
    isArchived: false,
    isFeatured: false,
    featureRequestedAt: null,
    canEdit: true,
    canManageFeature: false,
    canProposeFeature: false,
    canRestore: false,
    canManageSharing: true,
    ...overrides,
  };
}

function renderView() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (listId: string) => <QueryClientProvider client={queryClient}><ListComposeView listId={listId} /></QueryClientProvider>;
  const view = render(ui('list-1'));
  return { ...view, showList: (listId: string) => view.rerender(ui(listId)) };
}

describe('ListComposeView — envoi et sauvegarde confirmée (MET-02)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, status: 'ready', userId: 'user-1', orgId: 'ORG1', role: 'tourism_agent', userName: 'Conseiller', email: 'conseiller@example.invalid', avatarUrl: null, demoMode: false });
    jest.spyOn(window, 'alert').mockImplementation(() => {});
    jest.mocked(useServiceAvailability).mockReturnValue({ translation: false, imageAnalysis: false, email: true });
  });

  it('réserve les libellés de service à l’aperçu PDF et au portail d’impression', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail());
    const { container } = renderView();
    await screen.findByLabelText('Nom de la liste');
    for (const channel of ['E-mail', 'PDF', 'Page web', 'E-mail']) {
      fireEvent.click(screen.getByRole('button', { name: channel }));
      const preview = container.querySelector('#list-preview [data-testid="oti-template"]');
      // « E-mail » montre le courriel réel : aucun modèle OTI, donc aucun libellé de service.
      if (channel === 'E-mail') expect(preview).toBeNull();
      else expect(preview).toHaveAttribute('data-internal', String(channel === 'PDF'));
      expect(document.querySelector('.oti-print-portal [data-testid="oti-template"]')).toHaveAttribute('data-internal', 'true');
    }
  });

  it('sans SMTP, le bouton Envoyer disparaît', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail());
    jest.mocked(useServiceAvailability).mockReturnValue({ translation: false, imageAnalysis: false, email: false });
    renderView();
    await screen.findByLabelText('Nom de la liste');
    expect(screen.queryByRole('button', { name: /^envoyer$/i })).not.toBeInTheDocument();
  });

  it('attend une sauvegarde différée avant d’envoyer', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ introFr: 'Ancienne intro' }));
    let resolveUpdate: ((v: ObjectListDetail) => void) | undefined;
    jest.mocked(updateList).mockImplementation(
      () => new Promise((resolve) => { resolveUpdate = resolve; }),
    );
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
    jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');

    renderView();
    const intro = await screen.findByLabelText("Mot d'introduction");
    fireEvent.change(intro, { target: { value: 'Nouvelle intro' } });
    fireEvent.blur(intro);

    fireEvent.click(screen.getByRole('button', { name: /envoyer/i }));
    expect(sendListByEmail).not.toHaveBeenCalled();

    // La file réelle démarre le thunk de blur sur une micro-tâche (pas synchrone) : on attend
    // que `updateList` soit effectivement appelé (donc `resolveUpdate` affecté) avant de résoudre.
    await waitFor(() => expect(updateList).toHaveBeenCalledTimes(1));
    expect(sendListByEmail).not.toHaveBeenCalled();

    await act(async () => {
      resolveUpdate?.(baseDetail({ introFr: 'Nouvelle intro' }));
    });

    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledWith('list-1', 'voyageur@example.com', expect.objectContaining({ operationId: expect.any(String) })));
    expect(updateList).toHaveBeenCalledTimes(1);
  });

  it('après un envoi SMTP accepté dont le marquage échoue : un seul envoi, avertissement fidèle, pas de renvoi auto', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail());
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: false });
    jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');

    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /envoyer/i }));

    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('voyageur@example.com');
    expect(notice).toHaveTextContent(/historique/i);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Pas de renvoi automatique : un second clic doit redemander une adresse, pas relancer seul.
    expect(sendListByEmail).toHaveBeenCalledTimes(1);
  });

  it('quand le marquage réussit après un envoi SMTP accepté : avertissement absent', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail());
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
    jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');

    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /envoyer/i }));

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('voyageur@example.com');
    expect(notice).not.toHaveTextContent(/historique/i);
  });

  it('un échec de sauvegarde bloque l’envoi et conserve le brouillon', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ introFr: 'Ancienne intro' }));
    jest.mocked(updateList).mockRejectedValue(new Error('Réseau indisponible.'));
    jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');

    renderView();
    const intro = await screen.findByLabelText("Mot d'introduction");
    fireEvent.change(intro, { target: { value: 'Nouvelle intro' } });
    fireEvent.blur(intro);

    fireEvent.click(screen.getByRole('button', { name: /envoyer/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Réseau indisponible.'));
    expect(sendListByEmail).not.toHaveBeenCalled();
    expect(intro).toHaveValue('Nouvelle intro');
  });

  it('confirme une note effacée lorsque la base renvoie null avant l’envoi', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [item('obj-a', 'Alpha', 'Avant')] }));
    jest.mocked(setListItems).mockResolvedValue(baseDetail({ items: [item('obj-a', 'Alpha')] }));
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
    jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');

    renderView();
    const note = await screen.findByLabelText('Note pour Alpha');
    expect(note).toHaveValue('Avant');
    fireEvent.change(note, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /envoyer/i }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    expect(setListItems).toHaveBeenCalledTimes(1);
    expect(jest.mocked(setListItems).mock.calls[0][1][0].note_fr).toBeNull();
  });

  it('persiste nom, ordre et note courants avant l’envoi', async () => {
    jest.mocked(getList).mockResolvedValue(
      baseDetail({ items: [item('obj-a', 'Alpha'), item('obj-b', 'Beta')] }),
    );
    jest.mocked(updateList).mockResolvedValue(baseDetail({
      name: 'Nouveau nom', items: [item('obj-a', 'Alpha'), item('obj-b', 'Beta')],
    }));
    jest.mocked(setListItems).mockResolvedValue(baseDetail({
      name: 'Nouveau nom', items: [item('obj-b', 'Beta'), item('obj-a', 'Alpha', 'Coup de cœur !')],
    }));
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
    jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');

    renderView();
    await screen.findByText('Alpha');

    fireEvent.click(screen.getByRole('button', { name: /descendre alpha/i }));
    const note = await screen.findByLabelText('Note pour Alpha');
    fireEvent.change(note, { target: { value: 'Coup de cœur !' } });

    const name = screen.getByLabelText('Nom de la liste');
    fireEvent.change(name, { target: { value: 'Nouveau nom' } });

    fireEvent.click(screen.getByRole('button', { name: /envoyer/i }));

    await waitFor(() => expect(sendListByEmail).toHaveBeenCalled());
    expect(updateList).toHaveBeenCalledWith('list-1', expect.objectContaining({ name: 'Nouveau nom' }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(setListItems).toHaveBeenCalledWith(
      'list-1',
      expect.arrayContaining([
        expect.objectContaining({ object_id: 'obj-b', position: 0 }),
        expect.objectContaining({ object_id: 'obj-a', position: 1, note_fr: 'Coup de cœur !' }),
      ]), expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it('sérialise deux autosaves : le second ne démarre qu’une fois le premier réglé', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail());
    let resolveRecipient: (() => void) | undefined;
    const started: string[] = [];
    jest.mocked(updateList).mockImplementation((_id, patch) => {
      if ('recipient_label' in patch) {
        started.push('recipient');
        return new Promise((resolve) => {
          resolveRecipient = () => resolve(baseDetail({ recipientLabel: patch.recipient_label ?? null }));
        });
      }
      started.push('intro');
      return Promise.resolve(baseDetail({ introFr: patch.intro_fr ?? null }));
    });

    renderView();
    const recipient = await screen.findByLabelText('Destinataire');
    fireEvent.change(recipient, { target: { value: 'Camille' } });
    fireEvent.blur(recipient); // met la sauvegarde LENTE (destinataire) en tête de file

    const intro = screen.getByLabelText("Mot d'introduction");
    fireEvent.change(intro, { target: { value: 'Bonjour' } });
    fireEvent.blur(intro); // demandée ensuite, mais volontairement plus « rapide »

    await waitFor(() => expect(started).toContain('recipient'));
    // Laisse encore quelques micro-tâches se dérouler : si la file n'était qu'un pointeur
    // (régression), le second appel réseau serait déjà parti ici, car la note « rapide » ne
    // dépendrait de rien. Une vraie file interdit à `intro` de démarrer avant le règlement de
    // `recipient`, qu'on maintient volontairement en attente.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(started).toEqual(['recipient']);

    resolveRecipient?.();
    await waitFor(() => expect(started).toEqual(['recipient', 'intro']));
  });

  it("n'envoie pas deux fois tant qu'un envoi est en cours", async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail());
    jest.mocked(sendListByEmail).mockImplementation(() => new Promise(() => {}));
    const prompt = jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');

    renderView();
    const sendButton = await screen.findByRole('button', { name: /envoyer/i });
    fireEvent.click(sendButton);
    fireEvent.click(sendButton);

    await waitFor(() => expect(sendButton).toBeDisabled());
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(sendListByEmail).toHaveBeenCalledTimes(1);
  });
});

describe('ListComposeView — confirmed static list contents', () => {
  const x = item('X', 'Lieu X');
  const y = { ...item('Y', 'Lieu Y'), position: 1 };
  const shared = { shareEnabled: true, shareExpiresAt: null, shareToken: 'test-list-link-001', shareUrlPath: '/l/test-list-link-001' };
  const writeText = jest.fn(async (_url: string) => {});
  beforeEach(() => {
    jest.clearAllMocks();
    useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, status: 'ready',
      userId: 'user-1', orgId: 'ORG1', role: 'tourism_agent', demoMode: false });
    jest.mocked(useServiceAvailability).mockReturnValue({ translation: false, imageAnalysis: false, email: true });
    jest.spyOn(window, 'prompt').mockReturnValue('example@example.invalid');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    jest.mocked(shareList).mockResolvedValue(shared);
    jest.mocked(ensureListShareLink).mockResolvedValue(shared);
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'clipboard');
  });
  it('adopts a second tab’s addition after a title-only edit, without replacing membership', async () => {
    let saved = baseDetail({ items: [x] });
    jest.mocked(getList).mockImplementation(async () => saved);
    jest.mocked(updateList).mockImplementation(async (_id, patch) => {
      saved = { ...saved, name: patch.name ?? saved.name };
      return saved;
    });
    renderView();
    const title = await screen.findByLabelText('Nom de la liste');
    saved = { ...saved, items: [x, y] };
    fireEvent.change(title, { target: { value: 'Titre modifié' } });
    fireEvent.blur(title);
    await screen.findByLabelText('Retirer Lieu Y');
    fireEvent.click(screen.getByRole('button', { name: /^Envoyer$/i }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledWith(
      'list-1', 'example@example.invalid', expect.objectContaining({ expectedObjectIds: ['X', 'Y'] })));
    expect(setListItems).not.toHaveBeenCalled();
  });
  it('keeps unsaved notes and stops a concurrent edit without a replacement write', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [x] }));
    jest.mocked(updateList).mockResolvedValue(baseDetail({ name: 'Titre modifié', items: [x, y] }));
    renderView();
    const note = await screen.findByLabelText('Note pour Lieu X');
    fireEvent.change(note, { target: { value: 'À garder' } });
    fireEvent.change(screen.getByLabelText('Nom de la liste'), { target: { value: 'Titre modifié' } });
    fireEvent.click(screen.getByRole('button', { name: /^Envoyer$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/changé ailleurs/);
    expect(note).toHaveValue('À garder');
    expect(setListItems).not.toHaveBeenCalled();
    expect(sendListByEmail).not.toHaveBeenCalled();
  });
  it.each([false, true])('persists removal before opening and copying a link (existing link %s)', async (active) => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [x, y], ...(active ? shared : {}) }));
    let finish!: (value: ObjectListDetail) => void;
    jest.mocked(setListItems).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    renderView();
    fireEvent.click(await screen.findByLabelText('Retirer Lieu Y'));
    fireEvent.click(screen.getByRole('button', { name: 'Partager' }));
    fireEvent.click(screen.getByRole('button', { name: active ? /gérer le lien partagé/i : /partager par lien/i }));
    await waitFor(() => expect(setListItems).toHaveBeenCalledWith('list-1', [expect.objectContaining({ object_id: 'X' })],
      expect.objectContaining({ expectedItems: [x, y] })));
    expect(screen.queryByRole('dialog', { name: /partager par lien/i })).toBeNull();
    expect(shareList).not.toHaveBeenCalled();
    await act(async () => finish(baseDetail({ items: [x], ...(active ? shared : {}) })));
    const modal = await screen.findByRole('dialog', { name: /partager par lien/i });
    fireEvent.click(await within(modal).findByRole('button', { name: /copier/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('http://localhost/l/test-list-link-001'));
    expect(shareList).toHaveBeenCalledTimes(active ? 0 : 1);
    expect(ensureListShareLink).toHaveBeenCalledTimes(1);
    expect(setListItems).toHaveBeenCalledTimes(1);
  });
  it('waits for the introduction blur save before copying a direct link', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [x], introFr: 'Ancien', ...shared }));
    let finish!: (value: ObjectListDetail) => void;
    jest.mocked(updateList).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    renderView();
    const intro = await screen.findByLabelText("Mot d'introduction");
    fireEvent.change(intro, { target: { value: 'Nouveau' } });
    fireEvent.blur(intro);
    await waitFor(() => expect(updateList).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /^Copier$/i }));
    await act(async () => { await Promise.resolve(); });
    expect(ensureListShareLink).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
    await act(async () => finish(baseDetail({ items: [x], introFr: 'Nouveau', ...shared })));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  });
  it.each(['Envoyer', 'Dupliquer', 'Partager par lien', 'Copier'])('blocks %s after a partial save', async action => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [x, y], ...(action === 'Copier' ? shared : {}) }));
    jest.mocked(setListItems).mockResolvedValue(baseDetail({ items: [x] }));
    renderView();
    fireEvent.change(await screen.findByLabelText('Note pour Lieu Y'), { target: { value: 'À garder' } });
    if (action === 'Partager par lien') fireEvent.click(screen.getByRole('button', { name: 'Partager' }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + action, 'i') }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Lieu Y/);
    expect(sendListByEmail).not.toHaveBeenCalled();
    expect(duplicateList).not.toHaveBeenCalled();
    expect(shareList).not.toHaveBeenCalled();
    expect(ensureListShareLink).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });
  it('keeps the draft and blocks sharing if saving the selection fails', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [x, y] }));
    jest.mocked(setListItems).mockRejectedValueOnce(new Error('Connexion interrompue'));
    renderView();
    fireEvent.click(await screen.findByLabelText('Retirer Lieu Y'));
    fireEvent.click(screen.getByRole('button', { name: 'Partager' }));
    fireEvent.click(screen.getByRole('button', { name: /partager par lien/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Connexion interrompue');
    expect(screen.queryByRole('dialog', { name: /partager par lien/i })).toBeNull();
    expect(shareList).not.toHaveBeenCalled();
    // La feuille « Partager » finit sa fermeture avant que le reste redevienne accessible.
    expect(await screen.findByRole('button', { name: /^Enregistrer$/ })).toBeEnabled();
  });
});

describe('ListComposeView — ordre des Hooks (chargement → résolu)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('ne change pas le nombre de Hooks quand la requête passe de "en cours" à "résolue"', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    let resolveList: ((v: ObjectListDetail) => void) | undefined;
    jest.mocked(getList).mockImplementation(() => new Promise((resolve) => { resolveList = resolve; }));

    renderView();
    expect(screen.getByText(/chargement de la liste/i)).toBeInTheDocument();

    await act(async () => {
      resolveList?.(baseDetail({ items: [item('obj-a', 'Alpha')] }));
    });

    await screen.findByText('Alpha');
    const hookOrderError = errorSpy.mock.calls.some(([message]) =>
      typeof message === 'string' &&
      (message.includes('Rendered more hooks') || message.includes('change in the order of Hooks')),
    );
    expect(hookOrderError).toBe(false);
    errorSpy.mockRestore();
  });
});

describe('ListComposeView — réordonnancement clavier (A11Y-01)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('désactive les bornes et annonce la nouvelle position', async () => {
    jest.mocked(getList).mockResolvedValue(
      baseDetail({ items: [item('obj-a', 'Alpha'), item('obj-b', 'Beta'), item('obj-c', 'Gamma')] }),
    );

    renderView();
    await screen.findByText('Alpha');

    expect(screen.getByRole('button', { name: /monter alpha/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /descendre gamma/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /descendre alpha/i }));

    await waitFor(() =>
      expect(screen.getByText(/Alpha déplacé en position 2 sur 3\./)).toBeInTheDocument(),
    );
    expect(document.activeElement).toHaveAttribute('data-move-item', 'obj-a');
    expect(document.activeElement).toHaveAttribute('data-move-dir', 'down');
  });
});

describe('ListComposeView — changement de langue (A11Y-07)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('préserve le texte de la langue quittée avant de basculer', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ introFr: null, introEn: 'Hello EN' }));
    jest.mocked(updateList).mockResolvedValue(
      baseDetail({ lang: 'en', introFr: 'Bonjour brouillon', introEn: 'Hello EN' }),
    );

    renderView();
    const intro = await screen.findByLabelText("Mot d'introduction");
    fireEvent.change(intro, { target: { value: 'Bonjour brouillon' } });

    fireEvent.click(screen.getByRole('button', { name: 'Éditer en anglais' }));

    await waitFor(() =>
      expect(updateList).toHaveBeenCalledWith(
        'list-1',
        expect.objectContaining({ lang: 'en', intro_fr: 'Bonjour brouillon' }), expect.objectContaining({ signal: expect.any(AbortSignal) })
      ),
    );
    await waitFor(() => expect(screen.getByLabelText("Mot d'introduction")).toHaveValue('Hello EN'));
  });

  it('verrouille les champs pendant la bascule pour ne jamais écraser une frappe plus récente', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ introFr: null, introEn: 'Hello EN' }));
    let resolveLang: ((v: ObjectListDetail) => void) | undefined;
    jest.mocked(updateList).mockImplementation(
      () => new Promise((resolve) => { resolveLang = resolve; }),
    );

    renderView();
    const intro = await screen.findByLabelText("Mot d'introduction");
    fireEvent.change(intro, { target: { value: 'Bonjour brouillon' } });

    fireEvent.click(screen.getByRole('button', { name: 'Éditer en anglais' }));

    // Pendant l'attente, le champ doit être verrouillé : une frappe supplémentaire ne doit
    // avoir aucune chance d'être écrasée silencieusement par la résolution EN à venir.
    await waitFor(() => expect(screen.getByLabelText("Mot d'introduction")).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Éditer en français' })).toBeDisabled();
    // S'assure que `updateList` a bien été appelé (donc `resolveLang` affecté) avant de résoudre.
    await waitFor(() => expect(updateList).toHaveBeenCalledTimes(1));

    await act(async () => {
      resolveLang?.(baseDetail({ lang: 'en', introFr: 'Bonjour brouillon', introEn: 'Hello EN' }));
    });

    await waitFor(() => expect(screen.getByLabelText("Mot d'introduction")).not.toBeDisabled());
    expect(screen.getByLabelText("Mot d'introduction")).toHaveValue('Hello EN');
  });
});


describe('ListComposeView — durable uncertainty and current scope', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, status: 'ready', userId: 'user-1', orgId: 'ORG1', role: 'tourism_agent', demoMode: false });
    jest.mocked(useServiceAvailability).mockReturnValue({ translation: false, imageAnalysis: false, email: true });
    jest.mocked(getList).mockResolvedValue(baseDetail());
    jest.spyOn(window, 'prompt').mockReturnValue('recipient@example.invalid');
  });
  it('asks before resending an unknown result when only the domain case changes', async () => {
    const previous = 'd2000000-0000-4000-8000-000000000001';
    jest.mocked(sendListByEmail).mockRejectedValueOnce(new ListEmailUnknownError(previous)).mockResolvedValue({ trackingUpdated: true });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /^envoyer$/i }));
    expect(await screen.findByText(LIST_EMAIL_UNKNOWN_MESSAGE)).toBeInTheDocument();
    expect(sendListByEmail).toHaveBeenCalledTimes(1); expect(confirm).not.toHaveBeenCalled();
    const original = jest.mocked(sendListByEmail).mock.calls[0][2]!.operationId;
    jest.mocked(window.prompt).mockReturnValue('recipient@EXAMPLE.INVALID');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    expect(confirm).toHaveBeenCalledWith(LIST_EMAIL_RESEND_CONFIRMATION);
    expect(sendListByEmail).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(2));
    const next = jest.mocked(sendListByEmail).mock.calls[1][2]!;
    expect(next.operationId).not.toBe(original); expect(next.confirmedPreviousOperationId).toBe(previous);
    expect(await screen.findByRole('status')).toHaveTextContent('E-mail envoyé à recipient@EXAMPLE.INVALID.');
  });
  it('A→B→A without intermediate render cancels a deferred flush before any SMTP request, then allows a fresh gesture', async () => {
    let resolve!: (detail: ObjectListDetail) => void;
    jest.mocked(updateList).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
    renderView();
    fireEvent.change(await screen.findByLabelText("Mot d'introduction"), { target: { value: 'Synthetic draft C' } });
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    await waitFor(() => expect(updateList).toHaveBeenCalledTimes(1));
    act(() => { useSessionStore.setState({ authAuthority: { userId: 'user-B', epoch: 1, hydrated: true }, userId: 'user-B', orgId: 'ORGB' }); useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, userId: 'user-1', orgId: 'ORG1' }); });
    await act(async () => { resolve(baseDetail({ introFr: 'Synthetic draft C' })); });
    expect(sendListByEmail).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Mot d'introduction")).toHaveValue('Synthetic draft C');
    // The old actor generation's ACK was intentionally not adopted. A fresh
    // gesture must save the retained C under the current identity before SMTP.
    jest.mocked(updateList).mockResolvedValue(baseDetail({ introFr: 'Synthetic draft C' }));
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    expect(updateList).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('status')).toHaveTextContent('E-mail envoyé');
  });
  it('a late SMTP result after account ABA cannot display an old notice or leave the new view locked', async () => {
    let resolve!: (result: { trackingUpdated: boolean }) => void;
    jest.mocked(sendListByEmail).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /^envoyer$/i }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    const intent = jest.mocked(sendListByEmail).mock.calls[0][2]!;
    act(() => { useSessionStore.setState({ authAuthority: { userId: 'user-B', epoch: 1, hydrated: true }, userId: 'user-B' }); useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, userId: 'user-1' }); });
    expect(intent.isCurrent?.()).toBe(false); expect(intent.signal?.aborted).toBe(true);
    await act(async () => { resolve({ trackingUpdated: true }); });
    expect(screen.queryByText(/E-mail envoyé à/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^envoyer$/i })).not.toBeDisabled();
  });
  it('navigation during a deferred flush never sends list A through the new list B view', async () => {
    let resolve!: (detail: ObjectListDetail) => void;
    jest.mocked(getList).mockImplementation(async (id) => baseDetail({ id }));
    jest.mocked(updateList).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
    const view = renderView();
    fireEvent.change(await screen.findByLabelText("Mot d'introduction"), { target: { value: 'Synthetic list A draft' } });
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    await waitFor(() => expect(updateList).toHaveBeenCalledTimes(1));
    view.showList('list-B');
    await screen.findByLabelText('Nom de la liste');
    await act(async () => { resolve(baseDetail({ introFr: 'Synthetic list A draft' })); });
    expect(sendListByEmail).not.toHaveBeenCalled();
    jest.mocked(updateList).mockResolvedValue(baseDetail({ id: 'list-B' }));
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledWith('list-B', 'recipient@example.invalid', expect.any(Object)));
    expect(await screen.findByRole('status')).toHaveTextContent('E-mail envoyé');
  });

});

describe('ListComposeView — « Envoi suspendu » quand la version enregistrée diffère de la version relue', () => {
  const hotel = (note: string) => item('P1', 'Hôtel Basalte & Lagon', note);
  const suspended = () => new ListEmailReviewChangedError([
    { objectId: 'P1', label: 'Hôtel Basalte & Lagon', reviewed: 'Demander une chambre avec vue sur mer.', saved: 'Privilégier la chambre familiale.' },
  ]);
  beforeEach(() => {
    jest.clearAllMocks();
    useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, status: 'ready', userId: 'user-1', orgId: 'ORG1', role: 'tourism_agent', demoMode: false });
    jest.mocked(useServiceAvailability).mockReturnValue({ translation: false, imageAnalysis: false, email: true });
    jest.spyOn(window, 'prompt').mockReturnValue('recipient@example.invalid');
  });
  afterEach(() => { jest.restoreAllMocks(); });

  function phoneViewport() {
    const original = window.matchMedia;
    const media = original('(width < 64rem)');
    window.matchMedia = (query) => query === '(width < 64rem)' ? { ...media, matches: true } : original(query);
    return () => { window.matchMedia = original; };
  }

  it('sur mobile, ouvre le courriel à relire avant de demander une adresse, même depuis le PDF', async () => {
    const restore = phoneViewport();
    try {
      jest.mocked(getList).mockResolvedValue(baseDetail());
      renderView();
      const editor = await screen.findByLabelText("Mot d'introduction");
      const send = screen.getByRole('button', { name: 'Envoyer' });
      fireEvent.change(editor, { target: { value: 'Texte à conserver' } });
      fireEvent.click(send);
      expect(screen.getByRole('status')).toHaveFocus();
      expect(document.getElementById('list-preview')).toBeVisible();
      expect(editor).not.toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'PDF' }));
      fireEvent.click(screen.getByRole('button', { name: 'Aperçu en anglais' }));
      fireEvent.click(send);
      expect(screen.getByRole('button', { name: 'E-mail' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Aperçu en français' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(screen.getByRole('button', { name: 'Composer' }));
      expect(editor).toBeVisible();
      expect(editor).toHaveValue('Texte à conserver');
      expect(window.prompt).not.toHaveBeenCalled();
      expect(sendListByEmail).not.toHaveBeenCalled();
    } finally { restore(); }
  });

  it('sur mobile, garde le conflit visible et ramène la relecture à l’aperçu sans renvoyer', async () => {
    const restore = phoneViewport();
    try {
      let saved = baseDetail({ items: [hotel('Demander une chambre avec vue sur mer.')] });
      jest.mocked(getList).mockImplementation(async () => saved);
      jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended());
      renderView();
      const note = await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
      fireEvent.click(screen.getByRole('button', { name: 'Aperçu' }));
      saved = baseDetail({ items: [hotel('Privilégier la chambre familiale.')] });
      const send = screen.getByRole('button', { name: 'Envoyer' });
      fireEvent.click(send);
      const panel = await screen.findByRole('region', { name: 'Envoi suspendu' });
      expect(panel).toBeVisible();
      expect(send).toBeDisabled();
      fireEvent.click(within(panel).getByRole('button', { name: 'Remplacer et relire' }));
      await waitFor(() => expect(note).toHaveValue('Privilégier la chambre familiale.'));
      expect(screen.getByRole('status')).toHaveFocus();
      expect(document.getElementById('list-preview')).toBeVisible();
      expect(window.prompt).toHaveBeenCalledTimes(1);
      expect(sendListByEmail).toHaveBeenCalledTimes(1);
    } finally { restore(); }
  });

  it('sends the witness read at the click, even when the stale cache was never refetched', async () => {
    let saved = baseDetail({ items: [hotel('Demander une chambre avec vue sur mer.')] });
    jest.mocked(getList).mockImplementation(async () => saved);
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
    renderView();
    await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    // Another tab saves note B; this page does not refetch on its own.
    saved = baseDetail({ items: [hotel('Privilégier la chambre familiale.')] });
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    expect(jest.mocked(sendListByEmail).mock.calls[0][2]).toMatchObject({
      expectedObjectIds: ['P1'],
      reviewed: { lang: 'fr', name: 'Ma sélection', intro: null, items: [{ objectId: 'P1', note: 'Demander une chambre avec vue sur mer.' }] },
    });
  });

  it('shows both versions, keeps the editor untouched, rereads only on request and never resends by itself', async () => {
    let saved = baseDetail({ items: [hotel('Demander une chambre avec vue sur mer.')] });
    jest.mocked(getList).mockImplementation(async () => saved);
    jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended()).mockResolvedValue({ trackingUpdated: true });
    renderView();
    const note = await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    saved = baseDetail({ items: [hotel('Privilégier la chambre familiale.')] });
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));

    const alert = await screen.findByRole('region', { name: 'Envoi suspendu' });
    expect(within(alert).getByRole('heading', { name: 'Envoi suspendu' })).toHaveFocus();
    expect(within(alert).getByRole('alert')).toHaveTextContent('Aucun e-mail n’a été envoyé.');
    expect(screen.getByRole('button', { name: /^envoyer$/i })).toBeDisabled();
    expect(note).toBeDisabled();
    expect(screen.getByLabelText('Nom de la liste')).toBeDisabled();
    expect(screen.getByLabelText("Mot d'introduction")).toBeDisabled();
    expect(alert).toHaveTextContent('Une note a changé dans un autre onglet. Aucun e-mail n’a été envoyé.');
    expect(alert).toHaveTextContent('Version relueDemander une chambre avec vue sur mer.');
    expect(alert).toHaveTextContent('Version enregistréePrivilégier la chambre familiale.');
    expect(screen.queryByText(/E-mail envoyé/)).not.toBeInTheDocument();
    expect(note).toHaveValue('Demander une chambre avec vue sur mer.');
    const readsBefore = jest.mocked(getList).mock.calls.length;

    fireEvent.click(within(alert).getByRole('button', { name: 'Relire la version enregistrée' }));
    await waitFor(() => expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toHaveValue('Privilégier la chambre familiale.'));
    expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toBeEnabled();
    expect(jest.mocked(getList).mock.calls.length).toBeGreaterThan(readsBefore);
    expect(screen.queryByRole('heading', { name: 'Envoi suspendu' })).not.toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Version enregistrée affichée.');
    await waitFor(() => expect(screen.getByRole('button', { name: /^envoyer$/i })).toHaveFocus());
    expect(sendListByEmail).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(2));
    expect(jest.mocked(sendListByEmail).mock.calls[1][2]).toMatchObject({
      reviewed: { items: [{ objectId: 'P1', note: 'Privilégier la chambre familiale.' }] },
    });
    expect(await screen.findByRole('status')).toHaveTextContent('E-mail envoyé à recipient@example.invalid.');
  });

  it('« Annuler » closes the block without reloading, keeps the local draft and returns focus to Envoyer', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [hotel('Note A')] }));
    jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended());
    renderView();
    await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    const alert = await screen.findByRole('region', { name: 'Envoi suspendu' });
    const reads = jest.mocked(getList).mock.calls.length;
    fireEvent.click(within(alert).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^envoyer$/i })).toHaveFocus();
    expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toHaveValue('Note A');
    expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toBeEnabled();
    expect(jest.mocked(getList).mock.calls.length).toBe(reads);
    expect(sendListByEmail).toHaveBeenCalledTimes(1);
  });

  it('never shows the saved texts to another account that takes over the view', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [hotel('Note A')] }));
    jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended());
    renderView();
    await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    await screen.findByRole('heading', { name: 'Envoi suspendu' });
    act(() => { useSessionStore.setState({ authAuthority: { userId: 'user-B', epoch: 1, hydrated: true }, userId: 'user-B', orgId: 'ORGB' }); });
    expect(screen.queryByText('Privilégier la chambre familiale.')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Envoi suspendu' })).not.toBeInTheDocument();
  });

  // Lectures du détail retenues à la demande : la première sert l'hydratation, les suivantes
  // (relecture explicite) restent en attente jusqu'à ce que le test les résolve.
  function deferredRereads(initialNote: string) {
    const reads: Array<(detail: ObjectListDetail) => void> = [];
    const control = { defer: false, reads };
    jest.mocked(getList).mockImplementation(() => (control.defer
      ? new Promise<ObjectListDetail>((resolve) => { reads.push(resolve); })
      : Promise.resolve(baseDetail({ items: [hotel(initialNote)] }))));
    return control;
  }

  it('an authority change at constant identity during a reread unlocks the view and discards the late reread', async () => {
    const reviewedNote = 'Demander une chambre avec vue sur mer.';
    const control = deferredRereads(reviewedNote);
    jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended()).mockResolvedValue({ trackingUpdated: true });
    renderView();
    await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    const alert = await screen.findByRole('region', { name: 'Envoi suspendu' });
    control.defer = true;
    fireEvent.click(within(alert).getByRole('button', { name: 'Relire la version enregistrée' }));
    await waitFor(() => expect(control.reads).toHaveLength(1));
    expect(screen.getByRole('button', { name: /^envoyer$/i })).toBeDisabled();

    // Same user and organisation, renewed authority: the identity key does not change.
    act(() => { useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 2, hydrated: true } }); });
    expect(screen.queryByRole('heading', { name: 'Envoi suspendu' })).not.toBeInTheDocument();
    const send = screen.getByRole('button', { name: /^envoyer$/i });
    expect(send).toBeEnabled();
    expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toBeEnabled();

    // The read started under the previous authority resolves late: no notice, no focus,
    // no adoption of its text.
    await act(async () => { control.reads[0](baseDetail({ items: [hotel('Privilégier la chambre familiale.')] })); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(send).not.toHaveFocus();
    expect(send).toBeEnabled();
    expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toHaveValue(reviewedNote);
    expect(sendListByEmail).toHaveBeenCalledTimes(1);

    // A fresh explicit gesture under the current authority still works.
    control.defer = false;
    fireEvent.click(send);
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(2));
    expect(jest.mocked(sendListByEmail).mock.calls[1][2]).toMatchObject({ reviewed: { items: [{ objectId: 'P1', note: reviewedNote }] } });
  });

  it('A→B→A during a reread: the late first read neither unlocks nor completes the next reread', async () => {
    const savedNote = 'Privilégier la chambre familiale.';
    const control = deferredRereads('Demander une chambre avec vue sur mer.');
    jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended()).mockRejectedValueOnce(suspended());
    renderView();
    await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    const first = await screen.findByRole('region', { name: 'Envoi suspendu' });
    control.defer = true;
    fireEvent.click(within(first).getByRole('button', { name: 'Relire la version enregistrée' }));
    await waitFor(() => expect(control.reads).toHaveLength(1));

    act(() => {
      useSessionStore.setState({ authAuthority: { userId: 'user-B', epoch: 1, hydrated: true }, userId: 'user-B', orgId: 'ORGB' });
      useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, userId: 'user-1', orgId: 'ORG1' });
    });
    const send = screen.getByRole('button', { name: /^envoyer$/i });
    expect(send).toBeEnabled();
    expect(screen.queryByRole('heading', { name: 'Envoi suspendu' })).not.toBeInTheDocument();

    // New gesture, new refusal, new explicit reread — still pending.
    fireEvent.click(send);
    const second = await screen.findByRole('region', { name: 'Envoi suspendu' });
    fireEvent.click(within(second).getByRole('button', { name: 'Relire la version enregistrée' }));
    await waitFor(() => expect(control.reads).toHaveLength(2));

    await act(async () => { control.reads[0](baseDetail({ items: [hotel(savedNote)] })); });
    expect(within(second).getByRole('button', { name: 'Chargement de la version enregistrée…' })).toBeDisabled();
    expect(send).toBeDisabled();
    expect(send).not.toHaveFocus();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await act(async () => { control.reads[1](baseDetail({ items: [hotel(savedNote)] })); });
    await waitFor(() => expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toHaveValue(savedNote));
    expect(await screen.findByRole('status')).toHaveTextContent('Version enregistrée affichée.');
    await waitFor(() => expect(send).toHaveFocus());
    expect(sendListByEmail).toHaveBeenCalledTimes(2);
  });

  it('a reread keeps a local edit made in another field and never sends', async () => {
    let saved = baseDetail({ introFr: 'Intro enregistrée', items: [hotel('Demander une chambre avec vue sur mer.')] });
    jest.mocked(getList).mockImplementation(async () => saved);
    jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended());
    renderView();
    await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    const alert = await screen.findByRole('region', { name: 'Envoi suspendu' });
    // Typed after the refusal, not yet saved: the reread must not overwrite it.
    fireEvent.change(screen.getByLabelText('Destinataire'), { target: { value: 'Camille & Yann' } });
    saved = baseDetail({ introFr: 'Intro enregistrée', items: [hotel('Privilégier la chambre familiale.')] });
    fireEvent.click(within(alert).getByRole('button', { name: 'Relire la version enregistrée' }));
    await waitFor(() => expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toHaveValue('Privilégier la chambre familiale.'));
    expect(screen.getByLabelText('Destinataire')).toHaveValue('Camille & Yann');
    expect(screen.getByLabelText("Mot d'introduction")).toHaveValue('Intro enregistrée');
    expect(sendListByEmail).toHaveBeenCalledTimes(1);
  });
  it('ne confirme pas une relecture hors ligne depuis le cache et conserve la comparaison', async () => {
    const { onlineManager } = jest.requireActual<typeof import('@tanstack/react-query')>('@tanstack/react-query');
    const before = onlineManager.isOnline();
    const local = 'Demander une chambre avec vue sur mer.';
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [hotel(local)] }));
    jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended());
    const view = renderView();
    const note = await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    const retry = await screen.findByRole('button', { name: 'Relire la version enregistrée' });
    const readCount = jest.mocked(getList).mock.calls.length;
    try {
      // TanStack résout refetchQueries immédiatement si la lecture est mise en pause.
      act(() => { onlineManager.setOnline(false); });
      retry.focus();
      retry.blur();
      await act(async () => { fireEvent.click(retry); });
      await waitFor(() => expect(retry).toBeEnabled());
      await waitFor(() => expect(retry).toHaveFocus());
      expect(getList).toHaveBeenCalledTimes(readCount);
      expect(screen.getByRole('heading', { name: 'Envoi suspendu' })).toBeVisible();
      expect(screen.getByText('Privilégier la chambre familiale.')).toBeVisible();
      expect(note).toHaveValue(local);
      expect(screen.queryByText(/Version enregistrée affichée/i)).not.toBeInTheDocument();
      expect(sendListByEmail).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
      act(() => { onlineManager.setOnline(before); });
    }
  });

  it('préserve même un changement déjà en file au moment du verrouillage sans confirmer à tort la relecture', async () => {
    const local = 'Demander une chambre avec vue sur mer.';
    const saved = 'Privilégier la chambre familiale.';
    const draft = 'Vérifier la disponibilité de la chambre 12.';
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [hotel(local)] }));
    jest.mocked(sendListByEmail).mockRejectedValueOnce(suspended());
    renderView();
    const note = await screen.findByLabelText('Note pour Hôtel Basalte & Lagon');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    const retry = await screen.findByRole('button', { name: 'Relire la version enregistrée' });
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [hotel(saved)] }));
    // Une saisie normale est bloquée. Simuler malgré tout un dernier événement tardif.
    expect(note).toBeDisabled();
    fireEvent.change(note, { target: { value: draft } });
    expect(note).toHaveValue(draft);
    await act(async () => { fireEvent.click(retry); });
    await waitFor(() => expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toBeEnabled());
    expect(screen.getByLabelText('Note pour Hôtel Basalte & Lagon')).toHaveValue(draft);
    expect(screen.queryByText(/Version enregistrée affichée/i)).not.toBeInTheDocument();
    expect(setListItems).not.toHaveBeenCalled();
    expect(updateList).not.toHaveBeenCalled();
    expect(sendListByEmail).toHaveBeenCalledTimes(1);
  });

  it('présente un conflit de titre et d’introduction puis libère la saisie après Annuler', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ items: [hotel('Note A')] }));
    jest.mocked(sendListByEmail).mockRejectedValueOnce(new ListEmailReviewChangedError([
      { objectId: null, label: 'Titre', reviewed: 'Ma sélection', saved: 'Nouvelle sélection' },
      { objectId: null, label: "Mot d'introduction", reviewed: null, saved: 'Bienvenue' },
    ]));
    renderView();
    const title = await screen.findByLabelText('Nom de la liste');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    const panel = await screen.findByRole('region', { name: 'Envoi suspendu' });
    expect(within(panel).getByRole('alert')).toHaveTextContent('La liste a changé dans un autre onglet.');
    expect(panel).toHaveTextContent('Nouvelle sélection');
    expect(panel).toHaveTextContent('Aucun texte');
    expect(panel).toHaveTextContent('Bienvenue');
    expect(title).toBeDisabled();
    fireEvent.click(within(panel).getByRole('button', { name: 'Annuler' }));
    expect(title).toBeEnabled();
    expect(title).toHaveValue('Ma sélection');
    expect(sendListByEmail).toHaveBeenCalledTimes(1);
    expect(updateList).not.toHaveBeenCalled();
  });
});

describe('ListComposeView — aperçu email et langue d’envoi', () => {
  const shown = (container: HTMLElement) => container.querySelector('[data-testid="oti-template"]');
  // « E-mail » : le courriel réel de l'aperçu, construit comme celui de l'envoi.
  const emailShown = () => {
    const doc = new DOMParser().parseFromString(screen.getByTitle('Aperçu de l’e-mail').getAttribute('srcdoc') ?? '', 'text/html');
    return { lang: doc.documentElement.lang, name: doc.title, text: doc.body.textContent ?? '' };
  };
  beforeEach(() => {
    jest.clearAllMocks();
    useSessionStore.setState({ authAuthority: { userId: 'user-1', epoch: 1, hydrated: true }, status: 'ready', userId: 'user-1', orgId: 'ORG1', role: 'tourism_agent', demoMode: false });
    jest.mocked(useServiceAvailability).mockReturnValue({ translation: false, imageAnalysis: false, email: true });
    jest.mocked(sendListByEmail).mockResolvedValue({ trackingUpdated: true });
  });
  afterEach(() => { jest.restoreAllMocks(); });

  it('switches from a web preview with empty EN fields to the actual fallback text before prompting', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ lang: 'en', name: 'Ma sélection', nameEn: null, introFr: 'Bonjour à vous', introEn: null }));
    const prompt = jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');
    const { container } = renderView();
    await screen.findByLabelText('Nom de la liste');
    fireEvent.click(screen.getByRole('button', { name: 'Page web' }));
    expect(shown(container)).toHaveAttribute('data-intro', '');
    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    expect(prompt).not.toHaveBeenCalled();
    expect(sendListByEmail).not.toHaveBeenCalled();
    expect(emailShown().text).toContain('Bonjour à vous');
    expect(screen.getByText('Texte envoyé à défaut de traduction')).toBeInTheDocument();
  });
  it('EN list by default: the e-mail preview uses the FR title and introduction fallbacks of the witness, and sends without an extra step', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ lang: 'en', name: 'Ma sélection', nameEn: null, introFr: 'Bonjour à vous', introEn: null }));
    const prompt = jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');
    renderView();
    expect(await screen.findByLabelText('Nom de la liste')).toHaveValue('');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Aperçu en anglais' })).toHaveAttribute('aria-pressed', 'true'));
    expect(emailShown()).toMatchObject({ lang: 'en', name: 'Ma sélection' });
    expect(emailShown().text).toContain('Bonjour à vous');

    fireEvent.click(screen.getByRole('button', { name: /^envoyer$/i }));
    expect(prompt).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    expect(jest.mocked(sendListByEmail).mock.calls[0][2]).toMatchObject({
      reviewed: { lang: 'en', name: 'Ma sélection', intro: 'Bonjour à vous' },
    });
    expect(screen.queryByText(/la langue d’envoi de cette liste/)).not.toBeInTheDocument();
  });

  it('EN list: an English title and introduction typed locally replace the fallbacks in the e-mail preview', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ lang: 'en', name: 'Ma sélection', nameEn: null, introFr: 'Bonjour à vous', introEn: null }));
    renderView();
    fireEvent.change(await screen.findByLabelText('Nom de la liste'), { target: { value: 'My selection' } });
    fireEvent.change(screen.getByLabelText("Mot d'introduction"), { target: { value: 'Welcome' } });
    expect(emailShown().name).toBe('My selection');
    expect(emailShown().text).toContain('Welcome');
  });

  it('a preview in the other language: Envoyer first restores the sending language and asks for a review, then sends on the next click', async () => {
    jest.mocked(getList).mockResolvedValue(baseDetail({ name: 'Ma sélection', nameEn: '', introFr: 'Bonjour à vous', introEn: null }));
    jest.mocked(updateList).mockResolvedValue(baseDetail({ name: 'Ma sélection', nameEn: '', introFr: 'Brouillon FR', introEn: null }));
    const prompt = jest.spyOn(window, 'prompt').mockReturnValue('voyageur@example.com');
    renderView();
    const intro = await screen.findByLabelText("Mot d'introduction");
    fireEvent.change(intro, { target: { value: 'Brouillon FR' } });

    fireEvent.click(screen.getByRole('button', { name: 'Aperçu en anglais' }));
    // Same EN → FR fallbacks as the sender, even for an empty EN title.
    expect(emailShown()).toMatchObject({ lang: 'en', name: 'Ma sélection' });
    expect(emailShown().text).toContain('Bonjour à vous');

    const send = screen.getByRole('button', { name: /^envoyer$/i });
    fireEvent.click(send);
    expect(prompt).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Aperçu affiché en français, la langue d’envoi de cette liste. Relisez-le, puis cliquez sur « Envoyer » pour l’envoyer. Rien n’a été envoyé.',
    );
    // Audit 3.10 : une consigne de relecture n'est pas un avertissement ambre.
    expect(screen.getByRole('status')).not.toHaveClass('bg-warn-bg');
    expect(screen.getByRole('button', { name: 'Aperçu en français' })).toHaveAttribute('aria-pressed', 'true');
    expect(emailShown().lang).toBe('fr');
    expect(emailShown().text).toContain('Brouillon FR');
    // Neither the saved language nor the local draft changed.
    expect(screen.getByRole('button', { name: 'Éditer en français' })).toHaveAttribute('aria-pressed', 'true');
    expect(intro).toHaveValue('Brouillon FR');
    expect(send).toBeEnabled();
    await act(async () => { await Promise.resolve(); });
    expect(updateList).not.toHaveBeenCalled();
    expect(sendListByEmail).not.toHaveBeenCalled();

    fireEvent.click(send);
    expect(prompt).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sendListByEmail).toHaveBeenCalledTimes(1));
    expect(jest.mocked(sendListByEmail).mock.calls[0][2]).toMatchObject({
      reviewed: { lang: 'fr', name: 'Ma sélection', intro: 'Brouillon FR' },
    });
  });
});
