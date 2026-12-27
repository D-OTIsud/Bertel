import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CrmActorFiche } from './CrmActorFiche';
import * as crm from '../../services/crm';
import type { ActorCrmSnapshot } from '../../services/crm';
import { pickerListbox } from '../../components/ui/pickers/pickers.test-utils';

/** Ouvre les menus « Plus » fermés de la zone avant d'y chercher une action. */
function openMore(scope: HTMLElement = document.body) {
  within(scope).getAllByRole('button', { name: /^plus d’actions/i })
    .filter((toggle) => toggle.getAttribute('aria-expanded') !== 'true')
    .forEach((toggle) => fireEvent.click(toggle));
}

jest.mock('../../services/crm');

const crmMock = crm as jest.Mocked<typeof crm>;

// Les champs longs (Contexte / Sujet / Acteur / Établissement) sont des SearchSelect
// (combobox + popover), plus des <select> natifs : on ouvre puis on clique l'option.
// Le popover étant PORTALISÉ sous <body>, ses options ne sont plus dans le sous-arbre du
// dialogue : le déclencheur s'y cherche, les options se cherchent via `pickerListbox`.
function pickInDialog(dialog: HTMLElement, name: string | RegExp, optionName: string | RegExp) {
  const trigger = within(dialog).getByRole('combobox', { name });
  fireEvent.click(trigger);
  fireEvent.click(pickerListbox(trigger).getByRole('option', { name: optionName }));
}

