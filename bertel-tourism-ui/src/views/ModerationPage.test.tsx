import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ModerationPage } from './ModerationPage';
import * as rpc from '../services/rpc';
import { getObjectWorkspacePermissions, type ObjectWorkspacePermissions } from '../services/object-workspace';
import { useSessionStore } from '../store/session-store';
import { moderationReturnHref, moderationVisit } from '../features/moderation/moderation-visit';
import type { PendingChangeItem } from '../types/domain';

jest.mock('../services/rpc');
jest.mock('../services/object-workspace', () => ({ getObjectWorkspacePermissions: jest.fn() }));
jest.mock('../features/portal/PortalPhotoReview',()=>({PortalPhotoReview:()=> <div>Aperçu privé des photos</div>}));
const mock = rpc as jest.Mocked<typeof rpc>;

// 18a/D9 — la page lit `?object=` (Task 19 y enverra l'agent depuis le kanban CRM).
let searchParams = new URLSearchParams();
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useSearchParams: () => searchParams,
  useRouter: () => ({ push: mockPush }),
}));

const ITEM: PendingChangeItem = {
  id: 'pc-1',
  objectId: 'HOTRUN0000000001',
  objectName: 'Hôtel Basalte',
  author: 'Jean Martin',
  field: 'lieu_dit',
  before: 'Bras-Long',
  after: 'Bras Long',
  submittedAt: '2026-03-12T14:30:00Z',
  status: 'pending',
  targetTable: 'object',
  action: 'update',
  // La file réelle émet TOUJOURS manual_apply (§7.3) : une ligne à report automatique le dit.
  manualApply: false,
};

// 18a/D9 — deux lignes du MÊME envoi partenaire : une à reporter à la main, une automatique.
const SUB_ITEMS: PendingChangeItem[] = [
  {
    ...ITEM,
    id: 'pc-a',
    submissionId: 'sub-1',
    submissionNote: 'Tarifs à jour',
    actorLabel: 'Marie Payet',
    manualApply: true,
    field: 'Contacts',
  },
  {
    ...ITEM,
    id: 'pc-b',
    submissionId: 'sub-1',
    submissionNote: 'Tarifs à jour',
    actorLabel: 'Marie Payet',
    manualApply: false,
    field: 'Horaires',
  },
];

// Un envoi 100 % AUTOMATIQUE : rien à certifier, donc aucune case — le seul cas où le geste
// groupé part avec `p_include_manual = false`.
const AUTO_ITEMS: PendingChangeItem[] = [
  { ...ITEM, id: 'pc-x', submissionId: 'sub-2', actorLabel: 'Luc Ah-Nieme', manualApply: false, field: 'Horaires' },
  { ...ITEM, id: 'pc-y', submissionId: 'sub-2', actorLabel: 'Luc Ah-Nieme', manualApply: false, field: 'Tarifs' },
];

const APPROVAL_OK = {
  appliedCount: 1,
  approvedManualCount: 1,
  skippedManualCount: 0,
  submissionStatus: 'approved',
};

function renderPage(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <ModerationPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  searchParams = new URLSearchParams();
  mock.listPendingChanges.mockResolvedValue([ITEM]);
  mock.approvePendingChange.mockResolvedValue(undefined);
  mock.rejectPendingChange.mockResolvedValue(undefined);
  mock.approveFicheSubmission.mockResolvedValue(APPROVAL_OK);
  mock.rejectFicheSubmission.mockResolvedValue(undefined);
});

