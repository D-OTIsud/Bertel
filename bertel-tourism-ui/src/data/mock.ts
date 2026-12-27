import type {
  AuditQuestion,
  BackendObjectTypeCode,
  ExplorerBucketKey,
  ExplorerFilters,
  ObjectCard,
  ObjectDetail,
  PendingChangeItem,
  PresenceMember,
  PublicationCard,
  CrmTask,
  CrmTimelinePage,
} from '../types/domain';
// Type-only import (no runtime cycle): services/crm importe mock.ts pour les données,
// mock.ts n'importe que la FORME CrmDirectoryEntry (effacée à la compilation).
import type { CrmDirectoryEntry } from '../services/crm';
import { applyFrontendOnlyExplorerFilters, getBackendTypesForBucket, getEffectiveSelectedBuckets, normalizeExplorerFilters, sortExplorerCards } from '../utils/facets';

export const mockCards: ObjectCard[] = [
  {
    id: 'HOTRUN0000000001',
    type: 'HOT',
    name: 'Hotel Basalte & Lagon',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=900&q=80',
    rating: 4.6,
    review_count: 182,
    min_price: 149,
    open_now: true,
    labels: ['ecolabel', 'prestige', 'vue-mer', 'spa', 'mice', 'nouveau'],
    description: 'Hotel panoramique avec spa, grande capacite et vue sur l ocean.',
    updated_at: '2026-03-10T11:15:00Z',
    location: { lat: -21.349245712362077, lon: 55.48258886392355, city: 'Saint-Pierre', postcode: '97410', address: 'Front de mer, Saint-Pierre' },
    render: { price: '149 EUR / nuit', rating: '4.6 / 5', updated_at: 'Mis a jour le 10 mars 2026', capacity: '120 pers.' },
  },
  {
    id: 'RESRUN0000000002',
    type: 'RES',
    name: 'Le Comptoir des Epices',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=900&q=80',
    rating: 4.8,
    review_count: 94,
    min_price: 28,
    open_now: true,
    labels: ['famille', 'local', 'terrasse'],
    description: 'Cuisine locale creative, terrasse, service midi et soir.',
    updated_at: '2026-03-08T17:20:00Z',
    location: { lat: -21.273443388814123, lon: 55.33390803222577, city: 'Etang-Sale', postcode: '97427', address: 'Rue des filaos, Etang-Sale' },
    render: { price: 'Menu a partir de 28 EUR', rating: '4.8 / 5', updated_at: 'Mis a jour le 8 mars 2026' },
  },
  {
    id: 'ITIRUN000000003',
    type: 'ITI',
    name: 'Sentier des Trois Cascades',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=900&q=80',
    rating: 4.5,
    review_count: 58,
    min_price: null,
    open_now: true,
    description: 'Itineraire forestier avec denivele moyen et panorama volcanique.',
    updated_at: '2026-03-06T09:00:00Z',
    location: { lat: -21.12931941062737, lon: 55.455478307663036, city: 'Cilaos', postcode: '97413', address: 'Depart au belvedere' },
    render: { rating: '4.5 / 5', updated_at: 'Mis a jour le 6 mars 2026' },
  },
  {
    id: 'ACTRUN000000004',
    type: 'LOI',
    name: 'Kayak des Falaises Noires',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80',
    rating: 4.7,
    review_count: 41,
    min_price: 52,
    open_now: false,
    labels: ['prestige', 'guide', 'petit-groupe', 'aventure', 'photo-spots'],
    description: 'Sortie guidee en petit groupe avec mise a l eau securisee.',
    updated_at: '2026-03-09T07:40:00Z',
    location: { lat: -21.383928154391096, lon: 55.61914342905779, city: 'Saint-Joseph', postcode: '97480', address: 'Anse des remparts' },
    render: { price: '52 EUR / personne', rating: '4.7 / 5', updated_at: 'Mis a jour le 9 mars 2026' },
  },
  {
    id: 'EVTRUN000000005',
    type: 'FMA',
    name: 'Festival des Hauts en Lumiere',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1492684223066-81342ee5ff30?auto=format&fit=crop&w=900&q=80',
    rating: 4.3,
    review_count: 26,
    min_price: 12,
    open_now: false,
    description: 'Evenement familial avec concerts, marche des producteurs et navettes.',
    updated_at: '2026-03-04T12:30:00Z',
    location: { lat: -21.201013707480357, lon: 55.624340007832835, city: 'Le Tampon', postcode: '97430', address: 'Parvis du theatre' },
    render: { price: 'Billets a partir de 12 EUR', rating: '4.3 / 5', updated_at: 'Mis a jour le 4 mars 2026' },
  },
  {
    id: 'RESRUN0000000101',
    type: 'RES',
    name: 'Bistrot du Port',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=900&q=80',
    rating: 4.5,
    review_count: 112,
    min_price: 25,
    open_now: true,
    description: 'Poissons frais et vue sur le port de Saint-Pierre.',
    updated_at: '2026-03-10T11:15:00Z',
    location: { lat: -21.348, lon: 55.483, city: 'Saint-Pierre', postcode: '97410', address: 'Port de Saint-Pierre' },
    render: { price: 'Menu a 25 EUR', rating: '4.5 / 5', updated_at: 'Mis a jour le 10 mars 2026' },
  },
  {
    id: 'RESRUN0000000102',
    type: 'RES',
    name: 'La Kaz a Rougail',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1544148103-0773bf10d330?auto=format&fit=crop&w=900&q=80',
    rating: 4.9,
    review_count: 340,
    min_price: 15,
    open_now: true,
    description: 'Specialites creoles traditionnelles.',
    updated_at: '2026-03-10T11:15:00Z',
    location: { lat: -21.3475, lon: 55.481, city: 'Saint-Pierre', postcode: '97410', address: 'Centre ville' },
    render: { price: 'Plats des 15 EUR', rating: '4.9 / 5', updated_at: 'Mis a jour le 10 mars 2026' },
  },
  {
    id: 'ACTRUN0000000103',
    type: 'LOI',
    name: 'Canyoning Fleurs Jaunes',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1587547131116-a0655a526190?auto=format&fit=crop&w=900&q=80',
    rating: 4.8,
    review_count: 88,
    min_price: 65,
    open_now: false,
    description: 'Descente sportive dans le cirque de Cilaos.',
    updated_at: '2026-03-10T11:15:00Z',
    location: { lat: -21.130, lon: 55.456, city: 'Cilaos', postcode: '97413', address: 'Route d Ilet a Cordes' },
    render: { price: '65 EUR / pers', rating: '4.8 / 5', updated_at: 'Mis a jour le 10 mars 2026' },
  },
  {
    id: 'HOTRUN0000000104',
    type: 'HOT',
    name: 'Le Vieux Cep',
    status: 'published',
    image: 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?auto=format&fit=crop&w=900&q=80',
    rating: 4.4,
    review_count: 210,
    min_price: 90,
    open_now: true,
    description: 'Hebergement de charme avec vue sur le Piton des Neiges.',
    updated_at: '2026-03-10T11:15:00Z',
    location: { lat: -21.133, lon: 55.470, city: 'Cilaos', postcode: '97413', address: 'Village de Cilaos' },
    render: { price: 'De 90 a 150 EUR', rating: '4.4 / 5', updated_at: 'Mis a jour le 10 mars 2026' },
  },
  // Two draft cards used in demo mode to validate the editor-only status
  // filter: a tourism_agent persona must NOT see them, an org_admin / owner
  // / super_admin persona must see them when "Brouillon" is checked.
  {
    id: 'HOTRUN0000000201',
    type: 'HOT',
    name: 'Domaine Volcanique (en redaction)',
    status: 'draft',
    image: 'https://images.unsplash.com/photo-1542314831-068cd1dbfeeb?auto=format&fit=crop&w=900&q=80',
    rating: null,
    review_count: 0,
    min_price: null,
    open_now: null,
    description: 'Fiche en cours de redaction, non encore publiee.',
    updated_at: '2026-03-12T08:30:00Z',
    location: { lat: -21.234, lon: 55.612, city: 'Saint-Joseph', postcode: '97480', address: 'Route du volcan' },
    render: { updated_at: 'Brouillon mis a jour le 12 mars 2026' },
  },
  {
    id: 'RESRUN0000000202',
    type: 'RES',
    name: 'Table des Hauts (brouillon)',
    status: 'draft',
    image: 'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=900&q=80',
    rating: null,
    review_count: 0,
    min_price: null,
    open_now: null,
    description: 'Etablissement en cours de creation pour la prochaine saison.',
    updated_at: '2026-03-13T15:45:00Z',
    location: { lat: -21.205, lon: 55.626, city: 'Le Tampon', postcode: '97430', address: 'Avenue principale' },
    render: { updated_at: 'Brouillon mis a jour le 13 mars 2026' },
  },
];

