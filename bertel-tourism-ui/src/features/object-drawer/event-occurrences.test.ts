import { buildEventDisplayData, eventRangeLabels } from './event-occurrences';

// Repère local fixe pour les cas now-relative (midi le 14/07/2026, heure locale).
const NOW = new Date(2026, 6, 14, 12, 0, 0);

describe('11.4 — dates locales de l’événement', () => {
  const now = new Date('2026-12-12T07:00:00Z');
  const day = '2026-12-12';
  const noon = { event_start_date: day, event_start_time: '12:00' };
  const rain = { start_at: day + 'T08:00:00Z', state: 'cancelled', note: 'Pluie' };

  it.each([
    [{ event_start_date: day }, rain],
    [noon, { ...rain, start_at: day }],
  ] as const)('masque la suggestion incertaine sans masquer l’annulation ni la séance confirmée (%j)', (dates, cancelled) => {
    const data = buildEventDisplayData([dates], [cancelled], now);
    expect(data.next).toBeNull();
    expect(data.cancelled.map(row => row.note)).toEqual(['Pluie']);
    const confirmed = { id: 'active', start_at: day + 'T13:00' };
    expect(buildEventDisplayData([dates], [cancelled, confirmed], now).next?.key).toBe('active');
    expect(buildEventDisplayData([dates], [{ ...cancelled, start_at: '2026-12-13' }], now).next?.source).toBe('canonical');
  });

  it('classe la journée avant la séance de 01 h 30 en heure de La Réunion', () => {
    const data = buildEventDisplayData([], [{ start_at: day + 'T01:30' }, { start_at: day }],
      new Date('2026-12-11T19:00Z'), 'Indian/Reunion');
    expect(data.upcoming.map(row => row.start)).toEqual([day, day + 'T01:30']);
  });

  it('ne reprend pas la date canonique annulée, sauf occurrence active', () => {
    const data = buildEventDisplayData([noon], [rain], now);
    expect(data.next).toBeNull();
    expect(data.cancelled[0].note).toBe('Pluie');
    expect(buildEventDisplayData([noon], [rain, { id: 'later', start_at: day + 'T13:00' }], now).next?.key).toBe('later');
    expect(buildEventDisplayData([{ ...noon, event_start_time: '14:00' }], [rain], now).next?.source).toBe('canonical');
    expect(buildEventDisplayData([{ event_start_date: day }], [{ ...rain, start_at: day }], now).next).toBeNull();
  });

  it('trie les instants, conserve les égalités, les fractions et la fin incluse', () => {
    const rows = [
      { id: 'later', start_at: day + 'T08:00:00.000001Z' },
      { id: 'first', start_at: day + 'T12:00:00+04:00' },
      { id: 'tie', start_at: day + 'T08:00:00Z' },
      { id: 'ongoing', start_at: day + 'T09:00', end_at: day + 'T07:00Z' },
      { id: 'past', start_at: day + 'T10:59:59+04:00' },
    ];
    const data = buildEventDisplayData([], rows, now);
    expect(data.upcoming.map(row => row.key)).toEqual(['ongoing', 'first', 'tie', 'later']);
    expect(data.past.map(row => row.key)).toEqual(['past']);
    expect(buildEventDisplayData([{ event_end_date: day, event_end_time: '11:00' }], [], now).next?.end).toBe(day + 'T11:00');
  });

  it('expire à minuit local, même en présence du changement d’heure', () => {
    for (const [date, zone, midnight] of [
      [day, 'Indian/Reunion', day + 'T20:00:00Z'],
      ['2026-03-29', 'Europe/Paris', '2026-03-29T22:00:00Z'],
      ['2026-10-25', 'Europe/Paris', '2026-10-25T23:00:00Z'],
    ]) {
      const rows = [{ start_at: date }];
      expect(buildEventDisplayData([], rows, new Date(Date.parse(midnight) - 1), zone).next?.start).toBe(date);
      expect(buildEventDisplayData([], rows, new Date(midnight), zone).past).toHaveLength(1);
    }
  });

  it('écarte les dates impossibles et les heures locales ambiguës sans perdre les dates valides', () => {
    const rows = ['2027-02-29', '2026-12-12T13:00junk', '2026-12-12T13:00+25:00',
      '2026-03-29T02:30', '2026-10-25T02:30', '2026-10-25T02:30:00+01:00'].map(start_at => ({ start_at }));
    const data = buildEventDisplayData([], rows, new Date('2026-01-01T00:00Z'), 'Europe/Paris');
    expect(data.upcoming.map(row => row.start)).toEqual(['2026-10-25T02:30:00+01:00']);
  });
});

