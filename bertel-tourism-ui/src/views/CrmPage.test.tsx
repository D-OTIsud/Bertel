import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CrmPage from './CrmPage';
import { rememberEditorOrigin } from '../features/object-editor/editor-origin';
import * as crm from '../services/crm';
import type { ActorCrmSnapshot } from '../services/crm';
import { mockCrmDirectory, mockCrmTasks, mockCrmTimeline } from '../data/mock';
import { crmQueryKeys } from '../lib/crm-query-keys';
import { useCrmSearchStore } from '../store/crm-search-store';

jest.mock('../services/crm');
jest.mock('../hooks/usePresenceRoom', () => ({
  usePresenceRoom: () => ({ peers: [], typingUsers: [], announceTyping: jest.fn() }),
}));
// 18a — le kanban route désormais vers /moderation (puce « Vérification de fiche »), donc
// il appelle useRouter, qui exige un App Router monté.
const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const crmMock = crm as jest.Mocked<typeof crm>;

const actorSnapshot: ActorCrmSnapshot = {
  actor: { id: 'actor-1', displayName: 'Mme Marie Hoarau', gender: 'Mme', firstName: 'Marie', lastName: 'Hoarau', photoUrl: null },
  objects: [
    { objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', objectType: 'HOT', roleCode: 'manager', roleName: 'Gérante', isPrimary: true },
  ],
  channels: [],
  interactions: [
    {
      id: 'i1', actorId: 'actor-1', objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', interactionType: 'call',
      direction: 'outbound', status: 'resolved', subject: 'Appel tarifs', body: 'Tarifs validés.',
      occurredAt: '2026-06-04T10:00:00Z', actorName: null, topicCode: null, topicName: null,
      sentimentCode: 'positif', sentimentName: 'Positif', ownerName: 'Florence', source: 'bertel_ui',
      interlocutorEmail: null, resolvedAt: null, replies: [],
    },
  ],
  topics: [],
};

function renderPage(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <CrmPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.removeItem('bertel-crm-nav-v2');
  crmMock.listCrmDirectory.mockResolvedValue(mockCrmDirectory);
  crmMock.listCrmTasks.mockResolvedValue(mockCrmTasks);
  crmMock.listCrmTimeline.mockResolvedValue(mockCrmTimeline);
  crmMock.listActorCrm.mockResolvedValue(actorSnapshot);
  crmMock.listObjectCrm.mockResolvedValue({ interactions: [], topics: [], actors: [], tasks: [] });
  crmMock.listDemandTopics.mockResolvedValue([{ code: 'demande_de_visite', name: 'Demande de visite' }]);
  crmMock.userCanWriteCrmNotes.mockResolvedValue(true);
  crmMock.saveCrmTask.mockResolvedValue('task-1');
  crmMock.saveCrmInteraction.mockResolvedValue('interaction-1');
});