describe('ModerationPage (P2.1)', () => {
  it('publie les nouveaux dépôts par le serveur avant l’approbation de l’envoi',async()=>{
    mock.listPendingChanges.mockResolvedValue([{...AUTO_ITEMS[0],targetTable:'media',field:'Vos photos'}]);
    renderPage();
    expect(await screen.findByText('Aperçu privé des photos')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:/Tout approuver/}));
    const dialog=await screen.findByRole('dialog',{name:/Approuver l’envoi/});
    fireEvent.click(within(dialog).getByRole('button',{name:/^Approuver$/}));
    await waitFor(()=>expect(mock.approveFicheSubmission).toHaveBeenCalledWith('sub-2',null,false,true));
  });
  it('renders the pending suggestion (before / after / object / author)', async () => {
    renderPage();
    expect(await screen.findByText('Bras-Long')).toBeInTheDocument();
    expect(screen.getByText('Bras Long')).toBeInTheDocument();
    expect(screen.getByText(/Hôtel Basalte/)).toBeInTheDocument();
    expect(screen.getByText(/Jean Martin/)).toBeInTheDocument();
  });

  it('shows an honest empty state when there is nothing to moderate', async () => {
    mock.listPendingChanges.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('Aucune suggestion à modérer')).toBeInTheDocument();
    expect(screen.queryByText('Bientôt')).not.toBeInTheDocument();
  });

  it('reloads a cached empty queue when the moderation page opens', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
    client.setQueryData(['pending-changes', 'pending', null], []);

    renderPage(client);

    expect(await screen.findByText('Bras-Long')).toBeInTheDocument();
    expect(mock.listPendingChanges).toHaveBeenCalledWith('pending', null);
  });

  it('lets the moderator refresh an empty queue after another user submits', async () => {
    mock.listPendingChanges.mockResolvedValueOnce([]).mockResolvedValueOnce([ITEM]);
    renderPage();
    await screen.findByText('Aucune suggestion à modérer');

    fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }));

    expect(await screen.findByText('Bras-Long')).toBeInTheDocument();
    expect(screen.queryByText('Aucune suggestion à modérer')).not.toBeInTheDocument();
  });

  it('shows load failures instead of reporting that there are no suggestions', async () => {
    mock.listPendingChanges.mockRejectedValue(new Error('File de modération indisponible.'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Modération indisponible');
    expect(screen.queryByText('Aucune suggestion à modérer')).not.toBeInTheDocument();
  });

  it('D6 : approuver passe par une confirmation nommant fiche + champ, puis applique', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /^Approuver$/i }));
    // Confirmation ouverte, RPC pas encore appelé (plus de fire-and-forget).
    const dialog = await screen.findByRole('dialog', { name: 'Approuver la suggestion' });
    expect(mock.approvePendingChange).not.toHaveBeenCalled();
    expect(dialog).toHaveTextContent(/Hôtel Basalte/);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Approuver' }));
    // 18a/D9 : le 3e argument est TOUJOURS transmis. `false` ici = « la machine applique,
    // personne n'atteste » — c'est un fait envoyé, pas un défaut subi.
    await waitFor(() => expect(mock.approvePendingChange).toHaveBeenCalledWith('pc-1', null, false));
  });

  it('rejecting requires a non-empty note (modal) before calling rejectPendingChange', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Rejeter/i }));
    // Modal open: confirm button present, but submitting empty must NOT call the RPC.
    const confirm = await screen.findByRole('button', { name: /Confirmer le refus|Rejeter la suggestion/i });
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/obligatoire/i));
    expect(mock.rejectPendingChange).not.toHaveBeenCalled();

    // With a note → calls the RPC.
    fireEvent.change(screen.getByLabelText(/Motif du refus/i), { target: { value: 'Donnée erronée' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(mock.rejectPendingChange).toHaveBeenCalledWith('pc-1', 'Donnée erronée'));
  });

  it('changing the status filter re-queries with the new status', async () => {
    renderPage();
    await screen.findByText('Bras-Long');
    fireEvent.change(screen.getByLabelText(/Statut/i), { target: { value: 'applied' } });
    await waitFor(() => expect(mock.listPendingChanges).toHaveBeenCalledWith('applied', null));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 18a/D9 — vue groupée par envoi + attestation du report manuel.
describe('ModerationPage — D9 : attestation du report manuel', () => {
  // FAIT VÉRIFIÉ n°1 : la §7 est le PREMIER producteur de pending_change.status='approved'
  // (aucun autre .sql ne l'écrit). Sans cette option, une ligne attestée quitte « En attente »
  // et n'apparaît sous AUCUN autre filtre — et approve/reject lèvent 22023 sur une ligne non
  // pending : plus aucun chemin de retour pour relire ce qu'on a signé.
  it('D9 : le statut « approved » est SÉLECTIONNABLE, sinon les lignes attestées disparaissent', async () => {
    renderPage();
    await screen.findByText('Bras-Long');
    const select = screen.getByLabelText(/Statut/i) as HTMLSelectElement;
    expect(within(select).getByRole('option', { name: /report manuel/i })).toHaveValue('approved');
    fireEvent.change(select, { target: { value: 'approved' } });
    await waitFor(() => expect(mock.listPendingChanges).toHaveBeenCalledWith('approved', null));
  });

  // Relisible ne suffit pas : le filtre n'a de sens que si la ligne dit QUI a signé et QUAND.
  // `reviewer_label` est déjà émis par le RPC — ne pas l'afficher, c'était laisser une
  // attestation nominative anonyme à l'écran, et un statut brut en anglais à traduire.
  it('D9 : une ligne attestée est IMPUTABLE (statut en français, signataire, date, motif)', async () => {
    mock.listPendingChanges.mockResolvedValue([
      {
        ...SUB_ITEMS[0],
        status: 'approved',
        reviewerLabel: 'Claire Robert',
        reviewedAt: '2026-03-13T09:00:00Z',
        reviewNote: 'Reporté dans la fiche',
      },
    ]);
    renderPage();
    expect(await screen.findByText(/Validée sur attestation \(report manuel\)/)).toBeInTheDocument();
    expect(screen.getByText(/Validée par Claire Robert le 2026-03-13/)).toBeInTheDocument();
    expect(screen.getByText(/Motif : Reporté dans la fiche/)).toBeInTheDocument();
    // Le statut brut du serveur ne doit plus atteindre l'écran.
    expect(screen.queryByText(/· approved/)).not.toBeInTheDocument();
  });

  // FAIT VÉRIFIÉ n°3 : sans `objectFilter` dans la queryKey, React Query re-sert le cache de
  // l'objet précédent — la navigation Next entre ?object=A et ?object=B ne remonte pas le
  // composant, et l'agent tranche la ligne d'un AUTRE partenaire en croyant traiter la sienne.
  it('D9 : ?object= filtre la file, et changer d’objet re-interroge (queryKey)', async () => {
    searchParams = new URLSearchParams('object=OBJ-A');
    // staleTime infini : si la queryKey ignorait l'objet, le cache serait re-servi tel quel
    // et le second rendu n'appellerait RIEN. C'est exactement la panne qu'on veut voir tomber.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const view = renderPage(client);
    await waitFor(() => expect(mock.listPendingChanges).toHaveBeenCalledWith('pending', 'OBJ-A'));

    searchParams = new URLSearchParams('object=OBJ-B');
    view.rerender(
      <QueryClientProvider client={client}>
        <ModerationPage />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mock.listPendingChanges).toHaveBeenCalledWith('pending', 'OBJ-B'));
  });

  it('D9 : une file filtrée sur une fiche le DIT (sinon elle se lit comme la file entière)', async () => {
    searchParams = new URLSearchParams('object=OBJ-A');
    renderPage();
    expect(await screen.findByRole('link', { name: /toute la file/i })).toBeInTheDocument();
  });

  it('D9 : groupe par envoi avec Tout approuver / Tout rejeter', async () => {
    mock.listPendingChanges.mockResolvedValue(SUB_ITEMS);
    renderPage();
    expect(await screen.findByText(/Marie Payet/)).toBeInTheDocument();
    expect(screen.getByText(/Tarifs à jour/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tout approuver/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tout rejeter/ })).toBeInTheDocument();
    // Audit 3.8 : on lit les changements avant de pouvoir tout approuver.
    const cards = screen.getAllByRole('article');
    const approveAll = screen.getByRole('button', { name: /Tout approuver/ });
    expect(cards[cards.length - 1].compareDocumentPosition(approveAll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // L'ordre du serveur est `submitted_at DESC`. Rendre TOUS les envois puis TOUTES les lignes
  // isolées ferait passer une proposition interne du jour SOUS un envoi partenaire plus ancien :
  // la file affichée ne serait plus celle qui a été demandée.
  it('D9 : envois et propositions internes restent INTERCALÉS dans l’ordre du serveur', async () => {
    mock.listPendingChanges.mockResolvedValue([
      { ...ITEM, id: 'pc-i1', field: 'Interne récent' },
      { ...SUB_ITEMS[0], id: 'pc-s1', field: 'Envoi milieu' },
      { ...ITEM, id: 'pc-i2', field: 'Interne ancien' },
    ]);
    renderPage();
    await screen.findByText(/Interne récent/);
    const cards = screen.getAllByRole('article');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveAccessibleName('Hôtel Basalte Interne récent');
    expect(cards[1]).toHaveAccessibleName('Hôtel Basalte Envoi milieu');
    expect(cards[2]).toHaveAccessibleName('Hôtel Basalte Interne ancien');
  });

  // Le SEUL cas où « Tout approuver » ne certifie rien : aucune rubrique manuelle, donc
  // aucune case — `p_include_manual` part à false parce qu'il n'y a rien à inclure.
  it('D9 : un envoi tout-automatique s’approuve sans certification', async () => {
    mock.listPendingChanges.mockResolvedValue(AUTO_ITEMS);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tout approuver/ }));
    const dialog = await screen.findByRole('dialog', { name: /Approuver l’envoi/ });
    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /^Approuver$/ }));
    await waitFor(() => expect(mock.approveFicheSubmission).toHaveBeenCalledWith('sub-2', null, false));
  });

  // Le geste groupé certifie N rubriques d'un clic : sa friction doit égaler celle de
  // l'unitaire. Tant que la case n'était obligatoire que sur un envoi 100 % manuel, un envoi
  // MIXTE se validait en deux clics — sous un message qui poussait justement à cocher.
  it('D9 : sur un envoi MIXTE, la certification groupée est obligatoire et NOMME les rubriques', async () => {
    mock.listPendingChanges.mockResolvedValue(SUB_ITEMS);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tout approuver/ }));
    const dialog = await screen.findByRole('dialog', { name: /Approuver l’envoi/ });
    // On ne signe pas un compteur : la rubrique manuelle est nommée dans la case elle-même.
    const attestation = within(dialog).getByRole('checkbox', { name: /j.ai reporté ces modifications/i });
    expect(attestation).toHaveAccessibleName(/Contacts/);
    expect(attestation).not.toBeChecked();

    // Le geste réflexe ne passe pas, et l'écran RÉAGIT au clic refusé.
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /Certifier et valider/ }));
    // L'assertion qui PORTE : rien n'est parti. Vient ensuite la preuve que l'écran a réagi.
    expect(mock.approveFicheSubmission).not.toHaveBeenCalled();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Cochez la certification/i);

    fireEvent.click(attestation);
    fireEvent.click(within(dialog).getByRole('button', { name: /Certifier et valider/ }));
    await waitFor(() => expect(mock.approveFicheSubmission).toHaveBeenCalledWith('sub-1', null, true));
  });

  // Piège du RPC : si TOUTES les lignes sont manuelles et que l'attestation n'est pas signée,
  // approve_fiche_submission saute tout et rend un succès à 0 ligne. L'agent lirait « approuvé »
  // sur un envoi où rien n'a bougé.
  it('D9 : un envoi 100 % manuel ne s’approuve pas « à vide »', async () => {
    mock.listPendingChanges.mockResolvedValue([SUB_ITEMS[0]]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tout approuver/ }));
    const dialog = await screen.findByRole('dialog', { name: /Approuver l’envoi/ });
    expect(within(dialog).getByText(/rien ne serait validé/i)).toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /Certifier et valider/ }));
    // L'assertion qui PORTE : rien n'est parti. Vient ensuite la preuve que l'écran a réagi.
    expect(mock.approveFicheSubmission).not.toHaveBeenCalled();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Cochez la certification/i);

    fireEvent.click(within(dialog).getByRole('checkbox', { name: /j.ai reporté ces modifications/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Certifier et valider/ }));
    await waitFor(() => expect(mock.approveFicheSubmission).toHaveBeenCalledWith('sub-1', null, true));
  });

  // Le RPC ne traite pas forcément tout ce qu'on lui donne. Sans compte rendu, un « Tout
  // approuver » partiel est indiscernable d'un geste complet : le panneau rétrécit, point.
  it('D9 : après un geste groupé, l’écran DIT ce que le RPC a fait', async () => {
    mock.listPendingChanges.mockResolvedValue(SUB_ITEMS);
    mock.approveFicheSubmission.mockResolvedValue({
      appliedCount: 2,
      approvedManualCount: 4,
      skippedManualCount: 1,
      submissionStatus: 'partial',
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tout approuver/ }));
    const dialog = await screen.findByRole('dialog', { name: /Approuver l’envoi/ });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /j.ai reporté ces modifications/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Certifier et valider/ }));

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent(/2 modifications appliquées automatiquement/i);
    expect(notice).toHaveTextContent(/4 validées sur votre attestation/i);
    expect(notice).toHaveTextContent(/1 laissée en attente/i);
    expect(notice).toHaveTextContent(/L’envoi reste ouvert/i);
  });

  it('D9 : « Tout rejeter » exige un motif avant d’appeler le RPC groupé', async () => {
    mock.listPendingChanges.mockResolvedValue(SUB_ITEMS);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Tout rejeter/ }));
    const confirm = await screen.findByRole('button', { name: /Confirmer le refus/i });
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/obligatoire/i));
    expect(mock.rejectFicheSubmission).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Motif du refus/i), { target: { value: 'Tarifs incohérents' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(mock.rejectFicheSubmission).toHaveBeenCalledWith('sub-1', 'Tarifs incohérents'));
  });

  // LE CŒUR DE D9. Le serveur ne peut PAS vérifier le report ; il ne peut que l'imputer
  // (attested_by/attested_at). L'écran est donc la seule vraie garde : l'attestation doit être
  // une DÉCLARATION cochée, jamais l'effet de bord d'un clic sur « Approuver ».
  it('D9 : approuver une rubrique manuelle exige l’attestation cochée', async () => {
    mock.listPendingChanges.mockResolvedValue([SUB_ITEMS[0]]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /^Approuver$/ }));
    const dialog = await screen.findByRole('dialog', { name: /Approuver la suggestion/ });
    // La modale reprend LE message que le serveur renverra si l'on s'y prend mal (22023).
    expect(dialog).toHaveTextContent(/reportée dans l.éditeur/i);

    const attestation = within(dialog).getByRole('checkbox', { name: /j.ai reporté ces modifications/i });
    expect(attestation).not.toBeChecked();

    // Le geste réflexe ne doit RIEN valider — et l'écran doit RÉAGIR au clic refusé. Le hint,
    // lui, est affiché depuis l'ouverture : le constater ne prouverait aucune réaction.
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /Certifier et valider/ }));
    // L'assertion qui PORTE : rien n'est parti. Vient ensuite la preuve que l'écran a réagi.
    expect(mock.approvePendingChange).not.toHaveBeenCalled();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Cochez la certification/i);

    // Geste conscient : on coche, puis on valide.
    fireEvent.click(attestation);
    fireEvent.click(within(dialog).getByRole('button', { name: /Certifier et valider/ }));
    await waitFor(() => expect(mock.approvePendingChange).toHaveBeenCalledWith('pc-a', null, true));
  });

  // Une attestation qui SURVIT à sa ligne signe la suivante sans qu'on y pense : l'agent
  // rouvre, voit la case déjà cochée, valide. Le geste conscient a disparu, et « validée »
  // recommence à ne rien vouloir dire. Elle repart donc décochée à chaque ouverture.
  it('D9 : l’attestation ne se reporte JAMAIS d’une ligne à la suivante', async () => {
    const second: PendingChangeItem = { ...SUB_ITEMS[0], id: 'pc-c', field: 'Tarifs' };
    mock.listPendingChanges.mockResolvedValue([SUB_ITEMS[0], second]);
    renderPage();
    const approveButtons = await screen.findAllByRole('button', { name: /^Approuver$/ });

    fireEvent.click(approveButtons[0]);
    const first = await screen.findByRole('dialog', { name: /Approuver la suggestion/ });
    fireEvent.click(within(first).getByRole('checkbox', { name: /j.ai reporté ces modifications/i }));
    fireEvent.click(within(first).getByRole('button', { name: /Certifier et valider/ }));
    await waitFor(() => expect(mock.approvePendingChange).toHaveBeenCalledWith('pc-a', null, true));

    // The shared dialog keeps the underlying page inaccessible until its exit transition ends.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Approuver la suggestion/ })).not.toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button', { name: /^Approuver$/ })[1]);
    const next = await screen.findByRole('dialog', { name: /Approuver la suggestion/ });
    expect(within(next).getByRole('checkbox', { name: /j.ai reporté ces modifications/i })).not.toBeChecked();
    fireEvent.click(within(next).getByRole('button', { name: /Certifier et valider/ }));
    // Sans un NOUVEAU geste, la seconde ligne ne part pas — et le refus se voit.
    expect(mock.approvePendingChange).toHaveBeenCalledTimes(1);
    expect(await within(next).findByRole('alert')).toHaveTextContent(/Cochez la certification/i);
  });

  // FAIL-CLOSED (fait vérifié n°2) : les fixtures démo n'expriment pas manual_apply. Un
  // `undefined` traité comme « automatique » rendrait l'approbation en un clic — exactement le
  // trou que D9 ferme. L'inconnu se traite donc comme du manuel.
  it('D9 : un report INCONNU (démo) ne s’approuve pas en un clic', async () => {
    const unknown: PendingChangeItem = { ...ITEM, id: 'pc-demo', manualApply: undefined };
    mock.listPendingChanges.mockResolvedValue([unknown]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /^Approuver$/ }));
    const dialog = await screen.findByRole('dialog', { name: /Approuver la suggestion/ });
    expect(within(dialog).getByRole('checkbox', { name: /j.ai reporté ces modifications/i })).not.toBeChecked();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /Certifier et valider/ }));
    // L'assertion qui PORTE : rien n'est parti. Vient ensuite la preuve que l'écran a réagi.
    expect(mock.approvePendingChange).not.toHaveBeenCalled();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Cochez la certification/i);
  });

  it('D9 : une ligne sans envoi garde l’affichage plat (aucun geste groupé)', async () => {
    renderPage();
    await screen.findByText('Bras-Long');
    expect(screen.queryByRole('button', { name: /Tout approuver/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tout rejeter/ })).not.toBeInTheDocument();
  });
});