const snapshot: ActorCrmSnapshot = {
  actor: { id: 'actor-1', displayName: 'Mme Marie Hoarau', gender: 'Mme', firstName: 'Marie', lastName: 'Hoarau', photoUrl: null },
  objects: [
    { objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', objectType: 'HOT', roleCode: 'manager', roleName: 'Gérante', isPrimary: true },
    { objectId: 'obj-2', objectName: 'Le Comptoir des Epices', objectType: 'RES', roleCode: 'owner', roleName: 'Propriétaire', isPrimary: false },
  ],
  channels: [
    { id: 'ch-1', kindCode: 'email', kindName: 'Email', value: 'marie@basalte.re', isPrimary: true, isPublic: false },
    { id: 'ch-2', kindCode: 'phone', kindName: 'Téléphone', value: '0262 12 34 56', isPrimary: false, isPublic: false },
  ],
  interactions: [
    {
      // topicName null ⇒ le titre de la carte = le subject (« Appel tarifs ») — les assertions
      // de contexte/filtre s'ancrent dessus. La couverture du fallback topicName→subject→type
      // est testée à l'unité dans crm-primitives.test.tsx.
      id: 'i1', actorId: 'actor-1', objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', interactionType: 'call',
      direction: 'outbound', status: 'resolved', subject: 'Appel tarifs', body: 'Tarifs 2026 validés.',
      occurredAt: '2026-06-04T10:00:00Z', actorName: null, topicCode: 'modification_infos_bdd',
      topicName: null, sentimentCode: 'positif', sentimentName: 'Positif',
      ownerName: 'Florence', source: 'bertel_ui', interlocutorEmail: null, resolvedAt: null, replies: [],
    },
    {
      id: 'i2', actorId: 'actor-1', objectId: 'obj-2', objectName: 'Le Comptoir des Epices', interactionType: 'email',
      direction: 'outbound', status: 'resolved', subject: 'Photos plats', body: null,
      occurredAt: '2026-05-18T08:00:00Z', actorName: null, topicCode: null, topicName: null,
      sentimentCode: 'inquiet', sentimentName: 'Inquiet', ownerName: 'Jean', source: 'bertel_ui',
      interlocutorEmail: null, resolvedAt: null, replies: [],
    },
    {
      id: 'i3', actorId: 'actor-1', objectId: null, objectName: null, interactionType: 'note',
      direction: 'internal', status: 'resolved', subject: 'Vœux annuels', body: 'Tour d’horizon.',
      occurredAt: '2026-01-08T09:00:00Z', actorName: null, topicCode: null, topicName: null,
      sentimentCode: null, sentimentName: null, ownerName: 'Florence', source: 'bertel_ui',
      interlocutorEmail: null, resolvedAt: null, replies: [],
    },
  ],
  topics: [{ code: 'modification_infos_bdd', name: 'Modification infos BDD', count: 2 }],
};

function renderFiche(overrides: Partial<Parameters<typeof CrmActorFiche>[0]> = {}) {
  const props = {
    actorId: 'actor-1',
    canWrite: true,
    onBack: jest.fn(),
    onOpenObject: jest.fn(),
    ...overrides,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CrmActorFiche {...props} />
    </QueryClientProvider>,
  );
  return props;
}

// Depuis §66, « Modifier » désigne AUSSI les boutons d'édition de commentaire du fil. Le bouton
// « Modifier » de la CARTE acteur (rail) porte la classe .crm-actor-card__edit — on le cible par
// là pour ouvrir le modal d'édition d'identité sans ambiguïté avec les boutons du fil.
function cardEditButton(): HTMLButtonElement {
  return document.querySelector('.crm-actor-card__edit') as HTMLButtonElement;
}

beforeEach(() => {
  jest.clearAllMocks();
  crmMock.listActorCrm.mockResolvedValue(snapshot);
  crmMock.listActorSupport.mockResolvedValue({ defaultRole: { code: 'operator', name: 'Exploitant' }, documents: [] });
  crmMock.listObjectDocumentTypes.mockResolvedValue([
    { code: 'brochure', name: 'Brochure' },
    { code: 'certificat', name: 'Certificat' },
  ]);
  crmMock.listDemandTopics.mockResolvedValue([
    { code: 'demande_de_visite', name: 'Demande de visite' },
    { code: 'modification_infos_bdd', name: 'Modification infos BDD' },
  ]);
  crmMock.listContactKinds.mockResolvedValue([
    { code: 'phone', name: 'Téléphone' },
    { code: 'email', name: 'Email' },
  ]);
  crmMock.saveCrmInteraction.mockResolvedValue('new-interaction');
  crmMock.deleteCrmInteraction.mockResolvedValue(undefined);
  crmMock.saveCrmTask.mockResolvedValue('new-task');
  crmMock.saveCrmActor.mockResolvedValue('actor-1');
  crmMock.saveActorChannel.mockResolvedValue('new-channel');
  crmMock.deleteActorChannel.mockResolvedValue(undefined);
  crmMock.listObjectAddresses.mockResolvedValue([]);
  // §66 — affecter un établissement : annuaire CRM (source de la datalist) + lien acteur→objet.
  // obj-1 / obj-2 sont DÉJÀ liés à l'acteur (snapshot) ⇒ obj-3 « Gîte du Volcan » est le candidat.
  crmMock.listCrmDirectory.mockResolvedValue([
    {
      actorId: 'actor-1', displayName: 'Mme Marie Hoarau', photoUrl: null, objectCount: 1, interactionCount: 0,
      interactions12m: 0, lastInteractionAt: null, lastInteractionType: null, lastInteractionSubject: null,
      lastInteractionObjectName: null, topTopics: [],
      objects: [
        { objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', objectType: 'HOT', roleName: 'Gérante', isPrimary: true },
        { objectId: 'obj-3', objectName: 'Gîte du Volcan', objectType: 'HLO', roleName: 'Exploitant', isPrimary: false },
      ],
    },
  ]);
  crmMock.linkActorToObject.mockResolvedValue({ linked: true });
  // Assignation (PO point 4) : 2 membres ; le 1er = utilisateur courant démo (usr-local-marie).
  crmMock.listCrmAssignees.mockResolvedValue([
    { userId: 'usr-local-marie', displayName: 'Marie D.' },
    { userId: 'usr-local-jean', displayName: 'Jean P.' },
  ]);
});

describe('CrmActorFiche (§61 — fiche acteur 360°)', () => {
  it('affiche la bibliothèque dans un onglet dédié et la drop zone dans le rail droit', async () => {
    crmMock.listActorCrm.mockResolvedValue({ ...snapshot, objects: [] });
    crmMock.listActorSupport.mockResolvedValue({ defaultRole: { code: 'guide', name: 'Guide' }, documents: [] });

    renderFiche();

    expect(await screen.findByText('Guide')).toBeInTheDocument();
    const activityTab = screen.getByRole('tab', { name: 'Activité' });
    const documentsTab = screen.getByRole('tab', { name: /Documents d'accompagnement/ });
    expect(activityTab).toHaveAttribute('aria-selected', 'true');
    expect(documentsTab).toHaveAttribute('aria-selected', 'false');
    expect(screen.queryByRole('heading', { name: "Documents d'accompagnement" })).not.toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('tablist', { name: 'Sections de la fiche acteur' }), { key: 'ArrowRight' });

    expect(documentsTab).toHaveAttribute('aria-selected', 'true');
    const main = document.querySelector('.crm-actor-grid__main') as HTMLElement;
    const side = document.querySelector('.crm-actor-grid__side') as HTMLElement;
    expect(within(main).getByRole('heading', { name: "Documents d'accompagnement" })).toBeInTheDocument();
    expect(screen.getByText('Aucun document pour le moment.')).toBeInTheDocument();
    expect(within(side).getByRole('heading', { name: 'Ajouter un document' })).toBeInTheDocument();
    expect(within(side).getByRole('button', { name: /Déposez un fichier ici/ })).toHaveClass('crm-actor-docs-dropzone');
    expect(within(side).queryByText('Interactions · 12 mois')).not.toBeInTheDocument();
  });

  it('transfert documentaire : affiche les libellés des types dans la liste', async () => {
    crmMock.listActorSupport.mockResolvedValue({
      defaultRole: { code: 'operator', name: 'Exploitant' },
      documents: [{
        documentId: 'doc-1',
        title: 'accessibilite.png',
        notes: null,
        validFrom: null,
        validTo: null,
        status: 'active',
        intendedRoleCode: null,
        intendedRoleName: null,
        mimeType: 'image/png',
        sizeBytes: 2048,
        promotedToObjectId: null,
        promotedDocumentId: null,
        promotedAt: null,
        createdAt: '2026-08-12T08:00:00Z',
      }],
    });

    renderFiche();
    fireEvent.click(await screen.findByRole('tab', { name: /Documents d'accompagnement/ }));
    const documentRow = (await screen.findByText('accessibilite.png')).closest('.crm-actor-docs__row') as HTMLElement;
    fireEvent.click(within(documentRow).getByRole('button', { name: 'Transférer' }));

    const dialog = await screen.findByRole('dialog', { name: 'Transférer un document' });
    const typeGroup = await within(dialog).findByRole('group', { name: 'Type de document' });
    const brochure = within(typeGroup).getByRole('radio', { name: 'Brochure' });
    expect(brochure).toHaveAttribute('value', 'brochure');
    expect(within(typeGroup).getByRole('radio', { name: 'Certificat' })).toHaveAttribute('value', 'certificat');
    await waitFor(() => expect(brochure).toBeChecked());
  });

  // Taille de pièce jointe — `formatDocumentSize` est désormais PARTAGÉE avec CrmTaskModal :
  // une seule fonction pour les deux panneaux. Sur CETTE route, `api.list_actor_support` émet
  // `coalesce(size_bytes, 0)` : 0 ne dit pas « fichier vide » mais « taille absente », et rien
  // ici ne sépare les deux. Le segment est donc OMIS plutôt que rendu « 0 o », qui affirmerait
  // une taille qu'on n'a pas — c'est le comportement visible que l'extraction devait préserver.
  it('taille : 2048 → « 2 Ko » dans la méta ; 0 (sentinelle SQL) → aucun segment de taille', async () => {
    const baseDocument = {
      notes: null,
      validFrom: null,
      validTo: null,
      status: 'active' as const,
      intendedRoleCode: null,
      intendedRoleName: null,
      mimeType: 'application/pdf',
      promotedToObjectId: null,
      promotedDocumentId: null,
      promotedAt: null,
      createdAt: '2026-08-12T08:00:00Z',
    };
    crmMock.listActorSupport.mockResolvedValue({
      defaultRole: { code: 'operator', name: 'Exploitant' },
      documents: [
        { ...baseDocument, documentId: 'doc-taille', title: 'Avec-taille.pdf', sizeBytes: 2048 },
        { ...baseDocument, documentId: 'doc-sans', title: 'Sans-taille.pdf', sizeBytes: 0 },
      ],
    });

    renderFiche();
    fireEvent.click(await screen.findByRole('tab', { name: /Documents d'accompagnement/ }));

    const withSize = (await screen.findByText('Avec-taille.pdf')).closest('.crm-actor-docs__row') as HTMLElement;
    expect(within(withSize).getByText('2 Ko · 12/08/2026')).toBeInTheDocument();

    const withoutSize = (await screen.findByText('Sans-taille.pdf')).closest('.crm-actor-docs__row') as HTMLElement;
    expect(within(withoutSize).getByText('12/08/2026')).toBeInTheDocument();
    expect(within(withoutSize).queryByText(/0 o/)).not.toBeInTheDocument();
    expect(within(withoutSize).queryByText(/taille inconnue/)).not.toBeInTheDocument();
  });

  it('rend la carte acteur (rôles distincts en sous-ligne), les établissements liés et le badge principal', async () => {
    renderFiche();
    expect(await screen.findByText('Mme Marie Hoarau')).toBeInTheDocument();
    // Rectif PO : la sous-ligne montre les RÔLES distincts (le prénom/nom doublonnait le nom affiché).
    expect(screen.getByText('Gérante · Propriétaire')).toBeInTheDocument();
    expect(screen.queryByText('Marie Hoarau')).not.toBeInTheDocument();
    // Cartes établissements : nom + rôle + badge principal sur le lien primaire.
    expect(screen.getByText('Gérante')).toBeInTheDocument();
    expect(screen.getByText('Propriétaire')).toBeInTheDocument();
    expect(screen.getAllByText('principal').length).toBeGreaterThan(0);
    // KPI réels (rail droit).
    expect(screen.getByText('Interactions · 12 mois')).toBeInTheDocument();
    expect(screen.getByText('Sujets distincts')).toBeInTheDocument();
  });

  // Rectif PO §66+ point 3 : les pills redondantes « N établissements » / « N interactions »
  // sous le nom sont SUPPRIMÉES (elles doublonnaient les KPI Établissements / Interactions).
  it('les pills redondantes « N établissements » / « N interactions » ne sont plus rendues', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    expect(screen.queryByText('2 établissements')).not.toBeInTheDocument();
    expect(screen.queryByText('3 interactions')).not.toBeInTheDocument();
    // Aucune pill-mini dans la carte acteur (la seule pill-mini autorisée est le badge « principal »).
    const card = document.querySelector('.crm-actor-card') as HTMLElement;
    const pills = Array.from(card.querySelectorAll('.pill-mini'));
    expect(pills.every((pill) => pill.textContent === 'principal')).toBe(true);
  });

  // Rectif PO §66+ points 1+2 : Coordonnées EN VERTICAL (liste, un canal par ligne) et CLIQUABLES :
  // e-mail → mailto:, téléphone → tel: (sans espaces dans le href).
  it('carte acteur Coordonnées : liste verticale cliquable (mailto / tel sans espaces)', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    const coords = screen.getByLabelText('Coordonnées');
    // La liste vit dans la carte acteur du rail.
    expect(coords.closest('.crm-actor-card')).not.toBeNull();
    expect(coords.tagName).toBe('UL');
    // E-mail cliquable → mailto:.
    const emailLink = within(coords).getByRole('link', { name: 'marie@basalte.re' });
    expect(emailLink).toHaveAttribute('href', 'mailto:marie@basalte.re');
    // Téléphone cliquable → tel: SANS les espaces (libellé affiché conserve le formatage).
    const phoneLink = within(coords).getByRole('link', { name: '0262 12 34 56' });
    expect(phoneLink).toHaveAttribute('href', 'tel:0262123456');
    // Badge « principal » conservé.
    expect(within(coords).getByText('principal')).toBeInTheDocument();
  });

  // Rectif PO §66+ point 4 : la carte acteur (avatar + nom + coordonnées + Modifier) vit dans la
  // colonne DROITE (rail). Le bouton « Modifier » y est, actif avec permission.
  it('carte acteur : Modifier dans la carte du rail, actif avec permission', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    const editBtn = cardEditButton();
    expect(editBtn).toBeEnabled();
    expect(editBtn.closest('.crm-actor-card')).not.toBeNull();
    expect(editBtn.closest('.crm-actor-grid__side')).not.toBeNull();
  });

  // Rectif PO §66+ : le rail droit ne contient pas de carte rail (.rcard) « Coordonnées »
  // (les coordonnées sont dans la carte acteur, pas une rcard séparée).
  it('le rail droit ne contient pas de rcard Coordonnées', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    expect(screen.queryByRole('group', { name: /établissements & rôles/i })).toBeInTheDocument();
    const railCards = Array.from(document.querySelectorAll('.crm-actor-grid__side .rcard'));
    expect(railCards.some((card) => card.getAttribute('aria-label') === 'Coordonnées')).toBe(false);
  });

  it('carte acteur Coordonnées : état vide explicite sans canal', async () => {
    crmMock.listActorCrm.mockResolvedValue({ ...snapshot, channels: [] });
    renderFiche();
    await screen.findByText('Appel tarifs');
    expect(screen.getByText('Aucun canal renseigné.')).toBeInTheDocument();
  });

  // Rectif PO : structure deux colonnes. À DROITE (.crm-actor-grid__side, sidebar) : carte
  // acteur + KPI + « Établissements & rôles » + « Sujets récurrents ». À GAUCHE
  // (.crm-actor-grid__main) : les actions + la timeline. (Le test vérifie l'APPARTENANCE DOM.)
  it('structure deux colonnes : carte acteur + KPI + rails (.side), actions + timeline (.main)', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    const side = document.querySelector('.crm-actor-grid__side') as HTMLElement;
    const main = document.querySelector('.crm-actor-grid__main') as HTMLElement;
    expect(side).not.toBeNull();
    expect(main).not.toBeNull();
    // Colonne DROITE (.side, sidebar) : KPI + « Établissements & rôles » + « Sujets récurrents ».
    expect(within(side).getByText('Interactions · 12 mois')).toBeInTheDocument();
    expect(within(side).getByText('Établissements & rôles')).toBeInTheDocument();
    expect(within(side).getByText('Sujets récurrents')).toBeInTheDocument();
    expect(side.querySelector('.crm-actor-kpis')).not.toBeNull();
    // Colonne GAUCHE (.main) : les deux boutons d'action + la timeline.
    expect(within(main).getByRole('button', { name: /nouvelle tâche/i })).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: /nouvelle interaction/i })).toBeInTheDocument();
    expect(main.querySelector('.crm-actor-actions')).not.toBeNull();
    expect(within(main).getByText('Appel tarifs')).toBeInTheDocument();
    // Les actions ne sont PAS dans le rail droit.
    expect(within(side).queryByRole('button', { name: /nouvelle interaction/i })).not.toBeInTheDocument();
  });

  // Rectif PO §66+ point 6 : un toggle mobile « Voir les indicateurs » contrôle la région
  // repliable (KPI + listes). Présent dans le DOM (CSS le masque ≥ breakpoint), aria-expanded + controls.
  it('mobile : le toggle « Voir les indicateurs » existe et contrôle la région repliable', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    const toggle = screen.getByRole('button', { name: /voir les indicateurs/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const controlled = toggle.getAttribute('aria-controls');
    expect(controlled).toBeTruthy();
    const region = document.getElementById(controlled as string);
    expect(region).not.toBeNull();
    expect(region).toHaveClass('crm-actor-collapsible');
    // Toggle → déplie (is-open + aria-expanded passe à true).
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: /masquer les indicateurs/i })).toHaveAttribute('aria-expanded', 'true');
    expect(region).toHaveClass('is-open');
  });

  // Rectif PO v5 point 1 : la chip « Sujets récurrents » porte une teinte stable (topic--N).
  it('la chip Sujets récurrents porte une classe de teinte topic--N', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    const chip = screen.getByText(/Modification infos BDD — 2/).closest('.topic-chip') as HTMLElement;
    expect(chip).toHaveClass('topic-pill');
    expect(Array.from(chip.classList).some((c) => /^topic--\d+$/.test(c))).toBe(true);
  });

  it('clic sur une carte établissement → onOpenObject(objectId)', async () => {
    const props = renderFiche();
    await screen.findByText('Appel tarifs');
    const rail = screen.getByRole('group', { name: /établissements & rôles/i });
    fireEvent.click(within(rail).getByRole('button', { name: /le comptoir des epices/i }));
    expect(props.onOpenObject).toHaveBeenCalledWith('obj-2');
  });

  it('les chips de contexte filtrent la timeline (objet précis, puis Général)', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    expect(screen.getByText('Photos plats')).toBeInTheDocument();
    expect(screen.getByText('Vœux annuels')).toBeInTheDocument();
    const filters = screen.getByRole('group', { name: /filtrer par contexte/i });
    // Filtre sur l'hôtel : seules ses interactions restent.
    fireEvent.click(within(filters).getByRole('button', { name: 'Hotel Basalte & Lagon' }));
    expect(screen.getByText('Appel tarifs')).toBeInTheDocument();
    expect(screen.queryByText('Photos plats')).not.toBeInTheDocument();
    expect(screen.queryByText('Vœux annuels')).not.toBeInTheDocument();
    // Filtre Général : seule l'interaction sans contexte objet reste.
    fireEvent.click(within(filters).getByRole('button', { name: 'Général' }));
    expect(screen.getByText('Vœux annuels')).toBeInTheDocument();
    expect(screen.queryByText('Appel tarifs')).not.toBeInTheDocument();
  });

  // Audit 3.7 : « depuis un établissement, l'établissement n'est pas rempli ».
  it('ouverte depuis un établissement, la nouvelle interaction le propose d’office', async () => {
    renderFiche({ anchorObjectId: 'obj-2' });
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle interaction/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle interaction' });
    expect(within(dialog).getByRole('combobox', { name: 'Contexte' })).toHaveTextContent('Le Comptoir des Epices');
  });

  it('ouverte depuis un établissement, la nouvelle tâche le propose d’office', async () => {
    renderFiche({ anchorObjectId: 'obj-2' });
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle tâche/i }));
    const dialog = await screen.findByRole('dialog', { name: /tâche/i });
    expect(within(dialog).getByRole('combobox', { name: 'Établissement' })).toHaveTextContent('Le Comptoir des Epices');
  });

  // Rectif PO point 3 : le composer vit dans un modal.
  it('le modal Nouvelle interaction consigne avec actorId + objectId + codes puis recharge la fiche', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle interaction/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle interaction' });
    fireEvent.click(within(dialog).getByRole('button', { name: /e-mail/i }));
    pickInDialog(dialog, 'Contexte', 'Le Comptoir des Epices');
    fireEvent.click(within(dialog).getByText('Détails facultatifs'));
    pickInDialog(dialog, 'Sujet normalisé', 'Demande de visite');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Positif' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Compte rendu' }), { target: { value: 'Demande de RDV photo.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer l’interaction' }));
    await waitFor(() =>
      expect(crmMock.saveCrmInteraction).toHaveBeenCalledWith({
        actorId: 'actor-1',
        objectId: 'obj-2',
        interactionType: 'email',
        body: 'Demande de RDV photo.',
        topicCode: 'demande_de_visite',
        sentimentCode: 'positif',
        // Chantier 2026-08-28 n°5 — la modale envoie DÉSORMAIS toujours la suite à donner, et
        // un SUJET de demande place la position initiale sur « À traiter ». C'est exactement le
        // cas qui naissait « traitée » en production et qu'un agent rouvrait à la main.
        status: 'new',
      }),
    );
    // Refresh après écriture : la fiche est rechargée depuis le RPC. Phase 5.2 — le modal
    // RESTE ouvert (état de confirmation + « Ajouter une relance ») ; « Terminer » le ferme.
    await waitFor(() => expect(crmMock.listActorCrm).toHaveBeenCalledTimes(2));
    expect(await within(dialog).findByRole('status')).toHaveTextContent('Interaction enregistrée.');
    fireEvent.click(within(dialog).getByRole('button', { name: /terminer/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  // PO point 2 : le champ de saisie de l'interaction est multi-lignes (≥ 4 lignes).
  it('le champ texte de l interaction est un textarea d au moins 4 lignes', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle interaction/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle interaction' });
    const field = within(dialog).getByRole('textbox', { name: 'Compte rendu' });
    expect(field.tagName).toBe('TEXTAREA');
    expect(Number(field.getAttribute('rows'))).toBeGreaterThanOrEqual(4);
  });

  // §66 décision 1 : un établissement est désormais REQUIS à la création (plus de « Général »).
  // Avec 2 établissements et aucun choisi, Consigner reste bloqué ; choisir un établissement
  // débloque et la consignation porte l'objectId.
  it('établissement requis : Consigner bloqué tant qu aucun établissement n est choisi (2 contextes)', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle interaction/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle interaction' });
    // Plus d'option « général » dans le select.
    expect(within(dialog).queryByRole('option', { name: /général/i })).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Compte rendu' }), { target: { value: 'Point établissement.' } });
    expect(within(dialog).getByRole('button', { name: 'Enregistrer l’interaction' })).toBeDisabled();
    pickInDialog(dialog, 'Contexte', 'Hotel Basalte & Lagon');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer l’interaction' }));
    await waitFor(() => expect(crmMock.saveCrmInteraction).toHaveBeenCalled());
    expect(crmMock.saveCrmInteraction.mock.calls[0][0]).toEqual({
      actorId: 'actor-1',
      objectId: 'obj-1',
      interactionType: 'call',
      body: 'Point établissement.',
      // Chantier 2026-08-28 n°5 — suite à donner toujours envoyée ; sans sujet ⇒ note interne.
      status: 'resolved',
    });
  });

  it('échec de consignation → erreur visible dans le modal, saisie conservée', async () => {
    crmMock.saveCrmInteraction.mockRejectedValue(new Error('refus RLS'));
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle interaction/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle interaction' });
    // §66 : un établissement est requis pour pouvoir consigner.
    pickInDialog(dialog, 'Contexte', 'Hotel Basalte & Lagon');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Compte rendu' }), { target: { value: 'Texte conservé' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer l’interaction' }));
    expect(await within(dialog).findByText(/refus RLS/)).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'Compte rendu' })).toHaveValue('Texte conservé');
  });

  // Rectif PO point 3 + assignation PO point 4 : nouvelle tâche DEPUIS la fiche, ancrée
  // objet + rattachée acteur + assignée (défaut = utilisateur courant, ici Marie).
  it('Nouvelle tâche depuis la fiche → saveCrmTask({objectId, actorId, title, dueAt, assigneeIds})', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle tâche/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle tâche' });
    fireEvent.change(within(dialog).getByLabelText('Titre de la tâche'), { target: { value: 'Relancer les photos' } });
    pickInDialog(dialog, 'Établissement', 'Le Comptoir des Epices');
    fireEvent.change(within(dialog).getByLabelText('Échéance'), { target: { value: '2026-06-20' } });
    // Assignation par défaut = utilisateur courant (usr-local-marie) ; attendre la liste chargée.
    const trigger = await within(dialog).findByRole('combobox', { name: 'Attribuer à' });
    await waitFor(() => expect(trigger).toHaveTextContent('Marie D.'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Créer la tâche' }));
    await waitFor(() =>
      expect(crmMock.saveCrmTask).toHaveBeenCalledWith({
        objectId: 'obj-2',
        actorId: 'actor-1',
        title: 'Relancer les photos',
        dueAt: '2026-06-20',
        // 16w — TABLEAU d'assignés, même quand il n'y en a qu'un.
        assigneeIds: ['usr-local-marie'],
      }),
    );
  });

  // 16w — la fiche acteur, comme l'onglet Tâches, sait confier une tâche à PLUSIEURS personnes.
  it('Assigner à plusieurs membres → saveCrmTask assigneeIds contient les deux', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle tâche/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle tâche' });
    fireEvent.change(within(dialog).getByLabelText('Titre de la tâche'), { target: { value: 'Relancer' } });
    pickInDialog(dialog, 'Établissement', 'Hotel Basalte & Lagon');
    const trigger = await within(dialog).findByRole('combobox', { name: 'Attribuer à' });
    await waitFor(() => expect(trigger).toHaveTextContent('Marie D.'));
    fireEvent.click(trigger);
    fireEvent.click(pickerListbox(trigger).getByRole('option', { name: 'Jean P.' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Créer la tâche' }));
    await waitFor(() =>
      expect(crmMock.saveCrmTask).toHaveBeenCalledWith(
        expect.objectContaining({ assigneeIds: ['usr-local-marie', 'usr-local-jean'] }),
      ),
    );
  });

  // Auto-sélection PO point 3 : un acteur à UN SEUL établissement → établissement pré-coché.
  it('un acteur mono-établissement : le select établissement est pré-sélectionné', async () => {
    crmMock.listActorCrm.mockResolvedValue({
      ...snapshot,
      objects: [snapshot.objects[0]], // un seul établissement (obj-1)
    });
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /nouvelle tâche/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle tâche' });
    // Pré-coché : pas besoin de choisir l'établissement, juste le titre (le déclencheur
    // du SearchSelect affiche le nom de l'unique établissement).
    expect(within(dialog).getByRole('combobox', { name: 'Établissement' })).toHaveTextContent('Hotel Basalte & Lagon');
    fireEvent.change(within(dialog).getByLabelText('Titre de la tâche'), { target: { value: 'Relancer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Créer la tâche' }));
    await waitFor(() =>
      expect(crmMock.saveCrmTask).toHaveBeenCalledWith(expect.objectContaining({ objectId: 'obj-1' })),
    );
  });

  // Rectif PO point 4 + §66 : édition identité (civilité + prénom + nom → nom affiché COMPOSÉ,
  // lecture seule) + canaux (diff appliqué canal par canal).
  it('Modifier → saveCrmActor UPDATE (nom composé) + update/delete/insert des canaux', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(cardEditButton());
    const dialog = await screen.findByRole('dialog', { name: "Modifier l'acteur" });
    // Identité §66 : le nom affiché n'est PAS éditable — il se compose. On change le NOM.
    expect(within(dialog).queryByLabelText('Nom affiché')).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Nom'), { target: { value: 'Hoarau-Payet' } });
    // Le nom affiché composé est rendu en lecture seule : « Mme Marie Hoarau-Payet ».
    expect(within(dialog).getByText('Mme Marie Hoarau-Payet')).toBeInTheDocument();
    // Canal 1 (ch-1, email) : valeur modifiée → UPDATE (reste un e-mail ⇒ contrainte satisfaite).
    fireEvent.change(within(dialog).getByLabelText('Valeur du canal 1'), { target: { value: 'marie@lagon.re' } });
    // Canal 2 (ch-2) : supprimé → DELETE.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer le canal 2' }));
    // Nouvelle ligne : kind par défaut (phone) + valeur → INSERT.
    fireEvent.click(within(dialog).getByRole('button', { name: /ajouter un canal/i }));
    fireEvent.change(within(dialog).getByLabelText('Valeur du canal 3'), { target: { value: '0692 11 22 33' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(crmMock.saveCrmActor).toHaveBeenCalledWith({
        id: 'actor-1',
        displayName: 'Mme Marie Hoarau-Payet',
        gender: 'Mme',
        firstName: 'Marie',
        lastName: 'Hoarau-Payet',
      }),
    );
    await waitFor(() =>
      expect(crmMock.saveActorChannel).toHaveBeenCalledWith({
        id: 'ch-1',
        kindCode: 'email',
        value: 'marie@lagon.re',
        isPrimary: true,
        isPublic: false,
      }),
    );
    expect(crmMock.deleteActorChannel).toHaveBeenCalledWith('ch-2');
    expect(crmMock.saveActorChannel).toHaveBeenCalledWith({
      actorId: 'actor-1',
      kindCode: 'phone',
      value: '0692 11 22 33',
      isPrimary: false,
      // 17e — un canal d'acteur neuf naît PRIVÉ : c'est une coordonnée de PERSONNE, sa
      // diffusion se demande explicitement.
      isPublic: false,
    });
    // Refresh fiche + annuaire après écriture confirmée.
    await waitFor(() => expect(crmMock.listActorCrm).toHaveBeenCalledTimes(2));
  });

  it('échec d édition → erreur visible dans le modal (resté ouvert)', async () => {
    crmMock.saveCrmActor.mockRejectedValue(new Error('refus RLS'));
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(cardEditButton());
    const dialog = await screen.findByRole('dialog', { name: "Modifier l'acteur" });
    // §66 — on modifie le NOM (le nom affiché n'est plus éditable).
    fireEvent.change(within(dialog).getByLabelText('Nom'), { target: { value: 'Autre nom' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText(/refus RLS/)).toBeInTheDocument();
  });

  // §66 — édition : civilité préremplie depuis actor.gender ; le changer recompose le nom affiché
  // (lecture seule) et le gender part dans saveCrmActor.
  it('Modifier : civilité préremplie + son changement recompose le nom affiché et part en gender', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(cardEditButton());
    const dialog = await screen.findByRole('dialog', { name: "Modifier l'acteur" });
    // Préremplissage : actor.gender = 'Mme'.
    expect(within(dialog).getByLabelText('Civilité')).toHaveValue('Mme');
    // Passer en M. → nom affiché recomposé en « M. Marie Hoarau » (lecture seule).
    fireEvent.change(within(dialog).getByLabelText('Civilité'), { target: { value: 'M.' } });
    expect(within(dialog).getByText('M. Marie Hoarau')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(crmMock.saveCrmActor).toHaveBeenCalledWith({
        id: 'actor-1',
        displayName: 'M. Marie Hoarau',
        gender: 'M.',
        firstName: 'Marie',
        lastName: 'Hoarau',
      }),
    );
  });

  // §66 — e-mail OBLIGATOIRE aussi à l'édition : supprimer le seul e-mail bloque « Enregistrer »
  // avec la raison « Un e-mail est obligatoire. » (no-write-trap : pas d'acteur sans e-mail).
  it('Modifier : supprimer le seul e-mail bloque Enregistrer + raison visible', async () => {
    // L'acteur n'a qu'un e-mail (ch-1) + un téléphone (ch-2). Supprimer ch-1 ⇒ plus d'e-mail.
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(cardEditButton());
    const dialog = await screen.findByRole('dialog', { name: "Modifier l'acteur" });
    expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer le canal 1' }));
    expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
    expect(within(dialog).getByText(/un e-mail est obligatoire/i)).toBeInTheDocument();
  });

  // Revue (fix 1) : chaque opération appliquée est committée dans l'état local dès son succès —
  // un retry après échec partiel ne rejoue QUE les opérations restantes (sinon re-delete → P0002,
  // ré-insert → doublon 23505 : le retry ne pouvait jamais aboutir).
  it('un échec partiel puis retry n applique que les opérations restantes', async () => {
    crmMock.deleteActorChannel.mockRejectedValueOnce(new Error('réseau indisponible'));
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(cardEditButton());
    const dialog = await screen.findByRole('dialog', { name: "Modifier l'acteur" });
    // Identité modifiée (UPDATE — via le NOM, §66) + canal 1 modifié (UPDATE) + canal 2 supprimé
    // (DELETE, échoue au 1er submit) + nouvelle ligne (INSERT, jamais atteinte au 1er submit).
    fireEvent.change(within(dialog).getByLabelText('Nom'), { target: { value: 'Hoarau-Payet' } });
    fireEvent.change(within(dialog).getByLabelText('Valeur du canal 1'), { target: { value: 'marie@lagon.re' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer le canal 2' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /ajouter un canal/i }));
    fireEvent.change(within(dialog).getByLabelText('Valeur du canal 3'), { target: { value: '0692 11 22 33' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    // 1er submit : identité + update canal 1 passent, le DELETE échoue → erreur inline, modal ouvert.
    expect(await within(dialog).findByText(/réseau indisponible/)).toBeInTheDocument();
    expect(crmMock.saveCrmActor).toHaveBeenCalledTimes(1);
    expect(crmMock.saveActorChannel).toHaveBeenCalledTimes(1); // update canal 1 seulement
    expect(crmMock.deleteActorChannel).toHaveBeenCalledTimes(1);
    // Retry : seules les opérations restantes partent (DELETE rejoué + INSERT) — ni l'identité
    // ni l'update du canal 1 déjà appliqués ne sont re-soumis.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(crmMock.saveCrmActor).toHaveBeenCalledTimes(1);
    expect(crmMock.deleteActorChannel).toHaveBeenCalledTimes(2);
    expect(crmMock.saveActorChannel).toHaveBeenCalledTimes(2);
    expect(crmMock.saveActorChannel.mock.calls[1][0]).toEqual({
      actorId: 'actor-1',
      kindCode: 'phone',
      value: '0692 11 22 33',
      isPrimary: false,
      isPublic: false,
    });
  });

  // Revue (fix 2) : déplacement du badge principal entre deux canaux de même kind — l'op qui
  // LIBÈRE le principal doit partir AVANT celle qui le POSE, sinon l'index unique partiel
  // « un principal par kind » rejette en 23505 quand le poseur précède dans l'ordre des lignes.
  it('déplacer le badge principal : l unset part avant le set', async () => {
    crmMock.listActorCrm.mockResolvedValue({
      ...snapshot,
      channels: [
        { id: 'ch-1', kindCode: 'phone', kindName: 'Téléphone', value: '0262 11 11 11', isPrimary: false, isPublic: false },
        { id: 'ch-2', kindCode: 'phone', kindName: 'Téléphone', value: '0692 22 22 22', isPrimary: true, isPublic: false },
        // §66 — un e-mail (canal 3) satisfait la contrainte « e-mail obligatoire » ; il n'est pas
        // touché ⇒ aucune op canal supplémentaire (les assertions d'ordre restent sur ch-1/ch-2).
        { id: 'ch-3', kindCode: 'email', kindName: 'Email', value: 'contact@actor.re', isPrimary: true, isPublic: false },
      ],
    });
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(cardEditButton());
    const dialog = await screen.findByRole('dialog', { name: "Modifier l'acteur" });
    // Swap : le canal 1 (plus HAUT dans la liste) gagne le principal, le canal 2 le perd.
    fireEvent.click(within(dialog).getByLabelText('Contact principal du canal 1'));
    fireEvent.click(within(dialog).getByLabelText('Contact principal du canal 2'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(crmMock.saveActorChannel).toHaveBeenCalledTimes(2));
    expect(crmMock.saveCrmActor).not.toHaveBeenCalled(); // identité inchangée
    // Ordre : l'UPDATE qui retire is_primary (ch-2) part AVANT celui qui le pose (ch-1).
    expect(crmMock.saveActorChannel.mock.calls[0][0]).toEqual({
      id: 'ch-2',
      kindCode: 'phone',
      value: '0692 22 22 22',
      isPrimary: false,
      isPublic: false,
    });
    expect(crmMock.saveActorChannel.mock.calls[1][0]).toEqual({
      id: 'ch-1',
      kindCode: 'phone',
      value: '0262 11 11 11',
      isPrimary: true,
      isPublic: false,
    });
  });

  // Assertion verrouillée par revue : gating lecture seule (no-write-trap).
  it('sans permission : actions désactivées avec raison (interaction, tâche, modifier)', async () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CrmActorFiche actorId="actor-1" canWrite={false} onBack={jest.fn()} onOpenObject={jest.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByText('Appel tarifs');
    expect(screen.getByRole('button', { name: /nouvelle interaction/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /nouvelle tâche/i })).toBeDisabled();
    // « Modifier » désigne désormais aussi les boutons d'édition de commentaire (§66) — on cible
    // précisément le « Modifier » de la CARTE acteur (.crm-actor-card__edit) pour l'assertion verrouillée.
    expect(container.querySelector('.crm-actor-card__edit')).toBeDisabled();
    expect(screen.getAllByText(/lecture seule/i).length).toBeGreaterThan(0);
  });

  // §66 (revue) — un acteur SANS établissement lié (objects: []) ne peut ni consigner une
  // interaction ni créer une tâche (les deux exigent un contexte établissement depuis le retrait
  // du « Général »). Les deux boutons d'en-tête sont désactivés AVEC la raison qui pointe vers
  // « Affecter un établissement » (no-write-trap, cul-de-sac évité).
  it('sans établissement (objects: []) : Nouvelle interaction / tâche désactivées avec la raison « Affecter »', async () => {
    crmMock.listActorCrm.mockResolvedValue({ ...snapshot, objects: [] });
    renderFiche();
    await screen.findByText('Mme Marie Hoarau');
    const interactionBtn = screen.getByRole('button', { name: /nouvelle interaction/i });
    const taskBtn = screen.getByRole('button', { name: /nouvelle tâche/i });
    expect(interactionBtn).toBeDisabled();
    expect(taskBtn).toBeDisabled();
    expect(interactionBtn).toHaveAttribute('title', expect.stringMatching(/affectez d.abord un établissement/i));
    expect(taskBtn).toHaveAttribute('title', expect.stringMatching(/affectez d.abord un établissement/i));
    // La SORTIE du cul-de-sac (« Affecter un établissement ») reste active sous canWrite.
    expect(screen.getByRole('button', { name: /affecter un établissement/i })).toBeEnabled();
  });

  // §66 (revue) — avec au moins un établissement, les deux boutons sont actifs (pas de raison établissement).
  it('avec établissement(s) : Nouvelle interaction / tâche actives', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    expect(screen.getByRole('button', { name: /nouvelle interaction/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /nouvelle tâche/i })).toBeEnabled();
  });

  it('utilise le libellé de retour fourni (backLabel)', async () => {
    const props = renderFiche({ backLabel: "Retour à l'établissement" });
    fireEvent.click(await screen.findByRole('button', { name: "Retour à l'établissement" }));
    expect(props.onBack).toHaveBeenCalled();
  });

  it('42501 (acteur hors périmètre) → message dédié', async () => {
    crmMock.listActorCrm.mockRejectedValue(Object.assign(new Error('permission denied'), { code: '42501' }));
    renderFiche();
    expect(await screen.findByText(/hors de votre périmètre/i)).toBeInTheDocument();
  });

  // §65/§66 — répondre dans la timeline de la fiche : saveCrmInteraction({parentInteractionId}) +
  // refetch list_actor_crm. La réponse n'envoie PAS actorId/objectId (le serveur hérite la racine).
  it('Répondre depuis la fiche → saveCrmInteraction({ parentInteractionId }) puis recharge la fiche', async () => {
    renderFiche();
    const card = (await screen.findByText('Tarifs 2026 validés.')).closest('.tl-card') as HTMLElement;
    const actionsBar = card.querySelector('.tl-actions') as HTMLElement;
    fireEvent.click(within(actionsBar).getByRole('button', { name: /répondre/i }));
    const composer = card.querySelector('.tl-reply-composer') as HTMLElement;
    fireEvent.change(within(composer).getByPlaceholderText(/votre réponse/i), { target: { value: 'Réponse fiche.' } });
    fireEvent.click(within(composer).getByRole('button', { name: /envoyer/i }));
    await waitFor(() =>
      expect(crmMock.saveCrmInteraction).toHaveBeenCalledWith({ parentInteractionId: 'i1', body: 'Réponse fiche.' }),
    );
    await waitFor(() => expect(crmMock.listActorCrm).toHaveBeenCalledTimes(2));
  });

  // §6.1 — rouvrir une demande traitée passe désormais par le sélecteur, qui offre les SIX
  // états : on la remet « En cours », un état que l'ancien bouton bascule ne savait pas exprimer.
  it('Sélecteur de statut → rouvrir une demande traitée en « En cours »', async () => {
    renderFiche();
    const card = (await screen.findByText('Tarifs 2026 validés.')).closest('.tl-card') as HTMLElement;
    const actionsBar = card.querySelector('.tl-actions') as HTMLElement;
    fireEvent.click(within(actionsBar).getByRole('button', { name: /^(traiter|changer le statut)/i }));
    fireEvent.click(screen.getByRole('button', { name: 'En cours' }));
    fireEvent.click(screen.getByRole('button', { name: /enregistrer/i }));
    await waitFor(() => expect(crmMock.saveCrmInteraction).toHaveBeenCalledWith({ id: 'i1', status: 'in_progress' }));
  });

  // Gating (no-write-trap) : sans permission, les actions du fil sont désactivées avec raison.
  it('sans permission : Répondre / Statut du fil désactivés', async () => {
    renderFiche({ canWrite: false });
    const card = (await screen.findByText('Tarifs 2026 validés.')).closest('.tl-card') as HTMLElement;
    const actionsBar = card.querySelector('.tl-actions') as HTMLElement;
    expect(within(actionsBar).getByRole('button', { name: /répondre/i })).toBeDisabled();
    expect(within(actionsBar).getByRole('button', { name: /^(traiter|changer le statut)/i })).toBeDisabled();
  });

  // §66 (PO) — modifier un commentaire depuis la fiche : saveCrmInteraction({id, body, sentimentCode})
  // (UPDATE arm partiel) + refetch list_actor_crm.
  it('Modifier un commentaire → saveCrmInteraction({ id, body, sentimentCode }) puis recharge la fiche', async () => {
    renderFiche();
    const card = (await screen.findByText('Tarifs 2026 validés.')).closest('.tl-card') as HTMLElement;
    const actionsBar = card.querySelector('.tl-actions') as HTMLElement;
    openMore(actionsBar);
    fireEvent.click(within(actionsBar).getByRole('button', { name: /^modifier$/i }));
    const area = within(card).getByLabelText('Modifier le commentaire');
    fireEvent.change(area, { target: { value: 'Tarifs 2026 corrigés.' } });
    fireEvent.click(within(card).getByRole('button', { name: /enregistrer/i }));
    await waitFor(() =>
      expect(crmMock.saveCrmInteraction).toHaveBeenCalledWith({ id: 'i1', body: 'Tarifs 2026 corrigés.', sentimentCode: 'positif' }),
    );
    await waitFor(() => expect(crmMock.listActorCrm).toHaveBeenCalledTimes(2));
  });

  // §66 (PO) — supprimer un commentaire depuis la fiche : confirm puis deleteCrmInteraction(id)
  // + refetch. i1 n'a pas de réponse ⇒ confirmation simple.
  it('Supprimer un commentaire → confirm puis deleteCrmInteraction(id) puis recharge la fiche', async () => {
    renderFiche();
    const card = (await screen.findByText('Tarifs 2026 validés.')).closest('.tl-card') as HTMLElement;
    const actionsBar = card.querySelector('.tl-actions') as HTMLElement;
    openMore(actionsBar);
    fireEvent.click(within(actionsBar).getByRole('button', { name: /^supprimer$/i }));
    expect(crmMock.deleteCrmInteraction).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole('button', { name: /^oui$/i }));
    await waitFor(() => expect(crmMock.deleteCrmInteraction).toHaveBeenCalledWith('i1'));
    await waitFor(() => expect(crmMock.listActorCrm).toHaveBeenCalledTimes(2));
  });

  // Gating : sans permission, Modifier / Supprimer du fil désactivés (no-write-trap).
  it('sans permission : Modifier / Supprimer du fil désactivés', async () => {
    renderFiche({ canWrite: false });
    const card = (await screen.findByText('Tarifs 2026 validés.')).closest('.tl-card') as HTMLElement;
    const actionsBar = card.querySelector('.tl-actions') as HTMLElement;
    openMore(actionsBar);
    expect(within(actionsBar).getByRole('button', { name: /^modifier$/i })).toBeDisabled();
    openMore(actionsBar);
    expect(within(actionsBar).getByRole('button', { name: /^supprimer$/i })).toBeDisabled();
  });

  /* ===== §66 — Affecter un établissement (link_actor_to_object) ================= */

  // Résolution nom → id puis linkActorToObject(actorId, objectId) + refetch de la fiche.
  it('Affecter un établissement : résout un nom → linkActorToObject + recharge la fiche', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    const rail = screen.getByRole('group', { name: /établissements & rôles/i });
    fireEvent.click(within(rail).getByRole('button', { name: /affecter un établissement/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Affecter un établissement' });
    // L'annuaire propose obj-3 (Gîte du Volcan), pas les objets déjà liés (obj-1/obj-2).
    fireEvent.change(within(dialog).getByLabelText('Établissement à affecter'), { target: { value: 'Gîte du Volcan' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Affecter' }));
    await waitFor(() => expect(crmMock.linkActorToObject).toHaveBeenCalledWith('actor-1', 'obj-3'));
    // Refetch fiche après lien confirmé + fermeture.
    await waitFor(() => expect(crmMock.listActorCrm).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  // Nom non résolu → Affecter bloqué + raison « introuvable » ; pas d'appel RPC.
  it('Affecter : nom introuvable → bouton bloqué + raison, aucun appel link', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /affecter un établissement/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Affecter un établissement' });
    fireEvent.change(within(dialog).getByLabelText('Établissement à affecter'), { target: { value: 'Inconnu' } });
    expect(within(dialog).getByRole('button', { name: 'Affecter' })).toBeDisabled();
    expect(within(dialog).getByText(/introuvable dans l.annuaire/i)).toBeInTheDocument();
    expect(crmMock.linkActorToObject).not.toHaveBeenCalled();
  });

  // linked=false (déjà rattaché) → note douce, modal RESTE ouvert, pas de refetch.
  it('Affecter : déjà rattaché (linked=false) → note douce, pas de refetch', async () => {
    crmMock.linkActorToObject.mockResolvedValue({ linked: false });
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /affecter un établissement/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Affecter un établissement' });
    fireEvent.change(within(dialog).getByLabelText('Établissement à affecter'), { target: { value: 'Gîte du Volcan' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Affecter' }));
    expect(await within(dialog).findByText(/déjà rattaché à cet établissement/i)).toBeInTheDocument();
    // Pas de refetch (le lien existait déjà) et le modal reste ouvert.
    expect(crmMock.listActorCrm).toHaveBeenCalledTimes(1);
  });

  // 42501 → message dédié inline, modal resté ouvert (saisie conservée).
  it('Affecter : 42501 → « vous ne gérez pas le CRM de cet établissement »', async () => {
    crmMock.linkActorToObject.mockRejectedValue(Object.assign(new Error('denied'), { code: '42501' }));
    renderFiche();
    await screen.findByText('Appel tarifs');
    fireEvent.click(screen.getByRole('button', { name: /affecter un établissement/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Affecter un établissement' });
    fireEvent.change(within(dialog).getByLabelText('Établissement à affecter'), { target: { value: 'Gîte du Volcan' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Affecter' }));
    expect(await within(dialog).findByText(/vous ne gérez pas le crm de cet établissement/i)).toBeInTheDocument();
  });

  // Gating (no-write-trap) : sans permission, « Affecter un établissement » désactivé avec raison.
  it('sans permission : Affecter un établissement désactivé avec raison', async () => {
    renderFiche({ canWrite: false });
    await screen.findByText('Appel tarifs');
    const assignBtn = screen.getByRole('button', { name: /affecter un établissement/i });
    expect(assignBtn).toBeDisabled();
    expect(assignBtn).toHaveAttribute('title', expect.stringMatching(/lecture seule/i));
  });
});

describe('CrmActorFiche — créer une tâche depuis une demande', () => {
  it('crée la tâche liée avec l’établissement de la demande et l’acteur de la FICHE', async () => {
    renderFiche();
    await screen.findByText('Appel tarifs');
    // i1 est ancrée sur obj-1 ; i2 sur obj-2 — on cible la carte d'i1 par son corps.
    const card = (await screen.findByText('Tarifs 2026 validés.')).closest('.tl-card') as HTMLElement;
    openMore(card);
    fireEvent.click(within(card).getByRole('button', { name: /créer une tâche/i }));

    const dialog = await screen.findByRole('dialog', { name: /nouvelle tâche liée à la demande/i });
    // Établissement imposé : pas de picker (le serveur refuserait un autre objet, 22023).
    expect(within(dialog).queryByRole('combobox', { name: 'Établissement' })).not.toBeInTheDocument();
    expect(within(dialog).getByText('Établissement', { selector: 'label' })).toHaveTextContent('Hotel Basalte & Lagon');

    fireEvent.change(within(dialog).getByLabelText('Titre de la tâche'), { target: { value: 'Rappeler' } });
    await within(dialog).findByLabelText('Attribuer à');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Créer la tâche' }));

    await waitFor(() =>
      expect(crmMock.saveCrmTask).toHaveBeenCalledWith(
        expect.objectContaining({
          objectId: 'obj-1',
          relatedInteractionId: 'i1',
          // L'acteur vient de la ROUTE : les cartes de cette fiche ne portent pas d'actorId.
          actorId: 'actor-1',
          title: 'Rappeler',
        }),
      ),
    );
  });

  // i3 est l'interaction « Générale » (objectId null) de la fixture : témoin prêt.
  it('demande « Générale » (sans établissement) : bouton désactivé avec raison', async () => {
    renderFiche();
    const card = (await screen.findByText('Tour d’horizon.')).closest('.tl-card') as HTMLElement;
    openMore(card);
    const button = within(card).getByRole('button', { name: /créer une tâche/i });
    expect(button).toBeDisabled();
    expect(button.getAttribute('title')).toMatch(/aucun établissement/i);
  });

  it('lecture seule : bouton désactivé, aucune écriture possible', async () => {
    renderFiche({ canWrite: false });
    await screen.findByText('Appel tarifs');
    openMore();
    expect(screen.getAllByRole('button', { name: /créer une tâche/i })[0]).toBeDisabled();
    expect(crmMock.saveCrmTask).not.toHaveBeenCalled();
  });
});