describe('CrmPage (§61 — shell acteur-centré)', () => {
  it('onglet par défaut = annuaire des acteurs (données réelles list_crm_directory)', async () => {
    renderPage();
    expect(await screen.findByText('Mme Marie Hoarau')).toBeInTheDocument();
    expect(screen.getByText('Acteurs suivis')).toBeInTheDocument();
    // Les 3 onglets sont rendus.
    expect(screen.getByRole('button', { name: /tâches & relances/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Timeline' })).toBeInTheDocument();
  });

  it('annonce la lecture seule après confirmation et désactive la création', async () => {
    let finish!: (allowed: boolean) => void;
    crmMock.userCanWriteCrmNotes.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderPage();

    const table = await screen.findByRole('table', { name: 'Annuaire des acteurs' });
    expect(within(table).getByRole('columnheader', { name: 'Dernière interaction' })).toBeVisible();
    expect(within(table).getByRole('button', { name: 'Mme Marie Hoarau' })).toBeVisible();
    const createActor = screen.getByRole('button', { name: 'Nouvel acteur' });
    expect(createActor).toBeDisabled();
    expect(document.querySelector('.crm-readonly-pill')).toBeNull();

    act(() => finish(false));
    await waitFor(() => expect(document.querySelector('.crm-readonly-pill')).toBeVisible());
    expect(createActor).toBeDisabled();
  });

  it('garde la création désactivée sans annoncer la lecture seule si la requête échoue', async () => {
    crmMock.userCanWriteCrmNotes.mockRejectedValue(new Error('permission indisponible'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);

    await waitFor(() => expect(client.getQueryState(crmQueryKeys.canWrite)?.status).toBe('error'));
    await screen.findByRole('table', { name: 'Annuaire des acteurs' });
    expect(screen.getByRole('button', { name: 'Nouvel acteur' })).toBeDisabled();
    expect(document.querySelector('.crm-readonly-pill')).toBeNull();
  });

  it('drill-in : ligne annuaire → fiche acteur → vue établissement → retours', async () => {
    renderPage();
    // Ligne annuaire de l'acteur-1 (cohérent avec le mock list_actor_crm).
    fireEvent.click(await screen.findByText('Mme Marie Hoarau'));
    expect(await screen.findByText('Appel tarifs')).toBeInTheDocument();
    // Drill-in établissement depuis la carte du rail.
    const rail = screen.getByRole('group', { name: /établissements & rôles/i });
    fireEvent.click(within(rail).getByRole('button', { name: /hotel basalte & lagon/i }));
    expect(await screen.findByRole('link', { name: /ouvrir dans l.éditeur/i })).toHaveAttribute('href', '/objects/obj-1/edit');
    // Retour vue établissement → fiche acteur d'origine (nom résolu par l'annuaire).
    fireEvent.click(screen.getByRole('button', { name: 'Mme Marie Hoarau' }));
    expect(await screen.findByText('Appel tarifs')).toBeInTheDocument();
    // Retour fiche → annuaire.
    fireEvent.click(screen.getByRole('button', { name: /annuaire des acteurs/i }));
    expect(await screen.findByText('Acteurs suivis')).toBeInTheDocument();
  });

  it('vue établissement ouverte depuis un onglet : le libellé du retour nomme cet onglet', async () => {
    renderPage();
    await screen.findByText('Mme Marie Hoarau');
    fireEvent.click(screen.getByRole('button', { name: /tâches & relances/i }));
    await screen.findByText('Rappeler le directeur');
    // Drill-in établissement depuis la ligne de tâche (pas de fiche acteur d'origine).
    fireEvent.click(screen.getByRole('button', { name: /hotel basalte & lagon/i }));
    await screen.findByRole('link', { name: /ouvrir dans l.éditeur/i });
    // Le retour est libellé d'après l'onglet d'origine, pas « Annuaire des acteurs ».
    expect(screen.getByRole('button', { name: 'Tâches & relances' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Annuaire des acteurs' })).not.toBeInTheDocument();
  });

  it('persiste la navigation dans localStorage bertel-crm-nav-v2 et la restaure', async () => {
    renderPage();
    await screen.findByText('Mme Marie Hoarau');
    fireEvent.click(screen.getByRole('button', { name: /tâches & relances/i }));
    await screen.findByText('Rappeler le directeur');
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem('bertel-crm-nav-v2') ?? '{}')).toMatchObject({ view: 'taches' }),
    );
  });

  it('restaure une vue persistée (timeline) au chargement', async () => {
    localStorage.setItem('bertel-crm-nav-v2', JSON.stringify({ view: 'timeline' }));
    renderPage();
    expect(await screen.findByText('Appel de suivi')).toBeInTheDocument();
  });

  // ── Assertions verrouillées par revue (§61) — conservées sur le nouveau shell ──

  it('persiste un move kanban via saveCrmTask (vue tâches)', async () => {
    renderPage();
    await screen.findByText('Mme Marie Hoarau');
    fireEvent.click(screen.getByRole('button', { name: /tâches & relances/i }));
    await screen.findByText('Rappeler le directeur');
    fireEvent.click(screen.getByRole('button', { name: 'Avancer « Rappeler le directeur »' }));
    await waitFor(() => expect(crmMock.saveCrmTask).toHaveBeenCalledWith({ id: 'task-1', status: 'in_progress' }));
  });

  it('affiche une erreur quand l écriture échoue (pas d échec silencieux)', async () => {
    crmMock.saveCrmTask.mockRejectedValue(new Error('refus RLS'));
    renderPage();
    await screen.findByText('Mme Marie Hoarau');
    fireEvent.click(screen.getByRole('button', { name: /tâches & relances/i }));
    await screen.findByText('Rappeler le directeur');
    fireEvent.click(screen.getByRole('button', { name: 'Avancer « Rappeler le directeur »' }));
    expect(await screen.findByText(/refus RLS/)).toBeInTheDocument();
  });

  it.each([
    [/^Acteurs/, /chargement de l.annuaire/i],
    [/^Tâches & relances/, /chargement des tâches/i],
    [/^Timeline$/, /chargement de la timeline/i],
  ])('conserve le squelette pendant la restauration du cache (%s)', (tab, loadingLabel) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <IsRestoringProvider value><CrmPage /></IsRestoringProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: tab }));
    expect(screen.getByRole('status', { name: loadingLabel })).toHaveAttribute('aria-busy', 'true');
  });

  it.each([true, false])('attend la permission pendant la restauration du cache (écriture=%s)', async (canWrite) => {
    crmMock.userCanWriteCrmNotes.mockResolvedValue(canWrite);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = (isRestoring: boolean) => (
      <QueryClientProvider client={client}>
        <IsRestoringProvider value={isRestoring}><CrmPage /></IsRestoringProvider>
      </QueryClientProvider>
    );
    const { container, rerender } = render(view(true));
    expect(client.getQueryState(crmQueryKeys.canWrite)).toMatchObject({ status: 'pending', fetchStatus: 'idle' });
    expect(crmMock.userCanWriteCrmNotes).not.toHaveBeenCalled();
    expect(container.querySelector('.crm-readonly-pill')).toBeNull();

    rerender(view(false));
    fireEvent.click(screen.getByRole('button', { name: /tâches & relances/i }));
    const create = await screen.findByRole('button', { name: 'Nouvelle tâche' });
    await waitFor(() => {
      expect(client.getQueryData(crmQueryKeys.canWrite)).toBe(canWrite);
      if (canWrite) {
        expect(container.querySelector('.crm-readonly-pill')).toBeNull();
        expect(create).toBeEnabled();
      } else {
        expect(container.querySelector('.crm-readonly-pill')).toHaveTextContent(/lecture seule/i);
        expect(create).toBeDisabled();
      }
    });
  });

  it('désactive l écriture avec raison sans write_crm_notes (no-write-trap)', async () => {
    crmMock.userCanWriteCrmNotes.mockResolvedValue(false);
    renderPage();
    await screen.findByText('Mme Marie Hoarau');
    expect(screen.getAllByText(/lecture seule/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /tâches & relances/i }));
    await screen.findByText('Rappeler le directeur');
    expect(screen.getByRole('button', { name: 'Avancer « Rappeler le directeur »' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /nouvelle tâche/i })).toBeDisabled();
  });

  it('ne rend plus le bouton démo « Simuler une note »', async () => {
    renderPage();
    await screen.findByText('Mme Marie Hoarau');
    expect(screen.queryByText('Simuler une note')).not.toBeInTheDocument();
  });

  it('timeline : « Charger plus » si has_more, et objectName null → « Général »', async () => {
    crmMock.listCrmTimeline.mockResolvedValue({
      items: [
        ...mockCrmTimeline.items,
        {
          id: 'evt-general', actorId: 'actor-1', objectId: null, objectName: null, interactionType: 'note',
          direction: 'internal', status: 'resolved', subject: 'Note acteur seul', body: null,
          occurredAt: '2026-06-10T08:00:00Z', actorName: 'Mme Marie Hoarau', topicCode: null,
          topicName: null, sentimentCode: null, sentimentName: null, ownerName: 'Florence', source: 'bertel_ui',
          interlocutorEmail: null, resolvedAt: null, replies: [],
        },
      ],
      hasMore: true,
    });
    localStorage.setItem('bertel-crm-nav-v2', JSON.stringify({ view: 'timeline' }));
    renderPage();
    expect(await screen.findByText('Appel de suivi')).toBeInTheDocument();
    expect(screen.getByText('Note acteur seul')).toBeInTheDocument();
    expect(screen.getByText('Général')).toBeInTheDocument(); // contexte null
    expect(screen.getByText('Mme Marie Hoarau')).toBeInTheDocument(); // QUI par carte
    expect(screen.getByRole('button', { name: /charger plus/i })).toBeInTheDocument();
  });

  it('garde la timeline rendue pendant « Charger plus » (pas de collapse)', async () => {
    crmMock.listCrmTimeline.mockResolvedValue({ ...mockCrmTimeline, hasMore: true });
    localStorage.setItem('bertel-crm-nav-v2', JSON.stringify({ view: 'timeline' }));
    renderPage();
    await screen.findByText('Appel de suivi');
    crmMock.listCrmTimeline.mockReturnValue(new Promise<never>(() => {})); // page 2 jamais résolue
    fireEvent.click(screen.getByRole('button', { name: /charger plus/i }));
    expect(screen.getByText('Appel de suivi')).toBeInTheDocument(); // liste toujours là
    expect(screen.queryByText(/chargement de la timeline/i)).not.toBeInTheDocument();
  });
});