describe('Modération · consultation et retour', () => {
  const permissions = jest.mocked(getObjectWorkspacePermissions);
  const objectId = ITEM.objectId!;
  const manual = { ...ITEM, manualApply: true };
  const detail = { id: objectId, type: 'HOT', name: ITEM.objectName, raw: {} };
  const originalCanEdit = useSessionStore.getState().canEditObjects;
  const showModal = HTMLDialogElement.prototype.showModal;
  const close = HTMLDialogElement.prototype.close;

  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
  });

  afterAll(() => {
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;
    useSessionStore.setState({ canEditObjects: originalCanEdit });
  });

  beforeEach(() => {
    mock.listPendingChanges.mockResolvedValue([manual]);
    mock.getObjectResource.mockResolvedValue(detail);
    useSessionStore.setState({ canEditObjects: true });
    permissions.mockResolvedValue({
      generalInfo: { canDirectWrite: true },
      location: { canDirectWrite: true },
    } as ObjectWorkspacePermissions);
  });

  async function openPreview() {
    renderPage();
    fireEvent.click((await screen.findAllByRole('button', { name: /Voir la fiche/ }))[0]);
    return screen.findByRole('dialog');
  }

  it('names the field and the warning before approval, and omits the preview for a missing object ID', async () => {
    mock.listPendingChanges.mockResolvedValue([{ ...manual, objectId: undefined }]);
    renderPage();
    expect(await screen.findByRole('article', { name: /Hôtel Basalte Lieu-dit/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Voir la fiche/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approuver' })).toHaveAccessibleDescription(/Approuver ne modifie pas/);
    expect(mock.getObjectResource).not.toHaveBeenCalled();
  });

  it('limits the preview to the same ID and takes the manual correction to the editor without approval', async () => {
    searchParams.set('object', objectId);
    mock.listPendingChanges.mockResolvedValue([
      manual, { ...ITEM, id: 'pc-2', field: 'description', before: 'Ancien texte' },
      { ...ITEM, id: 'pc-3', objectId: 'OTHER', before: 'Autre fiche' },
    ]);
    const preview = await openPreview();
    const open = await within(preview).findByRole('button', { name: /Ouvrir dans l.éditeur/ });
    expect(preview).toHaveTextContent('Valeurs avant suggestion');
    expect(preview).toHaveTextContent('Ancien texte');
    expect(preview).not.toHaveTextContent('Autre fiche');
    expect(preview).toHaveTextContent('Valeur proposée Bras Long');
    expect(permissions).toHaveBeenCalledWith(objectId);
    fireEvent.click(open);
    expect(mockPush).toHaveBeenCalledWith(`/objects/${objectId}/edit?fromModeration=pc-1&scope=object`);
    expect(mock.approvePendingChange).not.toHaveBeenCalled();
  });

  it.each([false, undefined])('does not offer an editor or request write rights for manualApply=%s', async (manualApply) => {
    mock.listPendingChanges.mockResolvedValue([{ ...ITEM, manualApply }]);
    const preview = await openPreview();
    await within(preview).findByText(/Valeurs avant suggestion/);
    expect(permissions).not.toHaveBeenCalled();
    expect(within(preview).queryByRole('button', { name: /Ouvrir/ })).not.toBeInTheDocument();
    if (manualApply === false) expect(preview).not.toHaveTextContent(/Report automatique non confirmé/);
    else {
      expect(preview).toHaveTextContent(/Report automatique non confirmé/);
      expect(preview).toHaveTextContent(/Explorer/);
      expect(preview).toHaveTextContent('Valeur proposée Bras Long');
    }
    fireEvent.click(within(preview).getByRole('button', { name: /Fermer/ }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('fails closed on a denied read and never asks for edit rights', async () => {
    mock.getObjectResource.mockRejectedValue(new Error('non public'));
    const preview = await openPreview();
    expect(await within(preview).findByRole('alert')).toHaveTextContent('indisponible');
    expect(preview).not.toHaveTextContent('non public');
    expect(preview).not.toHaveTextContent('Bras Long');
    expect(permissions).not.toHaveBeenCalled();
  });

  it.each(['global', 'organisation', 'contributeur', 'rubrique'])('keeps a read-only preview when editing is unavailable (%s)', async (reason) => {
    if (reason === 'global') useSessionStore.setState({ canEditObjects: false });
    if (reason === 'organisation') mock.getObjectResource.mockResolvedValue({ ...detail, type: 'ORG' });
    if (reason === 'contributeur' || reason === 'rubrique') permissions.mockResolvedValue({
      generalInfo: { canDirectWrite: reason !== 'contributeur' },
      location: { canDirectWrite: reason !== 'rubrique' },
    } as ObjectWorkspacePermissions);
    const preview = await openPreview();
    await within(preview).findByText(/L’accès direct à l’éditeur/);
    expect(within(preview).queryByRole('button', { name: /Ouvrir/ })).not.toBeInTheDocument();
    if (reason === 'global' || reason === 'organisation') expect(permissions).not.toHaveBeenCalled();
  });

  it('distinguishes a verification error from denied access and can retry the check', async () => {
    permissions.mockRejectedValueOnce(new Error('offline'));
    const preview = await openPreview();
    expect(await within(preview).findByRole('alert')).toHaveTextContent(/Impossible de vérifier les droits/);
    expect(within(preview).queryByRole('button', { name: /Ouvrir/ })).not.toBeInTheDocument();
    fireEvent.click(within(preview).getByRole('button', { name: 'Réessayer' }));
    expect(await within(preview).findByRole('button', { name: /Ouvrir/ })).toBeVisible();
  });

  it('restores a pending suggestion only for the matching object and scope, and never accepts a redirect', () => {
    const client = new QueryClient();
    const params = new URLSearchParams('fromModeration=pc-1&scope=object&return=https://example.com');
    client.setQueryData(['pending-changes', 'pending', objectId], [manual]);
    const visit = moderationVisit(client, objectId, params);
    expect(visit).toMatchObject({ href: `/moderation?object=${objectId}&suggestion=pc-1`, module: 'location', item: manual });
    expect(moderationVisit(client, 'OTHER', params)?.item).toBeUndefined();
    params.delete('scope');
    expect(moderationVisit(client, objectId, params)?.item).toBeUndefined();
    expect(moderationReturnHref(objectId, params)).toBe('/moderation?suggestion=pc-1');
    expect(moderationReturnHref(objectId, new URLSearchParams())).toBeNull();
    client.setQueryData(['pending-changes', 'pending', null], [ITEM]);
    expect(moderationVisit(client, objectId, params)?.item).toBeUndefined();
  });

  it('refocuses the correct suggestion or the title if a colleague already resolved it', async () => {
    searchParams.set('suggestion', 'pc-1');
    const page = renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: /Voir la fiche/ })).toHaveFocus());
    page.unmount();
    mock.listPendingChanges.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/ne figure plus/)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('heading', { name: 'Suggestions à modérer' })).toHaveFocus();
  });

  it.each(['focus', 'scroll', 'pointer', 'resolved'])('respects %s while returning to a cached, refreshing queue', async (scenario) => {
    searchParams.set('suggestion', manual.id);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['pending-changes', 'pending', null], [manual]);
    let finish!: (items: PendingChangeItem[]) => void;
    mock.listPendingChanges.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    renderPage(client);

    const view = await screen.findByRole('button', { name: /Voir la fiche/ });
    const title = screen.getByRole('heading', { name: 'Suggestions à modérer' });
    const select = screen.getByRole('combobox', { name: /Statut/ });
    const scroll = jest.fn();
    view.scrollIntoView = scroll;
    title.scrollIntoView = scroll;
    expect(screen.getByText('Actualisation…')).toBeDisabled();
    if (scenario === 'scroll') fireEvent.scroll(view.closest('section')!);
    else if (scenario === 'pointer') fireEvent.pointerDown(title);
    else select.focus();

    finish(scenario === 'resolved' ? [] : [manual]);
    await screen.findByRole('button', { name: 'Actualiser' });
    if (scenario === 'resolved') expect(await screen.findByText(/ne figure plus/)).toHaveAttribute('role', 'status');
    if (scenario === 'focus' || scenario === 'resolved') expect(select).toHaveFocus();
    expect(view).not.toHaveFocus();
    expect(title).not.toHaveFocus();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('does not queue a photo publication when the mode is missing, even in a mixed group', async () => {
    mock.listPendingChanges.mockResolvedValue([
      ...SUB_ITEMS,
      { ...SUB_ITEMS[0], id: 'photo', field: 'Photos', targetTable: 'media', manualApply: undefined },
    ]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Tout approuver' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Report automatique non confirmé pour Photos/);
    expect(dialog).toHaveTextContent(/reporter dans l.éditeur avant de certifier Contacts/);
    expect(screen.queryByText('Aperçu privé des photos')).not.toBeInTheDocument();
    const checkbox = within(dialog).getByRole('checkbox');
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Certifier et valider' }));
    await waitFor(() => expect(mock.approveFicheSubmission).toHaveBeenCalledWith('sub-1', null, true));
  });
});
