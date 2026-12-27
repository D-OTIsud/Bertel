import {
  OPENING_CYCLIC_SENTINEL_YEAR,
  encodeCyclicDate, encodeCyclicRange, decodeCyclicMonthDay,
  decodeCyclicFields, encodeCyclicFields, EMPTY_CYCLIC_FIELDS,
  periodRank,
  periodsPartialOverlap, findPeriodConflicts, periodsInForce,
  type RecurrencePeriod,
} from './opening-recurrence';

const base = (o: Partial<RecurrencePeriod>): RecurrencePeriod => ({
  recurrence: 'cyclic', isClosure: false, startDate: '', endDate: '', label: '', ...o,
});

describe('cyclic sentinel encoding', () => {
  test('encodes month+day in sentinel year, no wrap', () => {
    expect(encodeCyclicDate(5, 1)).toBe('2000-05-01');
    expect(encodeCyclicDate(9, 30)).toBe('2000-09-30');
  });
  test('sentinel year constant is 2000', () => {
    expect(OPENING_CYCLIC_SENTINEL_YEAR).toBe(2000);
  });
  test('decodes month/day ignoring year', () => {
    expect(decodeCyclicMonthDay('2000-05-01')).toEqual({ month: 5, day: 1 });
    expect(decodeCyclicMonthDay('2001-02-15')).toEqual({ month: 2, day: 15 });
  });
  test('encodeCyclicRange clamps an impossible day to the month last day', () => {
    expect(encodeCyclicRange(2, 31, 2, 31).startDate).toBe('2000-02-29'); // 2000 is leap
    expect(encodeCyclicRange(2, 31, 2, 31).endDate).toBe('2000-02-29');
  });
});

describe('cyclic picker fields (modal state)', () => {
  test('a lone start month encodes nothing yet, but the pick is preserved as fields', () => {
    const fields = { ...EMPTY_CYCLIC_FIELDS, startMonth: '5' };
    expect(encodeCyclicFields(fields)).toEqual({ startDate: '', endDate: '' });
    expect(fields.startMonth).toBe('5'); // the field state itself keeps the chosen month
  });
  test('both months default the days (start→1, end→last real day)', () => {
    expect(encodeCyclicFields({ startMonth: '5', startDay: '', endMonth: '9', endDay: '' }))
      .toEqual({ startDate: '2000-05-01', endDate: '2000-09-30' });
    expect(encodeCyclicFields({ startMonth: '2', startDay: '', endMonth: '2', endDay: '' }))
      .toEqual({ startDate: '2000-02-01', endDate: '2000-02-29' }); // 2000 is leap
  });
  test('explicit days are honoured and clamped', () => {
    expect(encodeCyclicFields({ startMonth: '6', startDay: '10', endMonth: '8', endDay: '20' }))
      .toEqual({ startDate: '2000-06-10', endDate: '2000-08-20' });
  });
  test('decode round-trips an encoded range back to picker strings', () => {
    expect(decodeCyclicFields('2000-05-01', '2000-09-30'))
      .toEqual({ startMonth: '5', startDay: '1', endMonth: '9', endDay: '30' });
    expect(decodeCyclicFields('', '')).toEqual(EMPTY_CYCLIC_FIELDS);
  });
});

describe('rank', () => {
  test('closure > fixed > cyclic > base', () => {
    expect(periodRank(base({ isClosure: true }))).toBe(4);
    expect(periodRank(base({ recurrence: 'fixed', startDate: '2025-01-01', endDate: '2025-02-01' }))).toBe(3);
    expect(periodRank(base({ recurrence: 'cyclic', startDate: '2000-05-01', endDate: '2000-09-30' }))).toBe(2);
    expect(periodRank(base({ recurrence: 'always' }))).toBe(1);
  });
});