describe('deep-link ?tab= (hub personnel)', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('?tab=taches prime sur le nav persisté (annuaire) et ouvre Tâches & relances', async () => {
    localStorage.setItem('bertel-crm-nav-v2', JSON.stringify({ view: 'annuaire' }));
    window.history.replaceState(null, '', '/crm?tab=taches');
    renderPage();
    // Carte kanban du mock ⇒ la vue Tâches est bien rendue.
    expect(await screen.findByText('Rappeler le directeur')).toBeInTheDocument();
  });

  it('?tab= invalide → comportement actuel (annuaire par défaut)', async () => {
    window.history.replaceState(null, '', '/crm?tab=nimporte');
    renderPage();
    expect(await screen.findByText('Acteurs suivis')).toBeInTheDocument();
  });

  it('retrouve l’établissement, puis son acteur, malgré le lien profond et une autre sélection d’onglet', async () => {
    window.history.replaceState(null, '', '/crm?acteur=actor-1');
    useCrmSearchStore.setState({ search: 'ho' });
    rememberEditorOrigin('obj-1', { view: 'annuaire', originActorId: 'actor-1' });
    localStorage.setItem('bertel-crm-nav-v2', JSON.stringify({ view: 'timeline', actorId: 'actor-2' }));
    renderPage();
    await screen.findByText(/vue CRM de l’établissement|vue CRM de l'établissement/i);
    expect(crmMock.listObjectCrm).toHaveBeenCalledWith('obj-1');
    expect(crmMock.listActorCrm).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Mme Marie Hoarau' }));
    await screen.findByText('Appel tarifs');
    act(() => useCrmSearchStore.getState().setSearch('payet'));
    expect(await screen.findByText('Acteurs suivis')).toBeInTheDocument();
    act(() => useCrmSearchStore.getState().setSearch(''));
  });

  it('?acteur= ouvre directement la fiche de cet acteur', async () => {
    window.history.replaceState(null, '', '/crm?acteur=actor-1');
    renderPage();
    // « Appel tarifs » est l'interaction du mock actorSnapshot : elle n'est rendue QUE par
    // la fiche acteur. Ne pas asserter sur « Mme Marie Hoarau » — ce nom est aussi une ligne
    // de l'annuaire, donc il ne distingue pas les deux vues.
    expect(await screen.findByText('Appel tarifs')).toBeInTheDocument();
    expect(crmMock.listActorCrm).toHaveBeenCalledWith('actor-1');
  });

  it('?acteur= prime sur ?tab= (intention la plus précise) et sur le nav persisté', async () => {
    localStorage.setItem('bertel-crm-nav-v2', JSON.stringify({ view: 'timeline' }));
    window.history.replaceState(null, '', '/crm?tab=taches&acteur=actor-1');
    renderPage();
    // La fiche acteur (?acteur=) est bien affichée...
    expect(await screen.findByText('Appel tarifs')).toBeInTheDocument();
    // ...et ni la vue Tâches (?tab=taches) ni la vue Timeline (nav persisté) ne le sont :
    // la victoire de ?acteur= porte sur les DEUX sources concurrentes à la fois.
    expect(screen.queryByText('Rappeler le directeur')).not.toBeInTheDocument();
    expect(screen.queryByText('Appel de suivi')).not.toBeInTheDocument();
  });

  it('?acteur= vide → aucune fiche acteur, repli sur le comportement actuel', async () => {
    window.history.replaceState(null, '', '/crm?acteur=');
    renderPage();
    expect(await screen.findByText('Acteurs suivis')).toBeInTheDocument();
    expect(crmMock.listActorCrm).not.toHaveBeenCalled();
  });
});