// Dates d'exemple relatives au jour : une date figée finirait par passer et disparaître.
function demoDay(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

export const mockEventDates: Record<string, Array<{ event_start_date: string; event_end_date: string }>> = {
  EVTRUN000000005: [{ event_start_date: demoDay(14), event_end_date: demoDay(16) }],
};

export const mockObjectDetails: Record<string, ObjectDetail> = {
  HOTRUN0000000001: {
    id: 'HOTRUN0000000001',
    name: 'Hotel Basalte & Lagon',
    type: 'HOT',
    raw: {
      description: 'Hotel panoramique avec spa, grande capacite et vue sur l ocean.',
      descriptions: { fr: 'Hotel panoramique avec spa, grande capacite et vue sur l ocean.' },
      location: { lat: -21.135, lon: 55.472, address: 'Front de mer, Saint-Pierre' },
      // Meme forme que le vif (get_object_with_deep_data / get_object_resource) :
      // nourrit la pastille de nature de l'en-tete du tiroir (parseTaxonomyEyebrow).
      taxonomy: {
        domains: [
          {
            domain: 'taxonomy_hot',
            domain_name: 'Taxonomie HOT',
            path: [
              { code: 'hotellerie', name: 'Hotellerie', depth: 0 },
              { code: 'hotel_de_charme', name: 'Hotel de charme', depth: 1 },
            ],
            assigned_node: { code: 'hotel_de_charme', name: 'Hotel de charme', depth: 1 },
          },
        ],
      },
      contacts: [
        { id: 'cnt-1', label: 'Reception', kind: 'phone', value: '+262 262 10 10 10' },
        { id: 'cnt-2', label: 'Reservations', kind: 'email', value: 'resa@basalte-lagon.re' },
      ],
      actors: [
        { id: 'act-1', name: 'Marie Rivage', role: 'Gerante' },
        { id: 'act-2', name: 'Oceane Accueil', role: 'Responsable accueil' },
      ],
      org_links: [
        { id: 'org-1', name: 'Office Sud Premium', link_type: 'Commercialisation' },
      ],
      media: [
        { id: 'med-1', url: mockCards[0].image, title: 'Facade', tags: ['facade', 'public'] },
        { id: 'med-2', url: mockCards[0].image, title: 'Spa', tags: ['spa', 'interne'] },
      ],
      opening_times: [
        { label: 'Haute saison', slots: ['00:00-23:59'], weekdays: ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'] },
        { label: 'Navette aeroport', slots: ['07:00-21:00'], weekdays: ['lun', 'mer', 'ven'] },
      ],
      prices: [
        { label: 'Chambre double', amount: 149, currency: 'EUR', period_label: 'Tarif standard' },
        { label: 'Suite ocean', amount: 235, currency: 'EUR', period_label: 'Vacances scolaires' },
      ],
      legal_records: [
        {
          label: 'Licence exploitation',
          status: 'active',
          document_id: 'doc-lic-2026',
          validity_mode: 'fixed_end_date',
          days_until_expiry: '294',
          delivered_at: '2026-02-10',
        },
        {
          label: 'Assurance RC Pro',
          status: 'Renouvellement requis',
          document_id: 'doc-ins-2025',
          validity_mode: 'fixed_end_date',
          days_until_expiry: '18',
          delivered_at: '2025-04-02',
        },
      ],
      room_types: [
        { id: 'room-1', name: 'Chambre standard', capacity_adults: 2, beds: '1 queen', quantity: 18 },
        { id: 'room-2', name: 'Suite famille', capacity_adults: 4, beds: '2 queen', quantity: 6 },
      ],
      meeting_rooms: [
        { id: 'meet-1', name: 'Salle Basalte', capacity_theatre: 60, capacity_classroom: 24, equipment: ['wifi', 'projecteur', 'visioconference'] },
      ],
      memberships: [
        {
          id: 'member-1',
          name: 'Club Hebergement Premium',
          tier: 'Gold',
          status: 'Active',
          invoice_status: 'Payee',
          visibility_impact: 'Visibilite boostee',
          expires_at: '2026-12-31',
        },
      ],
      external_ids: [
        {
          id: 'sync-1',
          source: 'APIDAE',
          external_id: 'api-974-HOT-1001',
          status: 'Synced',
          last_sync_at: '2026-03-11 06:20',
          note: 'Derniere publication sans conflit',
        },
        {
          id: 'sync-2',
          source: 'Tourinsoft',
          external_id: 'ts-1001',
          status: 'Pending review',
          last_sync_at: '2026-03-10 22:45',
          note: 'Description en attente de validation',
        },
      ],
    },
  },
  RESRUN0000000002: {
    id: 'RESRUN0000000002',
    name: 'Le Comptoir des Epices',
    type: 'RES',
    raw: {
      description: 'Cuisine locale creative, terrasse, service midi et soir.',
      descriptions: { fr: 'Cuisine locale creative, terrasse, service midi et soir.' },
      location: { lat: -21.283, lon: 55.411, address: 'Rue des filaos, Etang-Sale' },
      contacts: [
        { id: 'cnt-3', label: 'Salle', kind: 'phone', value: '+262 262 22 22 22' },
      ],
      actors: [
        { id: 'act-3', name: 'Claire Epices', role: 'Cheffe proprietaire' },
      ],
      org_links: [
        { id: 'org-2', name: 'Collectif Tables du Sud', link_type: 'Reseau gourmet' },
      ],
      media: [{ id: 'med-3', url: mockCards[1].image, title: 'Salle', tags: ['salle', 'public'] }],
      opening_times: [
        { label: 'Service midi', slots: ['12:00-14:30'], weekdays: ['mar', 'mer', 'jeu', 'ven', 'sam', 'dim'] },
        { label: 'Service soir', slots: ['19:00-22:30'], weekdays: ['jeu', 'ven', 'sam'] },
      ],
      prices: [
        { label: 'Menu signature', amount: 28, currency: 'EUR', period_label: 'Carte toute l annee' },
        { label: 'Accord mets & vins', amount: 44, currency: 'EUR', period_label: 'Soiree degustation' },
      ],
      legal_records: [
        {
          label: 'Licence restaurant',
          status: 'Renouvellement requis',
          document_id: 'doc-rest-2025',
          validity_mode: 'fixed_end_date',
          days_until_expiry: '14',
          delivered_at: '2025-05-12',
        },
      ],
      room_types: [],
      meeting_rooms: [
        { id: 'meet-2', name: 'Salon prive Safran', capacity_theatre: 24, capacity_classroom: 12, equipment: ['ecran', 'wifi'] },
      ],
      memberships: [
        {
          id: 'member-2',
          name: 'Collectif Tables du Sud',
          tier: 'Decouverte',
          status: 'Renewal required',
          invoice_status: 'Paiement en retard',
          visibility_impact: 'Visibilite bientot masquee',
          expires_at: '2026-03-31',
        },
      ],
      external_ids: [
        {
          id: 'sync-3',
          source: 'Google Business Profile',
          external_id: 'gbp-comptoir-epices',
          status: 'Synced',
          last_sync_at: '2026-03-11 05:50',
          note: 'Horaires conformes',
        },
      ],
    },
  },
  // D18 — l'ITI de démo porte un tracé GeoJSON + étapes numérotées, comme le
  // RPC réel (`itinerary.track` p_track_format:'geojson' ; stages lng/lat §111).
  ITIRUN000000003: {
    id: 'ITIRUN000000003',
    name: 'Sentier des Trois Cascades',
    type: 'ITI',
    raw: {
      description: 'Itineraire forestier avec denivele moyen et panorama volcanique.',
      location: { lat: -21.12931941062737, lon: 55.455478307663036, address: 'Depart au belvedere, Cilaos' },
      // Illustrations de démo uniquement : elles ne documentent pas le lieu réel.
      media: [
        {
          id: 'demo-iti-landscape',
          type_code: 'photo',
          url: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1100&q=85',
          title: 'Illustration — paysage et point de vue',
          description: 'Photo d’illustration : paysage et point de vue',
          credit: 'Unsplash — illustration de démonstration',
          visibility: 'public',
          is_main: true,
          position: 0,
        },
        {
          id: 'demo-iti-waterfall',
          type_code: 'photo',
          url: 'https://images.unsplash.com/photo-1433086966358-54859d0ed716?auto=format&fit=crop&w=1100&q=85',
          title: 'Illustration — cascade et végétation',
          description: 'Photo d’illustration : cascade et végétation',
          credit: 'Unsplash — illustration de démonstration',
          visibility: 'public',
          position: 1,
        },
        {
          id: 'demo-iti-forest',
          type_code: 'photo',
          url: 'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1100&q=85',
          title: 'Illustration — sentier en forêt',
          description: 'Photo d’illustration : sentier en forêt',
          credit: 'Unsplash — illustration de démonstration',
          visibility: 'public',
          position: 2,
        },
      ],
      itinerary: {
        distance_km: 8.4,
        duration_min: 192,
        difficulty_level: 3,
        is_loop: true,
        track_format: 'geojson',
        track: JSON.stringify({
          type: 'LineString',
          coordinates: [
            [55.4555, -21.1293],
            [55.4611, -21.1264],
            [55.4682, -21.1289],
            [55.4741, -21.1342],
            [55.4718, -21.1408],
            [55.4643, -21.1431],
            [55.4574, -21.1389],
            [55.4542, -21.1331],
            [55.4555, -21.1293],
          ],
        }),
      },
      itinerary_details: {
        stages: [
          {
            id: 'stage-1', position: 1, name: 'Belvedere de depart', lat: -21.1293, lng: 55.4555,
            description: 'Point de départ du parcours, au belvédère.',
            media: [{ id: 'demo-stage-1-landscape', media_id: 'demo-iti-landscape', position: 0 }],
          },
          {
            id: 'stage-2', position: 2, name: 'Premiere cascade', lat: -21.1342, lng: 55.4741,
            description: 'La cascade marque une pause au cœur du parcours. Depuis le sentier, une ouverture dans la végétation permet de profiter du point de vue.',
            media: [
              { id: 'demo-stage-2-waterfall', media_id: 'demo-iti-waterfall', position: 0 },
              { id: 'demo-stage-2-forest', media_id: 'demo-iti-forest', position: 1 },
            ],
          },
          {
            id: 'stage-3', position: 3, name: 'Retour par la foret', lat: -21.1431, lng: 55.4643,
            description: 'Dernière étape avant le retour au départ.',
            media: [],
          },
        ],
      },
    },
  },
};

export const mockPendingChanges: PendingChangeItem[] = [
  {
    id: 'chg-demo-lieudit',
    manualApply: true,
    objectId: 'HOTRUN0000000001',
    objectName: 'Hotel Basalte & Lagon',
    author: 'Jean Martin · Prestataire',
    field: 'lieu_dit',
    before: 'Bras-Long',
    after: 'Bras Long',
    submittedAt: '2026-03-12 14:30',
  },
  {
    id: 'chg-1',
    objectId: 'HOTRUN0000000001',
    objectName: 'Hotel Basalte & Lagon',
    author: 'Jean Martin',
    field: 'description',
    before: 'Hotel panoramique avec spa.',
    after: 'Hotel panoramique avec spa, navette aeroport et espace famille.',
    submittedAt: '2026-03-11 09:20',
  },
  {
    id: 'chg-2',
    objectId: 'RESRUN0000000002',
    manualApply: false,
    objectName: 'Le Comptoir des Epices',
    author: 'Claire Robert',
    field: 'opening_times',
    before: 'Ferme le lundi.',
    after: 'Ouvert le lundi midi pendant les vacances scolaires.',
    submittedAt: '2026-03-10 16:05',
  },
];

// Dates de démo RELATIVES à aujourd'hui : le kanban ouvre sur une fenêtre glissante
// -15/+15 jours (16w). Des dates figées rendraient la démonstration vide dès la quinzaine
// suivante — un tableau vide se lit comme une panne, pas comme un filtre.
// Sert aux DEUX bases de la période (échéance ET création), d'où le nom générique.
// Offsets de CRÉATION choisis pour que la bascule Échéance→Création se VOIE en démo :
// task-3 (sans échéance, donc simple échappée sous « Échéance ») est créée il y a 40 jours
// et sort donc de la fenêtre -15/+15 dès qu'on bascule. Un jeu d'offsets tous dans la
// fenêtre ferait lire le sélecteur comme inerte.
const DEMO_DAY_MS = 86_400_000;
const demoDate = (offsetDays: number): string => new Date(Date.now() + offsetDays * DEMO_DAY_MS).toISOString();

export const mockCrmTasks: CrmTask[] = [
  // §66 — task-1 illustre une tâche LIÉE à une interaction encore ouverte (badge + prompt de clôture).
  // 16w — task-1 porte DEUX assignés (le cas multi de la maquette) ; task-3 est celle d'un
  // collègue (elle n'apparaît que sous « Toutes les personnes ») ET illustre un créateur
  // inconnu (« Créateur inconnu » sur la carte), comme les tâches nées d'un incident.
  { id: 'task-1', objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', actorId: 'actor-1', actorName: 'Mme Marie Hoarau', title: 'Rappeler le directeur', description: null, status: 'todo', priority: 'high', dueAt: demoDate(-2), createdAt: demoDate(-5), assignees: [{ userId: 'usr-local-marie', displayName: 'Marie D.' }, { userId: 'usr-local-jean', displayName: 'Jean P.' }], createdById: 'usr-local-marie', createdByName: 'Marie D.', ownerId: 'usr-local-marie', ownerName: 'Marie', relatedInteractionId: 'int-1', relatedInteractionSubject: 'Demande de visite guidée', relatedInteractionStatus: 'new', documents: [] },
  { id: 'task-2', objectId: 'obj-2', objectName: 'Le Comptoir des Epices', actorId: null, actorName: null, title: 'Valider le contrat photo', description: null, status: 'in_progress', priority: 'medium', dueAt: demoDate(1), createdAt: demoDate(-10), assignees: [{ userId: 'usr-local-marie', displayName: 'Marie D.' }], createdById: 'usr-local-jean', createdByName: 'Jean P.', ownerId: 'usr-local-marie', ownerName: 'Marie', relatedInteractionId: null, relatedInteractionSubject: null, relatedInteractionStatus: null, documents: [] },
  { id: 'task-3', objectId: 'obj-3', objectName: 'Sentier des Trois Cascades', actorId: null, actorName: null, title: 'Confirmer les horaires d hiver', description: null, status: 'done', priority: 'low', dueAt: null, createdAt: demoDate(-40), assignees: [{ userId: 'usr-local-luc', displayName: 'Luc T.' }], createdById: null, createdByName: null, ownerId: 'usr-local-luc', ownerName: 'Luc', relatedInteractionId: null, relatedInteractionSubject: null, relatedInteractionStatus: null, documents: [] },
];

// Timeline CRM mock — topicCodes = vrais codes seedés (ref_code, domaine demand_topic) : demande_de_visite, modification_infos_bdd.
export const mockCrmTimeline: CrmTimelinePage = {
  items: [
    { id: 'evt-1', actorId: 'actor-1', objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', interactionType: 'call', direction: 'outbound', status: 'new', subject: 'Appel de suivi', body: 'Besoin d une nouvelle photo facade.', occurredAt: '2026-06-11T11:12:00Z', actorName: 'M. Payet', topicCode: null, topicName: null, sentimentCode: 'positif', sentimentName: 'Positif', ownerName: 'Marie', source: 'bertel_ui', interlocutorEmail: null, resolvedAt: null, replies: [{ id: 'evt-1-r1', interactionType: 'note', body: 'Photo recue, a integrer.', occurredAt: '2026-06-11T14:00:00Z', createdAt: '2026-06-11T14:01:00Z', sentimentCode: null, sentimentName: null, ownerName: 'Marie', interlocutorEmail: null, source: 'bertel_ui' }] },
    { id: 'evt-2', actorId: 'actor-2', objectId: 'obj-2', objectName: 'Le Comptoir des Epices', interactionType: 'email', direction: 'outbound', status: 'resolved', subject: 'Validation tarifs 2026', body: 'Mail envoye pour validation des tarifs 2026.', occurredAt: '2026-06-11T09:40:00Z', actorName: null, topicCode: 'modification_infos_bdd', topicName: 'Modification infos BDD', sentimentCode: null, sentimentName: null, ownerName: 'Luc', source: 'bertel_ui', interlocutorEmail: null, resolvedAt: '2026-06-11T10:00:00Z', replies: [] },
  ],
  hasMore: false,
};

// Annuaire CRM acteur-centré mock (§61) — 3 acteurs liés aux objets des mocks tasks/timeline
// (obj-1/obj-2/obj-3). actor-1 couvre le cas multi-établissements + rôle principal.
export const mockCrmDirectory: CrmDirectoryEntry[] = [
  {
    actorId: 'actor-1',
    displayName: 'Mme Marie Hoarau',
    photoUrl: null,
    objects: [
      { objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', objectType: 'HOT', roleName: 'Gérante', isPrimary: true },
      { objectId: 'obj-2', objectName: 'Le Comptoir des Epices', objectType: 'RES', roleName: 'Propriétaire', isPrimary: false },
    ],
    objectCount: 2,
    interactionCount: 9,
    interactions12m: 4,
    lastInteractionAt: '2026-06-11T11:12:00Z',
    lastInteractionType: 'call',
    lastInteractionSubject: 'Appel de suivi',
    lastInteractionObjectName: 'Hotel Basalte & Lagon',
    // Forme `{code, name}` (contrat list_crm_directory) — le code pilote la teinte (parité fiche).
    topTopics: [
      { code: 'demande_de_visite', name: 'Demande de visite' },
      { code: 'modification_infos_bdd', name: 'Modification infos BDD' },
    ],
  },
  {
    actorId: 'actor-2',
    displayName: 'SARL Basalte & Lagon',
    photoUrl: null,
    objects: [
      { objectId: 'obj-1', objectName: 'Hotel Basalte & Lagon', objectType: 'HOT', roleName: 'Exploitant', isPrimary: false },
    ],
    objectCount: 1,
    interactionCount: 3,
    interactions12m: 1,
    lastInteractionAt: '2026-03-24T09:00:00Z',
    lastInteractionType: 'email',
    lastInteractionSubject: 'Renouvellement adhésion',
    lastInteractionObjectName: null,
    topTopics: [{ code: 'modification_infos_bdd', name: 'Modification infos BDD' }],
  },
  {
    actorId: 'actor-3',
    displayName: 'M. Paul Técher',
    photoUrl: null,
    objects: [
      { objectId: 'obj-3', objectName: 'Sentier des Trois Cascades', objectType: 'ITI', roleName: 'Référent', isPrimary: true },
    ],
    objectCount: 1,
    interactionCount: 1,
    interactions12m: 1,
    lastInteractionAt: '2026-06-02T10:00:00Z',
    lastInteractionType: 'visit',
    lastInteractionSubject: 'Visite terrain',
    lastInteractionObjectName: 'Sentier des Trois Cascades',
    topTopics: [],
  },
];

export const mockAuditQuestions: AuditQuestion[] = [
  { id: 'q-1', label: 'Signaletique visible depuis la route', score: 4 },
  { id: 'q-2', label: 'Accessibilite PMR conforme', score: 3 },
  { id: 'q-3', label: 'Photos de controle prises', note: 'Facade et accueil' },
];

export const mockPublicationCards: PublicationCard[] = [
  { id: 'pub-1', title: 'Guide Hebergements Sud', lane: 'brief', page: 12 },
  { id: 'pub-2', title: 'Carnet Restaurants', lane: 'layout', page: 6 },
  { id: 'pub-3', title: 'Top 20 Randonnees', lane: 'ready', page: 18 },
];

export const mockPresence: PresenceMember[] = [
  { userId: 'usr-1', name: 'Marie', avatar: 'MA', color: '#ff7b54' },
  { userId: 'usr-2', name: 'Jean', avatar: 'JE', color: '#4cb3ff' },
  { userId: 'usr-3', name: 'Lina', avatar: 'LI', color: '#78c67a' },
];

function matchesBucket(card: ObjectCard, bucket: ExplorerBucketKey): boolean {
  return getBackendTypesForBucket(bucket).includes(String(card.type).toUpperCase() as BackendObjectTypeCode);
}

export function filterMockCards(filters: ExplorerFilters, bucket?: ExplorerBucketKey): ObjectCard[] {
  const normalizedFilters = normalizeExplorerFilters(filters);
  const buckets = bucket ? [bucket] : getEffectiveSelectedBuckets(normalizedFilters.selectedBuckets);
  const search = normalizedFilters.common.search.trim().toLowerCase();
  const cities = normalizedFilters.common.cities.map((c) => c.trim().toLowerCase()).filter(Boolean);
  const lieuDit = normalizedFilters.common.lieuDit.trim().toLowerCase();
  const accessibilityByObject: Record<string, { types: ExplorerFilters['common']['accessibilityDisabilityTypesAny']; amenities: string[] }> = {
    HOTRUN0000000001: { types: ['motor', 'hearing'], amenities: ['acc_pmr_parking', 'acc_step_removal', 'acc_magnetic_loop'] },
    RESRUN0000000002: { types: ['motor', 'cognitive'], amenities: ['acc_step_removal', 'acc_falc_docs'] },
  };
  const sustainabilityByObject: Record<string, { categories: string[]; actions: string[] }> = {
    HOTRUN0000000001: {
      categories: ['CAT_ENERGY', 'CAT_WASTE'],
      actions: ['MA_LOW_ENERGY_LIGHTING', 'MA_DURABLE_GOODS_REUSE'],
    },
    RESRUN0000000002: {
      categories: ['CAT_PROC', 'CAT_WASTE'],
      actions: ['MA_LOCAL_ORGANIC_FAIRTRADE_FOOD', 'MA_SORTING_BINS'],
    },
    ACTRUN000000004: {
      categories: ['CAT_MOBILITY'],
      actions: ['MA_BIKE_PARKING'],
    },
  };

  const filtered = mockCards.filter((card) => {
    const bucketMatches = buckets.some((candidate) => matchesBucket(card, candidate));
    const searchMatches =
      search.length === 0 ||
      card.name.toLowerCase().includes(search) ||
      (card.description ?? '').toLowerCase().includes(search) ||
      (card.location?.city ?? '').toLowerCase().includes(search);
    const cityMatches = cities.length === 0 || cities.includes((card.location?.city ?? '').toLowerCase());
    const lieuDitMatches = lieuDit.length === 0 || (card.location?.lieu_dit ?? '').toLowerCase().includes(lieuDit);
    const openMatches = !normalizedFilters.common.openNow || card.open_now === true;
    const petsMatches = !normalizedFilters.common.petsAccepted || card.id === 'HOTRUN0000000001';
    const accessibility = accessibilityByObject[card.id] ?? { types: [], amenities: [] };
    const hasAccessibilityFilter =
      normalizedFilters.common.pmr ||
      normalizedFilters.common.accessibilityDisabilityTypesAny.length > 0 ||
      normalizedFilters.common.accessibilityAmenityCodesAny.length > 0;
    const pmrMatches =
      !hasAccessibilityFilter ||
      (accessibility.amenities.length > 0 &&
        (normalizedFilters.common.accessibilityDisabilityTypesAny.length === 0 ||
          accessibility.types.some((type) => normalizedFilters.common.accessibilityDisabilityTypesAny.includes(type))) &&
        (normalizedFilters.common.accessibilityAmenityCodesAny.length === 0 ||
          accessibility.amenities.some((code) => normalizedFilters.common.accessibilityAmenityCodesAny.includes(code))));
    const sustainability = sustainabilityByObject[card.id] ?? { categories: [], actions: [] };
    const hasSustainabilityFilter =
      normalizedFilters.common.sustainable ||
      normalizedFilters.common.sustainabilityCategoryCodesAny.length > 0 ||
      normalizedFilters.common.sustainabilityActionCodesAny.length > 0;
    const sustainabilityMatches =
      !hasSustainabilityFilter ||
      (sustainability.actions.length > 0 &&
        (normalizedFilters.common.sustainabilityCategoryCodesAny.length === 0 ||
          sustainability.categories.some((code) => normalizedFilters.common.sustainabilityCategoryCodesAny.includes(code))) &&
        (normalizedFilters.common.sustainabilityActionCodesAny.length === 0 ||
          sustainability.actions.some((code) => normalizedFilters.common.sustainabilityActionCodesAny.includes(code))));
    if (
      !bucketMatches ||
      !searchMatches ||
      !cityMatches ||
      !lieuDitMatches ||
      !openMatches ||
      !petsMatches ||
      !pmrMatches ||
      !sustainabilityMatches
    ) {
      return false;
    }

    if (bucket === 'ITI') {
      const distance = card.id === 'ITIRUN000000003' ? 8.4 : null;
      const duration = card.id === 'ITIRUN000000003' ? 3.2 : null;
      const difficulty = card.id === 'ITIRUN000000003' ? 3 : null;
      const isLoop = card.id === 'ITIRUN000000003';

      if (normalizedFilters.iti.isLoop != null && normalizedFilters.iti.isLoop !== isLoop) {
        return false;
      }
      if (normalizedFilters.iti.difficultyMin != null && (difficulty == null || difficulty < normalizedFilters.iti.difficultyMin)) {
        return false;
      }
      if (normalizedFilters.iti.difficultyMax != null && (difficulty == null || difficulty > normalizedFilters.iti.difficultyMax)) {
        return false;
      }
      if (normalizedFilters.iti.distanceMinKm != null && (distance == null || distance < normalizedFilters.iti.distanceMinKm)) {
        return false;
      }
      if (normalizedFilters.iti.distanceMaxKm != null && (distance == null || distance > normalizedFilters.iti.distanceMaxKm)) {
        return false;
      }
      if (normalizedFilters.iti.durationMinH != null && (duration == null || duration < normalizedFilters.iti.durationMinH)) {
        return false;
      }
      if (normalizedFilters.iti.durationMaxH != null && (duration == null || duration > normalizedFilters.iti.durationMaxH)) {
        return false;
      }
    }

    return true;
  });

  return sortExplorerCards(applyFrontendOnlyExplorerFilters(filtered, normalizedFilters));
}
