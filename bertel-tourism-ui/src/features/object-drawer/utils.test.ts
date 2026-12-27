import { mockObjectDetails } from '../../data/mock';
import {
  formatOpeningTime,
  getOpeningYearTimelineSegment,
  isOpeningPeriodAllYears,
  parseActors,
  parseCapacities,
  parseContacts,
  parseWebChannels,
  parseExternalSyncs,
  parseGroupPolicy,
  parseItinerarySummary,
  parseMedia,
  parseMemberships,
  parseOpenings,
  parsePetPolicy,
  parsePrices,
  parseMeetingRooms,
  parseRelatedObjects,
  parseRoomTypes,
  parseTaxonomyEyebrow,
  parseTaxonomyGroups,
} from './utils';

describe('object drawer utils', () => {
  it.each(['Taxonomie COM', 'taxonomy_com', undefined])('names category groups and domains for legacy label %s without showing a technical source', (domainName) => {
    const domain = {
      id: 'assignment-1', domain: 'taxonomy_com', domain_name: domainName,
      assigned_node: { id: 'shop-1', code: 'local_crafts', name: 'Artisanat local' },
      source: 'migration_taxonomy',
    };

    const groups = parseTaxonomyGroups({ taxonomy: { domains: [domain] } });
    const categories = groups.find((group) => group.key === 'taxonomy');

    expect(categories).toEqual({
      key: 'taxonomy', title: 'Catégories', items: [{ id: 'assignment-1', label: 'Artisanat local', meta: 'Commerces' }],
    });
    expect(domain.source).toBe('migration_taxonomy');
    expect(domain.domain_name).toBe(domainName);
    expect(domain.assigned_node.code).toBe('local_crafts');
  });

  it('parses memberships from structured object payloads', () => {
    const raw = (mockObjectDetails.HOTRUN0000000001.raw ?? {}) as Record<string, unknown>;
    const memberships = parseMemberships(raw);

    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({
      name: 'Club Hebergement Premium',
      tier: 'Gold',
      status: 'Active',
    });
  });

  it('parses external sync references from structured object payloads', () => {
    const raw = (mockObjectDetails.HOTRUN0000000001.raw ?? {}) as Record<string, unknown>;
    const syncItems = parseExternalSyncs(raw);

    expect(syncItems).toHaveLength(2);
    expect(syncItems[0]).toMatchObject({
      source: 'APIDAE',
      externalId: 'api-974-HOT-1001',
      status: 'Synced',
    });
  });

  it('parses deep-data actors and nested contacts', () => {
    const raw = {
      actors: [
        {
          id: 'actor-1',
          display_name: 'Jean Dupont',
          role: { code: 'manager', name: 'Gestionnaire' },
          contacts: [
            {
              id: 'contact-1',
              kind: { code: 'email', name: 'Email' },
              role: { code: 'work', name: 'Professionnel' },
              value: 'jean@example.com',
            },
          ],
        },
      ],
    } as Record<string, unknown>;

    const actors = parseActors(raw);

    expect(actors).toHaveLength(1);
    expect(actors[0]).toMatchObject({
      name: 'Jean Dupont',
      role: 'Gestionnaire',
    });
    expect(actors[0].contacts).toContain('Professionnel: jean@example.com');
  });

  it('§208 — contacts_restricted est distinct de « pas de contact saisi »', () => {
    const [restricted] = parseActors({ actors: [{ id: 'a1', display_name: 'X', contacts: [], contacts_restricted: true }] });
    const [empty] = parseActors({ actors: [{ id: 'a2', display_name: 'Y', contacts: [] }] });
    expect(restricted.contactsRestricted).toBe(true);
    expect(empty.contactsRestricted).toBe(false);
  });

  it('flattens nested price periods and opening schedules from backend payloads', () => {
    const raw = {
      object_prices: [
        {
          kind: { name: 'Chambre double' },
          currency_code: 'EUR',
          object_price_periods: [
            {
              amount: 180,
              start_date: '2026-07-01',
              end_date: '2026-08-31',
              conditions: 'Haute saison',
            },
          ],
        },
      ],
      opening_periods: [
        {
          label: 'Vacances',
          date_start: '2026-07-01',
          date_end: '2026-08-31',
          opening_schedules: [
            {
              schedule_type: { name: 'Hebdomadaire' },
              opening_time_periods: [
                {
                  opening_time_period_weekdays: [
                    { weekday: { code: 'mon', name: 'Lundi' } },
                    { weekday: { code: 'tue', name: 'Mardi' } },
                  ],
                  opening_time_frames: [
                    { start_time: '09:00', end_time: '18:00' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    } as Record<string, unknown>;

    const prices = parsePrices(raw);
    const openings = parseOpenings(raw);

    expect(prices).toHaveLength(1);
    expect(prices[0]).toMatchObject({
      label: 'Chambre double',
      amount: '180',
      currency: 'EUR',
    });
    expect(prices[0].details).toContain('Haute saison');

    expect(openings).toHaveLength(1);
    expect(openings[0].slots).toContain('09:00–18:00');
    expect(openings[0].weekdays).toContain('Lundi');
  });

  // Audit 3.4 : deux tarifs voisins se distinguent par ce qu'ils disent, pas par hasard.
  it('dit ce qui distingue deux tarifs voisins (conditions, validité, type, fourchette)', () => {
    const lines = parsePrices({
      prices: [
        { kind: { code: 'adulte', name: 'Adulte' }, unit: { name: 'Par personne' }, amount: 12, indication_code: 'principal', periods: [] },
        { kind: { code: 'adulte', name: 'Adulte' }, unit: { name: 'Par personne' }, amount: 8, amount_max: 10, indication_code: 'pack', conditions: 'Groupe de 10 et plus', valid_from: '2026-07-01', valid_to: '2026-08-31' },
        { kind: { code: 'groupe', name: 'Groupe' }, amount: null, indication_code: 'devis' },
        { kind: { code: 'gratuit', name: 'Gratuit' }, amount: null },
      ],
    });

    expect(lines[0]).toMatchObject({ label: 'Adulte', amount: '12', periodLabel: '', details: ['Par personne'] });
    expect(lines[1]).toMatchObject({ amount: '8', amountMax: '10', periodLabel: '01/07/2026 – 31/08/2026', details: ['Par personne', 'Pack / forfait', 'Groupe de 10 et plus'] });
    expect(lines[2]).toMatchObject({ amountLabel: 'Sur devis', details: [] });
    expect(lines[3]).toMatchObject({ amountLabel: 'Gratuit' });
  });

  it('écrit les périodes en dates françaises sans les répéter', () => {
    const [dated, noted] = parsePrices({
      prices: [{
        label: 'Chambre',
        amount: 90,
        periods: [
          { start_date: '2026-07-01', end_date: '2026-08-31' },
          { start_date: '2026-09-01', note: 'Arrière-saison', start_time: '18:00:00', end_time: '22:00:00' },
        ],
      }],
    });

    expect(dated).toMatchObject({ periodLabel: '01/07/2026 – 31/08/2026', details: [] });
    expect(noted).toMatchObject({ periodLabel: 'Arrière-saison', details: ['À partir du 01/09/2026', '18:00 – 22:00'] });
  });

  it('formats opening times without seconds and treats all-year periods as full-year coverage', () => {
    expect(formatOpeningTime('11:00:00')).toBe('11:00');
    expect(formatOpeningTime('11:00')).toBe('11:00');
    expect(formatOpeningTime(null)).toBe('');

    const raw = {
      opening_times: {
        periods_current: [
          {
            all_years: true,
            date_start: null,
            date_end: null,
            weekday_slots: {
              monday: [
                { start: '11:00:00', end: '13:00:00' },
                { start: '18:00:00', end: '22:00:00' },
              ],
            },
          },
        ],
      },
    } as Record<string, unknown>;

    const period = (raw.opening_times as { periods_current: Record<string, unknown>[] }).periods_current[0];
    const openings = parseOpenings(raw);

    expect(isOpeningPeriodAllYears(period)).toBe(true);
    expect(openings).toHaveLength(1);
    expect(openings[0]).toMatchObject({
      allYears: true,
      startDate: '',
      endDate: '',
      label: 'Toute l\'année',
    });
    expect(openings[0].weekdaySlots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          weekday: 'Lundi',
          slots: ['11:00–13:00', '18:00–22:00'],
        }),
      ]),
    );
    expect(getOpeningYearTimelineSegment(openings[0])).toEqual({ left: 0, width: 100 });
    expect(openings[0].slots.join(' ')).not.toMatch(/:\d{2}:\d{2}/);
  });

  it('keeps a day open without times ([]) and leaves out the days that are not sent', () => {
    const [opening] = parseOpenings({
      opening_times: {
        periods_current: [
          {
            all_years: true,
            weekday_slots: { monday: [], friday: [{ start: '09:00:00', end: '12:00:00' }] },
          },
        ],
      },
    });

    expect(opening.weekdaySlots).toEqual([
      { weekday: 'Lundi', slots: [] },
      { weekday: 'Vendredi', slots: ['09:00–12:00'] },
    ]);
    expect(opening.weekdays).toEqual(['Lundi', 'Vendredi']);
  });

  it('does not count a time period marked closed as an open day', () => {
    const [opening] = parseOpenings({
      opening_periods: [
        {
          label: 'Vacances',
          opening_schedules: [
            {
              opening_time_periods: [
                { closed: true, opening_time_period_weekdays: [{ weekday: { code: 'mon', name: 'Lundi' } }] },
                { closed: false, opening_time_period_weekdays: [{ weekday: { code: 'tue', name: 'Mardi' } }] },
              ],
            },
          ],
        },
      ],
    });

    expect(opening.weekdaySlots).toEqual([{ weekday: 'Mardi', slots: [] }]);
    expect(opening.weekdays).toEqual(['Mardi']);
  });

  it('parses taxonomy groups, media metadata and capacity arrays', () => {
    const raw = {
      media: [
        {
          id: 'media-main',
          url: 'https://example.com/main.jpg',
          title: 'Facade ocean',
          is_main: true,
          credit: 'Studio Rivage',
          visibility: 'public',
          position: 2,
          tags: [{ name: 'facade' }, 'premium'],
        },
        {
          id: 'media-secondary',
          url: 'https://example.com/secondary.jpg',
          title: 'Piscine',
          position: 1,
        },
      ],
      capacity: [
        { code: { name: 'Personnes' }, value: 120 },
        { label: 'Chambres', count: 28 },
      ],
      tags: [{ id: 'tag-1', name: 'Vue mer' }],
      classifications: [{ id: 'class-1', scheme: 'gites_epics', value: '3' }],
      sustainability_action_labels: [
        { label: { value_name: 'Clef verte', scheme_name: 'Eco' }, action: { name: 'Gestion eau' } },
      ],
      environment_tags: [{ id: 'env-1', name: 'Littoral' }],
      payment_methods: [{ id: 'pay-1', name: 'CB' }],
      languages: [{ id: 'lang-1', name: 'Francais' }],
      practices: [{ id: 'prac-1', name: 'Bien-etre' }],
      pet_policy: { accepted: true, note: 'Supplement menage' },
    } as Record<string, unknown>;

    const media = parseMedia(raw);
    const capacities = parseCapacities(raw);
    const groups = parseTaxonomyGroups(raw);
    const petPolicy = parsePetPolicy(raw);

    expect(media[0]).toMatchObject({
      id: 'media-main',
      isMain: true,
      credit: 'Studio Rivage',
      visibility: 'public',
      position: '2',
    });
    expect(media[0].tags).toEqual(['facade', 'premium']);

    expect(capacities).toEqual([
      { id: 'capacity-Personnes', label: 'Personnes', value: '120' },
      { id: 'capacity-Chambres', label: 'Chambres', value: '28' },
    ]);

    expect(groups.map((group) => group.key)).toEqual(
      expect.arrayContaining(['tags', 'classifications', 'sustainability', 'environment', 'payments', 'languages', 'practices']),
    );
    expect(groups.find((group) => group.key === 'tags')?.items[0].label).toBe('Vue mer');
    expect(groups.find((group) => group.key === 'classifications')?.items[0].label).toBe('Gites de France · 3 epis');
    expect(petPolicy).toMatchObject({
      accepted: true,
      label: 'Animaux acceptes',
    });
    expect(petPolicy?.details).toContain('Supplement menage');
  });

  it('parses live capacity rows with their real metric name and unit (not the generic « Capacite »)', () => {
    // Live get_object_resource shape: metric_code/metric_name/value/unit — the old
    // parser read pre-live keys (code/metric/label) and rendered every row « Capacite ».
    const capacities = parseCapacities({
      capacity: [
        { metric_code: 'max_capacity', metric_name: 'Capacité max.', value: 12, unit: 'pax' },
        { metric_code: 'seats', metric_name: 'Places assises', value: 12, unit: 'seat' },
      ],
    } as Record<string, unknown>);
    expect(capacities).toHaveLength(2);
    expect(capacities[0].label).toBe('Capacité max.');
    // Audit 3.4 : les unités du catalogue sont des codes anglais, l'écran parle français.
    expect(capacities[0].value).toBe('12 personnes');
    expect(capacities[1].value).toBe('12 places');
    // Equal values across DIFFERENT metrics must not collapse (dedupe by metric, not value).
    expect(capacities[1].label).toBe('Places assises');
  });

  it('parses the group policy (min/max/groupOnly/notes) — the table was write-and-forget', () => {
    const policy = parseGroupPolicy({
      group_policies: [{ min_size: 8, max_size: 40, group_only: true, notes: 'Sur réservation' }],
    } as Record<string, unknown>);
    expect(policy).toEqual({ minSize: '8', maxSize: '40', groupOnly: true, notes: 'Sur réservation' });
    expect(parseGroupPolicy({} as Record<string, unknown>)).toBeNull();
  });

  it('parses the media description (texte alternatif) for the gallery alt', () => {
    const media = parseMedia({
      media: [{ id: 'm1', url: 'https://x/a.jpg', title: 'Facade', description: 'Vue de la facade cote ocean' }],
    } as Record<string, unknown>);
    expect(media[0].description).toBe('Vue de la facade cote ocean');
  });

  it('keeps public contacts only and builds usable href metadata', () => {
    const raw = {
      contacts: [
        {
          id: 'contact-1',
          label: 'Accueil',
          kind_code: 'phone',
          kind_name: 'Telephone',
          value: '+262 262 00 00 00',
          is_primary: true,
          is_public: true,
          position: 2,
        },
        {
          id: 'contact-2',
          label: 'Site',
          kind_code: 'website',
          value: 'hotel-example.re',
          is_public: true,
          position: 3,
        },
        {
          id: 'contact-3',
          label: 'Interne',
          kind_code: 'email',
          value: 'private@example.com',
          is_public: false,
        },
      ],
    } as Record<string, unknown>;

    const contacts = parseContacts(raw);

    expect(contacts).toHaveLength(2);
    expect(contacts[0]).toMatchObject({
      id: 'contact-1',
      kindCode: 'phone',
      href: 'tel:+262262000000',
      isPrimary: true,
    });
    expect(contacts[1]).toMatchObject({
      id: 'contact-2',
      kindCode: 'website',
      href: 'https://hotel-example.re',
    });
  });

  it('derives a platform display name and favicon for URL-valued contacts', () => {
    const raw = {
      name: 'Le Lagon Bleu',
      contacts: [
        {
          id: 'c-book',
          kind_code: 'booking_engine',
          value: 'https://www.booking.com/hotel/re/lagon.html?aid=1',
          is_public: true,
          position: 1,
        },
        {
          id: 'c-tel',
          kind_code: 'phone',
          value: '+262 262 00 00 00',
          is_public: true,
          position: 2,
        },
      ],
    } as Record<string, unknown>;

    const contacts = parseContacts(raw);
    const booking = contacts.find((contact) => contact.id === 'c-book');
    const phone = contacts.find((contact) => contact.id === 'c-tel');

    // URL contact: name is the platform, favicon derived, full URL kept for the link/copy.
    expect(booking).toMatchObject({
      displayValue: 'Booking.com',
      iconUrl: 'https://icons.duckduckgo.com/ip3/booking.com.ico',
      value: 'https://www.booking.com/hotel/re/lagon.html?aid=1',
    });
    // Non-URL contact: unchanged — raw value shown, no favicon.
    expect(phone).toMatchObject({
      displayValue: '+262 262 00 00 00',
      iconUrl: '',
    });
  });

  it('parses itinerary summaries and related objects from nested payloads', () => {
    const raw = {
      itinerary: {
        distance_km: 12.5,
        duration_min: 252,
        difficulty_level: 'Intermediaire',
        elevation_gain: 540,
        is_loop: true,
        track: 'track-data',
        track_format: 'gpx',
      },
      itinerary_details: {
        practices: [{ id: 'practice-1', name: 'Randonnee' }],
        info: { summary: 'Depart tres tot conseille' },
        sections: [{ id: 'section-1' }, { id: 'section-2' }],
        stages: [{ id: 'stage-1' }],
        profiles: [{ id: 'profile-1', position_m: 0, elevation_m: 100 }],
        associated_objects: [
          {
            id: 'poi-1',
            name: 'Belvedere des hauts',
            type: 'POI',
            relation_type: { name: 'Etape' },
          },
        ],
      },
      relations: {
        out: [
          {
            relation_type: { name: 'Acces' },
            target: { id: 'srv-1', name: 'Parking forestier', type: 'SRV' },
          },
        ],
        in: [
          {
            relation_type: { name: 'Anime' },
            source: { id: 'actor-1', name: 'Guide local', type: 'ACT' },
          },
        ],
      },
    } as Record<string, unknown>;

    const itinerary = parseItinerarySummary(raw);
    const related = parseRelatedObjects(raw);

    expect(itinerary).toMatchObject({
      distanceKm: '12.5',
      durationHours: '4.2',
      difficulty: 'Intermediaire',
      elevationGain: '540',
      isLoop: true,
      track: 'track-data',
      trackFormat: 'gpx',
      sectionsCount: 2,
      stagesCount: 1,
      profilesCount: 1,
    });
    expect(itinerary?.practices).toContain('Randonnee');
    expect(itinerary?.info).toContain('Depart tres tot conseille');

    expect(related).toHaveLength(3);
    expect(related).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Belvedere des hauts', direction: 'associated', relationship: 'Etape' }),
        expect.objectContaining({ name: 'Parking forestier', direction: 'out', relationship: 'Acces' }),
        expect.objectContaining({ name: 'Guide local', direction: 'in', relationship: 'Anime' }),
      ]),
    );
  });

  it('parses meeting rooms from the live resource shape (to_jsonb cap_* columns)', () => {
    const raw = {
      meeting_rooms: [
        {
          id: 'mr-1',
          name: 'Salle Bras-Long',
          area_m2: 78,
          cap_theatre: 60,
          cap_u: 24,
          cap_classroom: 32,
          cap_boardroom: 20,
          equipment: [{ code: 'projector', name: 'Vidéoprojecteur' }],
        },
      ],
    } as Record<string, unknown>;

    const rooms = parseMeetingRooms(raw);

    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toMatchObject({
      name: 'Salle Bras-Long',
      areaM2: '78',
      capacityTheatre: '60',
      capacityU: '24',
      capacityClassroom: '32',
      capacityBoardroom: '20',
    });
    expect(rooms[0].equipment).toContain('Vidéoprojecteur');
  });

  it('parses room types from the live resource shape (to_jsonb object_room_type columns)', () => {
    const raw = {
      room_types: [
        {
          id: 'rt-1',
          name: 'Chambre standard',
          capacity_adults: 2,
          bed_config: '1 lit double',
          total_rooms: 12,
          amenities: [{ code: 'wifi', name: 'Wi-Fi' }],
        },
      ],
    } as Record<string, unknown>;

    const rooms = parseRoomTypes(raw);

    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toMatchObject({
      name: 'Chambre standard',
      capacityAdults: '2',
      beds: '1 lit double',
      quantity: '12',
    });
    expect(rooms[0].amenities).toContain('Wi-Fi');
  });

  it('renders the structured bed list (§70) as « qty × type », falling back to bed_config when empty', () => {
    const structured = parseRoomTypes({
      room_types: [{
        id: 'r1', name: 'Suite',
        beds: [
          { quantity: 2, bed_type: { code: 'double', name: 'Lit double' } },
          { quantity: 1, bed_type: { code: 'single', name: 'Lit simple' } },
        ],
        bed_config: 'ignored when beds present',
      }],
    });
    expect(structured[0].beds).toBe('2 × Lit double, 1 × Lit simple');

    const legacy = parseRoomTypes({ room_types: [{ id: 'r2', name: 'Chambre', beds: [], bed_config: 'Lit double' }] });
    expect(legacy[0].beds).toBe('Lit double');
  });
});

describe('parseWebChannels (§90)', () => {
  it('parses public réseaux sociaux + distribution rows with platform identity', () => {
    const raw = {
      name: 'Le Lagon Bleu',
      web_channels: [
        { kind_code: 'facebook', kind_name: 'Facebook', kind_domain: 'social_network', value: 'https://facebook.com/lagon', is_public: true, position: 0 },
        { kind_code: 'booking', kind_name: 'Booking.com', kind_domain: 'distribution_channel', value: 'https://www.booking.com/hotel/re/lagon.html', is_public: true, position: 1 },
      ],
    } as Record<string, unknown>;

    const channels = parseWebChannels(raw);

    expect(channels).toHaveLength(2);
    expect(channels[0]).toMatchObject({ kindCode: 'facebook', displayValue: 'Facebook' });
    expect(channels[1]).toMatchObject({ kindCode: 'booking', displayValue: 'Booking.com' });
  });

  it('hides non-public web channels (private rows of a published object)', () => {
    const raw = {
      web_channels: [
        { kind_code: 'instagram', value: 'https://instagram.com/secret', is_public: false },
        { kind_code: 'facebook', value: 'https://facebook.com/public', is_public: true },
      ],
    } as Record<string, unknown>;

    const channels = parseWebChannels(raw);

    expect(channels).toHaveLength(1);
    expect(channels[0].kindCode).toBe('facebook');
  });

  it('returns an empty array when there are no web channels', () => {
    expect(parseWebChannels({} as Record<string, unknown>)).toEqual([]);
  });
});

describe('parseItinerarySummary — profils & trace (PLAN 3.4)', () => {
  function summaryOf(details: Record<string, unknown>) {
    return parseItinerarySummary({ itinerary_details: details } as Record<string, unknown>);
  }

  it('parse et trie les points de profil par position_m croissante', () => {
    const s = summaryOf({
      profiles: [
        { id: 'b', position_m: 200, elevation_m: 150 },
        { id: 'a', position_m: 0, elevation_m: 100 },
        { id: 'c', position_m: 100, elevation_m: 130 },
      ],
    });
    expect(s?.profiles.map((p) => p.positionM)).toEqual([0, 100, 200]);
    expect(s?.profiles.map((p) => p.elevationM)).toEqual([100, 130, 150]);
    expect(s?.profilesCount).toBe(3);
  });

  it('rejette les points non finis', () => {
    const s = summaryOf({
      profiles: [
        { position_m: 0, elevation_m: 100 },
        { position_m: 'abc', elevation_m: 120 },
        { position_m: 50 },
      ],
    });
    expect(s?.profiles).toHaveLength(1);
  });

  it('dédoublonne les positions identiques (garde la première)', () => {
    const s = summaryOf({
      profiles: [
        { position_m: 10, elevation_m: 100 },
        { position_m: 10, elevation_m: 999 },
      ],
    });
    expect(s?.profiles).toHaveLength(1);
    expect(s?.profiles[0].elevationM).toBe(100);
  });

  it('accepte une LineString valide', () => {
    const s = summaryOf({ track_geojson: { type: 'LineString', coordinates: [[55.5, -21.1], [55.6, -21.2]] } });
    expect(s?.trackGeojson).toEqual({ type: 'LineString', coordinates: [[55.5, -21.1], [55.6, -21.2]] });
  });

  it('lit aussi la trace GeoJSON sérialisée du contrat itinerary.track', () => {
    const geometry = { type: 'LineString', coordinates: [[55.5, -21.1], [55.6, -21.2]] };
    expect(parseItinerarySummary({
      itinerary: { track_format: 'geojson', track: JSON.stringify(geometry) },
    })?.trackGeojson).toEqual(geometry);
  });

  it('préfère la géométrie dédiée et ignore une trace malformée ou un autre format', () => {
    const geometry = { type: 'LineString', coordinates: [[55.5, -21.1], [55.6, -21.2]] };
    expect(parseItinerarySummary({
      itinerary_details: { track_geojson: geometry },
      itinerary: { track_format: 'geojson', track: 'invalid' },
    })?.trackGeojson).toEqual(geometry);
    expect(parseItinerarySummary({ itinerary: { track_format: 'geojson', track: 'invalid' } })?.trackGeojson).toBeNull();
    expect(parseItinerarySummary({ itinerary: { track_format: 'gpx', track: '<gpx />' } })?.trackGeojson).toBeNull();
  });

  it('rejette une géométrie invalide (non LineString / < 2 paires / coord non finie)', () => {
    expect(summaryOf({ track_geojson: { type: 'Point', coordinates: [55, -21] } })?.trackGeojson ?? null).toBeNull();
    expect(summaryOf({ track_geojson: { type: 'LineString', coordinates: [[55, -21]] } })?.trackGeojson ?? null).toBeNull();
    expect(summaryOf({ track_geojson: { type: 'LineString', coordinates: [[55, -21], ['x', -22]] } })?.trackGeojson ?? null).toBeNull();
    expect(summaryOf({ track_geojson: { type: 'LineString', coordinates: [[55, -21], [181, 91]] } })?.trackGeojson ?? null).toBeNull();
  });

  it('un profil OU une géométrie suffit à produire un résumé non nul', () => {
    expect(summaryOf({ profiles: [{ position_m: 0, elevation_m: 100 }, { position_m: 1, elevation_m: 101 }] })).not.toBeNull();
    expect(summaryOf({ track_geojson: { type: 'LineString', coordinates: [[1, 2], [3, 4]] } })).not.toBeNull();
  });
});

/**
 * Logos de labels (`ref_classification_scheme.icon_url`).
 *
 * Garde NON VACANTE : retirer `iconUrl: readString(item.scheme_icon_url)` de
 * `buildClassificationItems` fait tomber le premier cas ; remplacer le repli par
 * une chaine vide (au lieu de `undefined`) fait tomber le second — c'est ce
 * repli qui empeche un `<img src="">` de partir dans le DOM pour les 8
 * classements par etoiles, qui n'ont pas de logo par nature.
 */
describe('logos de labels', () => {
  it('porte scheme_icon_url jusqu a l item de distinction', () => {
    const groups = parseTaxonomyGroups({
      classifications: [
        {
          id: 'class-1',
          scheme: 'gites_epics',
          value: '3',
          scheme_icon_url: 'https://cdn.example/labels/gites_epics.png',
        },
      ],
    } as Record<string, unknown>);

    const item = groups.find((group) => group.key === 'classifications')?.items[0];
    expect(item?.label).toBe('Gites de France · 3 epis');
    expect(item?.iconUrl).toBe('https://cdn.example/labels/gites_epics.png');
  });

  it('laisse iconUrl indefini quand le schema n a pas de logo', () => {
    const groups = parseTaxonomyGroups({
      classifications: [{ id: 'class-2', scheme: 'hot_stars', value: '3' }],
    } as Record<string, unknown>);

    const item = groups.find((group) => group.key === 'classifications')?.items[0];
    expect(item?.label).toBeTruthy();
    expect(item?.iconUrl).toBeUndefined();
  });
});

/**
 * Nature taxonomique de l'en-tête (demande CES) — la forme du payload est celle
 * observée sur les DEUX voies de lecture (deep sous `object`, resource à plat),
 * relevée sur une fiche réelle (HLO « chambre d'hôtes ») le 2026-08-26.
 */
describe('parseTaxonomyEyebrow', () => {
  it('libellé = nœud affecté, tooltip = chemin complet', () => {
    const eyebrow = parseTaxonomyEyebrow({
      taxonomy: {
        domains: [
          {
            domain: 'taxonomy_hlo',
            domain_name: 'Taxonomie HLO',
            path: [
              { code: 'hebergement_locatif', name: 'Hébergement locatif', depth: 0 },
              { code: 'chambre_d_hotes', name: "Chambre d'hôtes", depth: 1 },
            ],
            assigned_node: { code: 'chambre_d_hotes', name: "Chambre d'hôtes", depth: 1 },
          },
        ],
      },
    });

    expect(eyebrow).toEqual({
      label: "Chambre d'hôtes",
      title: "Hébergement locatif › Chambre d'hôtes",
    });
  });

  it('sans assigned_node, retombe sur le dernier segment du chemin', () => {
    const eyebrow = parseTaxonomyEyebrow({
      taxonomy: {
        domains: [{ path: [{ name: 'Restauration' }, { name: 'Restaurant traditionnel' }] }],
      },
    });

    expect(eyebrow?.label).toBe('Restaurant traditionnel');
    expect(eyebrow?.title).toBe('Restauration › Restaurant traditionnel');
  });

  it('null sans taxonomie (clé absente, domaines vides ou nœuds sans nom)', () => {
    expect(parseTaxonomyEyebrow({})).toBeNull();
    expect(parseTaxonomyEyebrow({ taxonomy: { domains: [] } })).toBeNull();
    expect(parseTaxonomyEyebrow({ taxonomy: { domains: [{ path: [] }] } })).toBeNull();
  });

  it('plusieurs domaines : jointure « · » et dédoublonnage insensible à la casse', () => {
    const eyebrow = parseTaxonomyEyebrow({
      taxonomy: {
        domains: [
          { assigned_node: { name: 'Chambre d’hôtes' }, path: [{ name: 'Hébergement locatif' }, { name: 'Chambre d’hôtes' }] },
          { assigned_node: { name: 'CHAMBRE D’HÔTES' }, path: [] },
          { assigned_node: { name: 'Table d’hôtes' }, path: [] },
        ],
      },
    });

    expect(eyebrow?.label).toBe('Chambre d’hôtes · Table d’hôtes');
  });
});