describe('periods in force on a date (same rule as internal.compute_open_status)', () => {
  const always = base({ recurrence: 'always', label: 'base' });
  const summer = base({ startDate: '2000-05-01', endDate: '2000-09-30', label: 'summer' });
  const august = base({ startDate: '2000-08-01', endDate: '2000-08-15', label: 'august' });
  const overNewYear = base({ startDate: '2000-12-20', endDate: '2001-01-05', label: 'over new year' });
  const fixed = base({ recurrence: 'fixed', startDate: '2026-06-01', endDate: '2026-08-31', label: 'fixed' });
  const closure = base({ recurrence: 'fixed', isClosure: true, startDate: '2026-08-10', endDate: '2026-08-10', label: 'closure' });
  const inForce = (date: string, ...periods: RecurrencePeriod[]) => periodsInForce(periods, date).map((p) => p.label);

  test('a fixed period applies between its two dates, both included', () => {
    expect(inForce('2026-05-31', fixed)).toEqual([]);
    expect(inForce('2026-06-01', fixed)).toEqual(['fixed']);
    expect(inForce('2026-08-31', fixed)).toEqual(['fixed']);
    expect(inForce('2026-09-01', fixed)).toEqual([]);
    expect(inForce('2027-07-01', fixed)).toEqual([]);
  });
  test('a yearly period ignores the year, even when it runs over New Year', () => {
    const wholeYear = base({ startDate: '2026-01-01', endDate: '2026-12-31', label: 'whole year' });
    expect(inForce('2027-01-01', wholeYear)).toEqual(['whole year']);
    expect(inForce('2026-12-31', overNewYear)).toEqual(['over new year']);
    expect(inForce('2027-01-05', overNewYear)).toEqual(['over new year']);
    expect(inForce('2027-01-06', overNewYear)).toEqual([]);
  });
  test('closure beats fixed dates, then the yearly season, then the base period', () => {
    expect(inForce('2026-08-10', always, summer, fixed, closure)).toEqual(['closure']);
    expect(inForce('2026-08-11', always, summer, fixed, closure)).toEqual(['fixed']);
    expect(inForce('2026-09-15', always, summer, fixed, closure)).toEqual(['summer']);
    expect(inForce('2026-11-01', always, summer, fixed, closure)).toEqual(['base']);
  });
  test('at the same level the narrowest wins, and equal ones all apply', () => {
    expect(inForce('2026-08-10', summer, august)).toEqual(['august']);
    expect(inForce('2026-11-01', always, { ...always, label: 'second base' })).toEqual(['base', 'second base']);
  });
});

describe('partial overlap (same layer)', () => {
  test('two cyclics crossing => true', () => {
    const a = base({ startDate: '2000-05-01', endDate: '2000-09-30' });
    const b = base({ startDate: '2000-08-01', endDate: '2000-10-31' });
    expect(periodsPartialOverlap(a, b)).toBe(true);
  });
  test('two identical cyclic windows => conflict (true)', () => {
    const a = base({ startDate: '2000-05-01', endDate: '2000-09-30' });
    const b = base({ startDate: '2000-05-01', endDate: '2000-09-30' });
    expect(periodsPartialOverlap(a, b)).toBe(true);
  });
  test('nested cyclic (containment) => false', () => {
    const a = base({ startDate: '2000-05-01', endDate: '2000-09-30' });
    const b = base({ startDate: '2000-08-01', endDate: '2000-08-15' });
    expect(periodsPartialOverlap(a, b)).toBe(false);
  });
  test('cyclic wrap dec->feb partially crossing feb->mar => true', () => {
    const a = base({ startDate: '2000-12-15', endDate: '2001-02-15' });
    const b = base({ startDate: '2000-02-01', endDate: '2000-03-31' });
    expect(periodsPartialOverlap(a, b)).toBe(true);
  });
  test('cyclic period fully inside a wrap window (containment) => false', () => {
    const a = base({ startDate: '2000-12-15', endDate: '2001-02-15' });
    const b = base({ startDate: '2000-01-01', endDate: '2000-01-31' });
    expect(periodsPartialOverlap(a, b)).toBe(false);
  });
  test('different rank never conflicts', () => {
    const a = base({ recurrence: 'fixed', startDate: '2025-06-01', endDate: '2025-08-01' });
    const b = base({ recurrence: 'cyclic', startDate: '2000-05-01', endDate: '2000-09-30' });
    expect(periodsPartialOverlap(a, b)).toBe(false);
  });
  test('fixed periods in different years never overlap', () => {
    const a = base({ recurrence: 'fixed', startDate: '2025-06-01', endDate: '2025-08-01' });
    const b = base({ recurrence: 'fixed', startDate: '2026-06-01', endDate: '2026-08-01' });
    expect(periodsPartialOverlap(a, b)).toBe(false);
  });
});

describe('findPeriodConflicts', () => {
  test('ignores closures and different ranks', () => {
    const candidate = base({ recurrence: 'fixed', startDate: '2025-06-01', endDate: '2025-08-01', label: 'Festival' });
    const existing = [
      base({ recurrence: 'cyclic', startDate: '2000-05-01', endDate: '2000-09-30', label: 'Haute' }),
      base({ isClosure: true, recurrence: 'fixed', startDate: '2025-06-10', endDate: '2025-06-12', label: 'Ferie' }),
    ];
    expect(findPeriodConflicts(candidate, existing)).toEqual([]);
  });
  test('flags same-rank partial overlap with the conflicting label', () => {
    const candidate = base({ recurrence: 'cyclic', startDate: '2000-08-01', endDate: '2000-10-31', label: 'Mi' });
    const existing = [base({ recurrence: 'cyclic', startDate: '2000-05-01', endDate: '2000-09-30', label: 'Haute' })];
    expect(findPeriodConflicts(candidate, existing).map((c) => c.label)).toEqual(['Haute']);
  });
});
