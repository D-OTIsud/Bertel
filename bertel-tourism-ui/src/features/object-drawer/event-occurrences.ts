/**
 * Projection d'AFFICHAGE des dates d'un événement (FMA) pour le drawer public.
 * Pure. Combine les dates canoniques (première ligne `object_fma` : start/end
 * date+time, récurrence) et les occurrences (`fma_occurrences`) en une vue
 * now-relative {next, upcoming, past, cancelled, canonical} — PLAN 3.1.
 *
 * Les plages gardent leurs bornes brutes. Le tri et le formatage utilisent le
 * fuseau de l'événement. Une date sans heure reste valable toute la journée
 * civile. Une plage sans borne valide est ignorée.
 */
export interface EventDateRange {
  zone: string;
  key: string;
  /** Valeur ISO-like brute (`YYYY-MM-DD` ou `YYYY-MM-DDTHH:MM[:SS]`), '' si absente. */
  start: string;
  end: string;
  /** État normalisé (minuscule), '' si absent. */
  state: string;
  note: string;
  cancelled: boolean;
  source: 'occurrence' | 'canonical';
}

export interface EventDisplayData {
  next: EventDateRange | null;
  upcoming: EventDateRange[];
  past: EventDateRange[];
  cancelled: EventDateRange[];
  canonical: EventDateRange | null;
  recurring: boolean;
  recurrencePattern: string;
}

function str(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function bool(value: unknown): boolean {
  return value === true || value === 'true' || value === 't';
}

const DEFAULT_ZONE = 'Indian/Reunion';
const DAY = 86_400_000;
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})?)?$/;

interface Boundary {
  instant: number;
  nanos: bigint;
  day: string;
  dateOnly: boolean;
}

// Temporal is optional in the browsers supported by the drawer.
type EventTemporal = {
  ZonedDateTime: {
    from(value: string, options: { disambiguation: 'reject' }): { epochMilliseconds: number };
  };
};

/** The venue's IANA zone, or La Réunion when it is missing or unknown. */
export function businessTimeZone(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(value)) return DEFAULT_ZONE;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return value;
  } catch {
    return DEFAULT_ZONE;
  }
}

function eventClock(value: unknown) {
  const zone = businessTimeZone(value);
  const offsets = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'longOffset' });
  function offsetAt(ms: number): number {
    const name = offsets.formatToParts(ms).find(part => part.type === 'timeZoneName')?.value;
    if (name === 'GMT') return 0;
    const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(name ?? '');
    if (!match) return NaN;
    return (match[1] === '-' ? -1 : 1)
      * (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)) * 1000;
  }
  function localDay(ms: number) {
    return new Date(ms + offsetAt(ms)).toISOString().slice(0, 10);
  }
  function localInstant(wall: number): number {
    const temporal = (globalThis as typeof globalThis & { Temporal?: EventTemporal }).Temporal;
    if (temporal) {
      try {
        const civil = new Date(wall).toISOString().slice(0, -1);
        return temporal.ZonedDateTime.from(`${civil}[${zone}]`, { disambiguation: 'reject' }).epochMilliseconds;
      } catch {
        return NaN;
      }
    }
    // A wall time must round-trip exactly once. Never guess across a DST gap or fold.
    const candidates = new Set([offsetAt(wall - DAY), offsetAt(wall), offsetAt(wall + DAY)]);
    const matches = [...candidates].map(offset => wall - offset).filter(ms => ms + offsetAt(ms) === wall);
    return matches.length === 1 ? matches[0] : NaN;
  }

  function parse(raw: string): Boundary | null {
    const match = ISO.exec(raw);
    if (!match) return null;
    const [, year, month, day, hour, minute, second, fraction = '', offset] = match;
    const dateOnly = hour === undefined;
    const wall = new Date(0);
    wall.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
    wall.setUTCHours(Number(hour ?? 0), Number(minute ?? 0), Number(second ?? 0),
      Number(fraction.padEnd(3, '0').slice(0, 3)));
    // Date normalizes overflow. Reject it instead of displaying a different date.
    if (year === '0000' || wall.toISOString().slice(0, 10) !== raw.slice(0, 10)
      || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
    let instant = wall.getTime();
    // A calendar day needs no local midnight, which can be skipped or repeated.
    if (!dateOnly && !offset) {
      instant = localInstant(instant);
    } else if (offset && offset !== 'Z') {
      const hours = Number(offset.slice(1, 3)), minutes = Number(offset.slice(4));
      if (hours > 23 || minutes > 59) return null;
      instant -= (offset[0] === '-' ? -1 : 1) * (hours * 60 + minutes) * 60_000;
    }
    if (!Number.isFinite(instant)) return null;
    const nanos = BigInt(instant) * 1_000_000n + BigInt(fraction.padEnd(9, '0').slice(3));
    return { instant, nanos, dateOnly, day: dateOnly ? raw : localDay(instant) };
  }
  return { zone, parse, localDay };
}

function sameBoundary(a: Boundary, b: Boundary): boolean {
  return a.dateOnly === b.dateOnly && (a.dateOnly ? a.day === b.day : a.nanos === b.nanos);
}