// Portée de la recherche du header (PO 2026-07-27) : elle ne concerne que l'annuaire, donc
// taper depuis un autre onglet ou un drill-in y ramène — mais seulement quand le terme est
// réellement appliqué (2 caractères), sinon on éjecterait l'utilisateur pour rien.
describe('CrmPage — portée de la recherche du header', () => {
  beforeEach(() => {
    useCrmSearchStore.setState({ search: '' });
    window.history.replaceState(null, '', '/crm');
  });

  it('1 caractère depuis Tâches : on RESTE sur Tâches (aucune recherche appliquée)', async () => {
    window.history.replaceState(null, '', '/crm?tab=taches');
    renderPage();
    await screen.findByText('Rappeler le directeur');

    act(() => useCrmSearchStore.getState().setSearch('h'));

    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(screen.getByText('Rappeler le directeur')).toBeInTheDocument();
  });

  it('2 caractères depuis Tâches : retour à l onglet Acteurs', async () => {
    window.history.replaceState(null, '', '/crm?tab=taches');
    renderPage();
    await screen.findByText('Rappeler le directeur');

    act(() => useCrmSearchStore.getState().setSearch('ho'));

    expect(await screen.findByText('Acteurs suivis')).toBeInTheDocument();
  });

  it('depuis une fiche acteur (drill-in) : la recherche ramène à l annuaire', async () => {
    renderPage();
    fireEvent.click(await screen.findByText('Mme Marie Hoarau'));
    await screen.findByText('Appel tarifs');

    act(() => useCrmSearchStore.getState().setSearch('payet'));

    expect(await screen.findByText('Acteurs suivis')).toBeInTheDocument();
  });
});