describe('buildEventDisplayData', () => {
  it('sélectionne une occurrence future comme « next »', () => {
    const data = buildEventDisplayData([], [{ id: 'a', start_at: '2026-08-01', end_at: '2026-08-01' }], NOW);
    expect(data.next?.key).toBe('a');
    expect(data.upcoming).toHaveLength(1);
    expect(data.past).toHaveLength(0);
  });

  it('choisit la PLUS PROCHE de plusieurs dates futures comme « next »', () => {
    const data = buildEventDisplayData([], [
      { id: 'late', start_at: '2026-09-10' },
      { id: 'soon', start_at: '2026-07-20' },
      { id: 'mid', start_at: '2026-08-15' },
    ], NOW);
    expect(data.next?.key).toBe('soon');
    expect(data.upcoming.map((r) => r.key)).toEqual(['soon', 'mid', 'late']);
  });

  it('ne sélectionne pas une occurrence future ANNULÉE comme « next »', () => {
    const data = buildEventDisplayData([], [
      { id: 'x', start_at: '2026-07-20', state: 'annule' },
      { id: 'y', start_at: '2026-08-01' },
    ], NOW);
    expect(data.next?.key).toBe('y');
    expect(data.cancelled.map((r) => r.key)).toEqual(['x']);
    expect(data.upcoming.map((r) => r.key)).toEqual(['y']);
  });

  it('considère un événement EN COURS comme à venir', () => {
    const data = buildEventDisplayData([], [
      { id: 'ongoing', start_at: '2026-07-10T09:00:00', end_at: '2026-07-20T18:00:00' },
    ], NOW);
    expect(data.upcoming.map((r) => r.key)).toEqual(['ongoing']);
    expect(data.next?.key).toBe('ongoing');
  });

  it('utilise la date canonique quand aucune occurrence', () => {
    const data = buildEventDisplayData(
      [{ event_start_date: '2026-08-01', event_start_time: '20:00:00', is_recurring: false }],
      [],
      NOW,
    );
    expect(data.canonical?.start).toBe('2026-08-01T20:00:00');
    expect(data.next?.source).toBe('canonical');
  });

  it('ne présente PAS une date canonique passée comme « next »', () => {
    const data = buildEventDisplayData([{ event_start_date: '2026-01-01', event_end_date: '2026-01-01' }], [], NOW);
    expect(data.canonical).not.toBeNull();
    expect(data.next).toBeNull();
  });

  it('préserve la récurrence (booléen + motif)', () => {
    const data = buildEventDisplayData(
      [{ event_start_date: '2026-08-01', is_recurring: true, recurrence_pattern: 'Tous les samedis' }],
      [],
      NOW,
    );
    expect(data.recurring).toBe(true);
    expect(data.recurrencePattern).toBe('Tous les samedis');
  });

  it('ne décale PAS une date-only par conversion UTC (comparaison locale)', () => {
    const data = buildEventDisplayData([], [
      { id: 'today', start_at: '2026-07-14' },
      { id: 'yesterday', start_at: '2026-07-13' },
    ], NOW);
    // La journée entière du 14 est encore « à venir » à midi ; le 13 est passé.
    expect(data.upcoming.map((r) => r.key)).toEqual(['today']);
    expect(data.past.map((r) => r.key)).toEqual(['yesterday']);
    // La valeur brute n'est pas mutée / décalée.
    expect(data.upcoming[0].start).toBe('2026-07-14');
  });

  it('ignore une plage sans date valide (pas de fabrication)', () => {
    const data = buildEventDisplayData([], [{ id: 'x', state: 'scheduled' }, { id: 'y', start_at: '' }], NOW);
    expect(data.upcoming).toHaveLength(0);
    expect(data.past).toHaveLength(0);
    expect(data.cancelled).toHaveLength(0);
  });

  it('trie upcoming ASC et past DESC', () => {
    const data = buildEventDisplayData([], [
      { id: 'p1', start_at: '2026-06-01' },
      { id: 'p2', start_at: '2026-05-01' },
      { id: 'u1', start_at: '2026-09-01' },
      { id: 'u2', start_at: '2026-08-01' },
    ], NOW);
    expect(data.upcoming.map((r) => r.key)).toEqual(['u2', 'u1']);
    expect(data.past.map((r) => r.key)).toEqual(['p1', 'p2']);
  });
});

describe('dates civiles sans minuit unique', () => {
  it.each([
    ['America/Santiago', '2026-09-06', '06 septembre 2026', '2026-09-07T03:00:00Z'],
    ['America/Havana', '2026-11-01', '01 novembre 2026', '2026-11-02T05:00:00Z'],
    ['Indian/Reunion', '2026-09-06', '06 septembre 2026', '2026-09-06T20:00:00Z'],
  ])('conserve le jour entier, la fin seule et les annulations pour %s', (zone, day, label, until) => {
    const now = new Date(day + 'T03:00:00Z');
    const active = Object.freeze({ id: 'day', start_at: day });
    const cancelled = Object.freeze({ id: 'other', start_at: day, state: 'cancelled' });
    const data = buildEventDisplayData([], [{ id: 'timed', start_at: day + 'T01:30' }, active, cancelled], now, zone);
    expect(data.upcoming.map(row => row.key)).toEqual(zone === 'Indian/Reunion' ? ['day'] : ['day', 'timed']);
    expect(data.next?.key).toBe('day');
    expect(eventRangeLabels(data.next!).start).toBe(label);
    expect(data.cancelled.map(row => row.key)).toEqual(['other']);
    expect(buildEventDisplayData([{ event_end_date: day }], [], now, zone).next?.end).toBe(day);
    expect(buildEventDisplayData([{ event_start_date: day }], [cancelled], now, zone).next).toBeNull();
    expect(buildEventDisplayData([], [active], new Date(Date.parse(until) - 1), zone).next?.key).toBe('day');
    expect(buildEventDisplayData([], [active], new Date(until), zone).past[0].key).toBe('day');
  });
});