export function eventRangeLabels(range: EventDateRange) {
  const clock = eventClock(range.zone);
  const start = clock.parse(range.start);
  const end = clock.parse(range.end);
  function label(boundary: Boundary | null) {
    if (!boundary) return '';
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone: boundary.dateOnly ? 'UTC' : clock.zone, day: '2-digit', month: 'long', year: 'numeric',
      ...(boundary.dateOnly ? {} : { hour: '2-digit', minute: '2-digit' }),
    }).format(boundary.instant);
  }
  return {
    start: label(start),
    end: start && end && sameBoundary(start, end) ? '' : label(end),
    sameDay: !!start && !!end && start.day === end.day,
  };
}

function buildCanonical(zone: string, fmaRows: Array<Record<string, unknown>>): {
  canonical: EventDateRange | null;
  recurring: boolean;
  recurrencePattern: string;
} {
  const first = fmaRows.find((row) => typeof row === 'object' && row !== null);
  if (!first) return { canonical: null, recurring: false, recurrencePattern: '' };
  const startDate = str(first.event_start_date);
  const endDate = str(first.event_end_date);
  const startTime = str(first.event_start_time);
  const endTime = str(first.event_end_time);
  // Concatène date + heure SANS 'Z' — date-only conservée telle quelle (pas d'UTC).
  const start = startDate ? (startTime ? `${startDate}T${startTime}` : startDate) : '';
  const end = endDate ? (endTime ? `${endDate}T${endTime}` : endDate) : '';
  const canonical: EventDateRange | null = start || end
    ? { zone, key: 'canonical', start, end, state: '', note: '', cancelled: false, source: 'canonical' }
    : null;
  return { canonical, recurring: bool(first.is_recurring), recurrencePattern: str(first.recurrence_pattern) };
}

/**
 * Vue now-relative des dates d'un événement. `now` injectable pour les tests.
 * - `upcoming` : occurrences non annulées dont la borne de fin ≥ now, triées ASC.
 * - `past`     : occurrences non annulées dont la borne de fin < now, triées DESC.
 * - `cancelled`: occurrences annulées, conservées à part.
 * - `next`     : première `upcoming`, sinon la date canonique si elle n'est pas passée.
 */
export function buildEventDisplayData(
  fmaRows: Array<Record<string, unknown>>,
  occurrences: Array<Record<string, unknown>>,
  now: Date = new Date(),
  zone: unknown = DEFAULT_ZONE,
): EventDisplayData {
  const clock = eventClock(zone);
  const today = clock.localDay(now.getTime());
  const { canonical: candidate, recurring, recurrencePattern } = buildCanonical(clock.zone, Array.isArray(fmaRows) ? fmaRows : []);
  const canonicalStart = clock.parse(candidate?.start ?? '');
  const canonicalEnd = clock.parse(candidate?.end ?? '') ?? canonicalStart;
  const canonical = canonicalEnd ? candidate : null;
  const eligible = (boundary: Boundary) => boundary.dateOnly
    ? boundary.day >= today : boundary.instant >= now.getTime();

  const cancelled: EventDateRange[] = [];
  const active: { range: EventDateRange; order: Boundary; upcoming: boolean }[] = [];
  let cancelledFallback = false;
  (Array.isArray(occurrences) ? occurrences : []).forEach((occ, index) => {
    if (typeof occ !== 'object' || occ === null) return;
    const state = str(occ.state).toLowerCase();
    const range: EventDateRange = {
      zone: clock.zone,
      key: str(occ.id) || `occ-${index}`,
      start: str(occ.start_at) || str(occ.start),
      end: str(occ.end_at) || str(occ.end),
      state,
      note: str(occ.note),
      cancelled: state.includes('annul') || state.includes('cancel'),
      source: 'occurrence',
    };
    const start = clock.parse(range.start);
    const end = clock.parse(range.end);
    const first = start ?? end;
    const last = end ?? start;
    if (!first || !last) return;
    if (range.cancelled) {
      cancelled.push(range);
      if (canonicalStart && start) {
        // With mixed precision a same-day fallback is uncertain. Keep the history
        // and never promote this fallback over an actual active occurrence.
        const ambiguous = canonicalStart.dateOnly !== start.dateOnly && canonicalStart.day === start.day;
        cancelledFallback ||= ambiguous || sameBoundary(canonicalStart, start);
      }
    } else {
      active.push({ range, order: first, upcoming: eligible(last) });
    }
  });

  function ordered(upcoming: boolean) {
    return active.filter(row => row.upcoming === upcoming).sort((a, b) => {
      const left = a.order;
      const right = b.order;
      // All-day entries precede timed entries on the same local day.
      const order = left.dateOnly || right.dateOnly
        ? (left.day < right.day ? -1 : left.day > right.day ? 1 : Number(right.dateOnly) - Number(left.dateOnly))
        : (left.nanos < right.nanos ? -1 : left.nanos > right.nanos ? 1 : 0);
      return upcoming ? order : -order;
    }).map(row => row.range);
  }
  const upcoming = ordered(true);
  const past = ordered(false);
  const fallback = !cancelledFallback && canonicalEnd && eligible(canonicalEnd) ? canonical : null;
  return { next: upcoming[0] ?? fallback, upcoming, past, cancelled, canonical, recurring, recurrencePattern };
}
