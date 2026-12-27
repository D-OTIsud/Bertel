// Faits propres au type, lus EN LOT pour les seules fiches FMA et ITI de la page (audit 3.2-d) :
// la carte répétait le type (déjà dit par le pictogramme) au lieu de la date ou du parcours.
// Lecture directe avec le client de l'utilisateur : ses droits de lecture (RLS) s'appliquent.
import { getSupabaseClient } from '../lib/supabase';
import { useSessionStore } from '../store/session-store';
import { mockEventDates, mockObjectDetails } from '../data/mock';
import { buildEventDisplayData, type EventDateRange } from '../features/object-drawer/event-occurrences';
import { formatDurationShort } from '../features/object-editor/sections/blocks/iti-metrics';
import { DIFFICULTY_WORDS } from '../utils/french-units';

type Row = Record<string, unknown>;

export interface TypeFactRows {
  fmaIds: string[];
  itiIds: string[];
  /** null : lecture en échec. On ne dit alors rien de ce qu'elle aurait porté. */
  fma: Row[] | null;
  occurrences: Row[] | null;
  iti: Row[] | null;
}

const FMA_COLUMNS = 'object_id, event_start_date, event_end_date, event_start_time, event_end_time, is_recurring';
const OCCURRENCE_COLUMNS = 'object_id, start_at, end_at, state';
const ITI_COLUMNS = 'object_id, distance_km, duration_min, difficulty_level';
// Vocabulaire iti_difficulty (seeds §111), niveaux 1 à 5.
const DEFAULT_ZONE = 'Indian/Reunion';

export async function fetchTypeFactRows(fmaIds: string[], itiIds: string[], signal?: AbortSignal): Promise<TypeFactRows> {
  if (useSessionStore.getState().demoMode) return demoRows(fmaIds, itiIds);
  const client = getSupabaseClient();

  // Chaque table se lit seule : l'échec de l'une n'efface pas les autres.
  async function read(table: string, columns: string, ids: string[]): Promise<Row[] | null> {
    if (!ids.length) return [];
    if (!client) return null;
    try {
      const query = client.from(table).select(columns).in('object_id', ids);
      const { data, error } = await (signal ? query.abortSignal(signal) : query);
      return error ? null : ((data ?? []) as unknown as Row[]);
    } catch {
      return null;
    }
  }

  const [fma, occurrences, iti] = await Promise.all([
    read('object_fma', FMA_COLUMNS, fmaIds),
    read('object_fma_occurrence', OCCURRENCE_COLUMNS, fmaIds),
    read('object_iti', ITI_COLUMNS, itiIds),
  ]);
  return { fmaIds, itiIds, fma, occurrences, iti };
}

function demoRows(fmaIds: string[], itiIds: string[]): TypeFactRows {
  return {
    fmaIds,
    itiIds,
    fma: fmaIds.flatMap((id) => (mockEventDates[id] ?? []).map((row) => ({ ...row, object_id: id }))),
    occurrences: [],
    iti: itiIds.flatMap((id) => {
      const itinerary = (mockObjectDetails[id]?.raw as Row | undefined)?.itinerary as Row | undefined;
      return itinerary ? [{ ...itinerary, object_id: id }] : [];
    }),
  };
}

/** Une ligne par fiche FMA ou ITI ; rien quand la lecture ne permet pas de conclure. */
export function typeFacts(rows: TypeFactRows, now: Date = new Date()): Record<string, string> {
  const facts: Record<string, string> = {};
  for (const id of rows.fmaIds) {
    const label = eventLabel(
      rows.fma?.filter((row) => row.object_id === id) ?? null,
      rows.occurrences?.filter((row) => row.object_id === id) ?? null,
      now,
    );
    if (label) facts[id] = label;
  }
  if (rows.iti) {
    for (const id of rows.itiIds) facts[id] = routeLabel(rows.iti.find((row) => row.object_id === id) ?? {});
  }
  return facts;
}

function eventLabel(fma: Row[] | null, occurrences: Row[] | null, now: Date): string | null {
  const data = buildEventDisplayData(fma ?? [], occurrences ?? [], now);
  if (data.next) return shortRange(data.next, now);
  // « Rien à venir » ne se dit que si les deux sources ont répondu.
  if (!fma || !occurrences) return null;
  if (data.recurring) return 'Événement récurrent';
  const ended = (range: EventDateRange) => {
    const day = shortRange({ ...range, start: range.end || range.start }, now);
    return day ? `Terminé le ${day}` : null;
  };
  if (data.past.length) return ended(data.past[0]);
  // Une séance annulée un autre jour ne dit rien de la date principale.
  const day = (value: string) => civilDay(value, DEFAULT_ZONE)?.getTime();
  const { canonical } = data;
  if (data.cancelled.some((range) => !canonical || day(range.start) === day(canonical.start || canonical.end))) return 'Annulé';
  if (canonical) return ended(canonical);
  return 'Date non renseignée';
}

function civilDay(value: string, zone: string): Date | null {
  // Un instant avec fuseau se lit au jour du lieu ; une date ou une heure locale se lit telle quelle.
  if (/T.*(Z|[+-]\d{2}(:?\d{2})?)$/.test(value)) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) return null;
    return new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(instant)}T00:00:00Z`);
  }
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(`${value.slice(0, 10)}T00:00:00Z`) : null;
}

function shortRange(range: EventDateRange, now: Date): string | null {
  const start = civilDay(range.start || range.end, range.zone);
  const end = civilDay(range.end || range.start, range.zone);
  if (!start || !end) return null;
  const year = now.getUTCFullYear();
  const format = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC', day: 'numeric', month: 'short',
    ...(start.getUTCFullYear() !== year || end.getUTCFullYear() !== year ? { year: 'numeric' } : {}),
  });
  return end > start ? format.formatRange(start, end) : format.format(start);
}

function routeLabel(row: Row): string {
  const distance = Number(row.distance_km);
  const km = Number.isFinite(distance) && distance > 0
    ? `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(distance)} km` : null;
  const duration = formatDurationShort(row.duration_min as number | string | null);
  const time = duration === '—' ? null : duration;
  const parts = km && time ? [km, time]
    : km ? [km, 'durée non renseignée']
      : time ? [time, 'distance non renseignée']
        : ['Parcours non renseigné'];
  const level = DIFFICULTY_WORDS[Number(row.difficulty_level) - 1];
  if (level) parts.push(`niveau ${level}`);
  return parts.join(' · ');
}
