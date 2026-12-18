import {
  addBedRow,
  applyAdults,
  applyChildren,
  applyCouchagesTotal,
  buildBedRows,
  computeRoomsCapacitySum,
  createRoomDraft,
  computeUnitCount,
  removeBedRow,
  roomCouchages,
  setBedType,
  splitRoomAmenities,
  syncCapacityWithRooms,
  syncDerivedStructural,
  unitCountMetricCode,
  updateBedQuantity,
  upsertMaxCapacity,
} from './rooms-utils';
import type { ObjectWorkspaceRoomBed } from '../../../../services/object-workspace-parser';

const bed = (code: string, q = '1'): ObjectWorkspaceRoomBed =>
  ({ bedTypeId: `id-${code}`, bedTypeCode: code, bedTypeLabel: code, quantity: q });

describe('bed-row helpers', () => {
  it('addBedRow appends a blank row with quantity 1', () => {
    expect(addBedRow([])).toEqual([{ bedTypeId: '', bedTypeCode: '', bedTypeLabel: '', quantity: '1' }]);
  });
  it('setBedType sets the bed type of one row', () => {
    expect(setBedType(addBedRow([]), 0, { id: 'id-double', code: 'double', label: 'Lit double' })).toEqual([
      { bedTypeId: 'id-double', bedTypeCode: 'double', bedTypeLabel: 'Lit double', quantity: '1' },
    ]);
  });
  it('updateBedQuantity clamps to at least 1', () => {
    expect(updateBedQuantity([bed('double')], 0, '0')[0].quantity).toBe('1');
    expect(updateBedQuantity([bed('double')], 0, '3')[0].quantity).toBe('3');
  });
  it('removeBedRow drops the row at the index', () => {
    expect(removeBedRow([bed('double'), bed('single')], 0)).toEqual([bed('single')]);
  });
  it('buildBedRows maps to DB rows, skips unknown codes, dedupes, 1-based position', () => {
    const map = new Map([['double', 'uuid-d'], ['single', 'uuid-s']]);
    expect(buildBedRows([bed('double', '2'), bed('unknown'), bed('single'), bed('double', '5')], map)).toEqual([
      { bed_type_id: 'uuid-d', quantity: 2, position: 1 },
      { bed_type_id: 'uuid-s', quantity: 1, position: 2 },
    ]);
  });
});

describe('roomCouchages / computeRoomsCapacitySum', () => {
  it('uses capacity_total when set', () => {
    expect(roomCouchages({ capacityTotal: '4', capacityAdults: '2' })).toBe(4);
  });
  it('falls back to adults + children when total is empty (the §66 « 0 couchages » bug)', () => {
    expect(roomCouchages({ capacityTotal: '', capacityAdults: '2', capacityChildren: '1' })).toBe(3);
    expect(roomCouchages({ capacityTotal: '', capacityAdults: '2' })).toBe(2);
  });
  it('sums effective couchages × unités (empty quantity = 1)', () => {
    expect(
      computeRoomsCapacitySum([
        { capacityTotal: '', capacityAdults: '2', quantity: '' }, // 2 × 1
        { capacityTotal: '3', quantity: '4' }, // 3 × 4
      ]),
    ).toBe(14);
  });
});

describe('createRoomDraft', () => {
  it('assigns a stable UUID and marks the unsaved row as new', () => {
    const draft = createRoomDraft([]);
    expect(draft.recordId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(draft.isNew).toBe(true);
    expect(createRoomDraft([draft]).recordId).not.toBe(draft.recordId);
  });
});

const OPTIONS = [
  { id: 'm-max', code: 'max_capacity', label: 'Capacité max.' },
  { id: 'm-bed', code: 'bedrooms', label: 'Chambres' },
  { id: 'm-pit', code: 'pitches', label: 'Emplacements' },
  { id: 'm-mtg', code: 'meeting_rooms', label: 'Salles de réunion' },
];

type Item = {
  recordId: string | null;
  metricId: string;
  metricCode: string;
  metricLabel: string;
  unit: string;
  value: string;
  effectiveFrom: string;
  effectiveTo: string;
};

function mod(items: Item[] = [], options = OPTIONS) {
  return { metricOptions: options, capacityItems: items };
}

describe('upsertMaxCapacity', () => {
  it('creates a max_capacity item from scratch when none exists', () => {
    const next = upsertMaxCapacity(mod([]), '8');
    expect(next.capacityItems).toHaveLength(1);
    expect(next.capacityItems[0]).toMatchObject({
      recordId: null,
      metricId: 'm-max',
      metricCode: 'max_capacity',
      value: '8',
    });
  });

  it('mutates the existing max_capacity item in place (preserves recordId/metricId)', () => {
    const next = upsertMaxCapacity(
      mod([
        { recordId: 'r1', metricId: 'm-max', metricCode: 'max_capacity', metricLabel: 'Capacité max.', unit: 'pax', value: '8', effectiveFrom: '', effectiveTo: '' },
      ]),
      '9',
    );
    expect(next.capacityItems).toHaveLength(1);
    expect(next.capacityItems[0]).toMatchObject({ recordId: 'r1', metricId: 'm-max', value: '9' });
  });

  it('is a no-op when max_capacity is not applicable (absent from metricOptions)', () => {
    const next = upsertMaxCapacity(mod([], []), '8');
    expect(next.capacityItems).toHaveLength(0);
  });
});

describe('unitCountMetricCode', () => {
  it('maps built lodging to bedrooms', () => {
    expect(unitCountMetricCode('HOT')).toBe('bedrooms');
    expect(unitCountMetricCode('HLO')).toBe('bedrooms');
    expect(unitCountMetricCode('RVA')).toBe('bedrooms');
  });
  it('maps open-air to pitches', () => {
    expect(unitCountMetricCode('HPA')).toBe('pitches');
    expect(unitCountMetricCode('CAMP')).toBe('pitches');
    expect(unitCountMetricCode('camp')).toBe('pitches');
  });
});

describe('computeUnitCount', () => {
  it('sums quantities, empty quantity counts as 1', () => {
    expect(computeUnitCount([{ quantity: '3' }, { quantity: '' }, { quantity: '2' }])).toBe(6);
  });
});

describe('syncDerivedStructural', () => {
  it('derives bedrooms (HOT) and meeting_rooms read-only when present', () => {
    const next = syncDerivedStructural(mod([]), [{ quantity: '3' }, { quantity: '2' }], 1, 'HOT');
    const bed = next.capacityItems.find((i) => i.metricCode === 'bedrooms');
    const mtg = next.capacityItems.find((i) => i.metricCode === 'meeting_rooms');
    expect(bed).toMatchObject({ metricId: 'm-bed', value: '5', recordId: null });
    expect(mtg).toMatchObject({ metricId: 'm-mtg', value: '1' });
  });

  it('derives pitches (CAMP), not bedrooms', () => {
    const next = syncDerivedStructural(mod([]), [{ quantity: '4' }], 0, 'CAMP');
    expect(next.capacityItems.find((i) => i.metricCode === 'pitches')?.value).toBe('4');
    expect(next.capacityItems.some((i) => i.metricCode === 'bedrooms')).toBe(false);
    expect(next.capacityItems.some((i) => i.metricCode === 'meeting_rooms')).toBe(false);
  });

  it('removes a derived row when the count drops to zero', () => {
    const seeded = mod([
      { recordId: 'b1', metricId: 'm-bed', metricCode: 'bedrooms', metricLabel: 'Chambres', unit: 'chambre', value: '3', effectiveFrom: '', effectiveTo: '' },
    ]);
    const next = syncDerivedStructural(seeded, [], 0, 'HOT');
    expect(next.capacityItems.some((i) => i.metricCode === 'bedrooms')).toBe(false);
  });

  it('never injects a metric absent from metricOptions', () => {
    const next = syncDerivedStructural(mod([], [OPTIONS[0]]), [{ quantity: '3' }], 1, 'HOT');
    expect(next.capacityItems).toHaveLength(0); // ni bedrooms ni meeting_rooms applicables
  });

  it('preserves the loaded max_capacity item untouched', () => {
    const seeded = mod([
      { recordId: 'r1', metricId: 'm-max', metricCode: 'max_capacity', metricLabel: 'Capacité max.', unit: 'pax', value: '48', effectiveFrom: '', effectiveTo: '' },
    ]);
    const next = syncDerivedStructural(seeded, [{ quantity: '3' }], 0, 'HOT');
    expect(next.capacityItems.find((i) => i.metricCode === 'max_capacity')).toMatchObject({ recordId: 'r1', value: '48' });
  });
});

describe('couchages lock helpers', () => {
  it('applyCouchagesTotal pre-fills adults = total, children = 0', () => {
    expect(applyCouchagesTotal('4')).toEqual({ capacityTotal: '4', capacityAdults: '4', capacityChildren: '0' });
  });
  it('applyCouchagesTotal treats empty/invalid total as 0 adults', () => {
    expect(applyCouchagesTotal('')).toEqual({ capacityTotal: '', capacityAdults: '0', capacityChildren: '0' });
  });
  it('applyAdults rebalances children so adults + children = total', () => {
    expect(applyAdults('1', '4')).toEqual({ capacityAdults: '1', capacityChildren: '3' });
  });
  it('applyAdults clamps adults to [0, total]', () => {
    expect(applyAdults('9', '4')).toEqual({ capacityAdults: '4', capacityChildren: '0' });
    expect(applyAdults('-2', '4')).toEqual({ capacityAdults: '0', capacityChildren: '4' });
  });
  it('applyChildren rebalances adults so adults + children = total', () => {
    expect(applyChildren('1', '4')).toEqual({ capacityAdults: '3', capacityChildren: '1' });
  });
  it('applyChildren clamps children to [0, total]', () => {
    expect(applyChildren('9', '4')).toEqual({ capacityAdults: '0', capacityChildren: '4' });
  });
});

describe('splitRoomAmenities', () => {
  const group = (familyCode: string, familyLabel: string, opts: [string, string][]) => ({
    familyCode, familyLabel, options: opts.map(([code, label]) => ({ id: code, code, label })),
  });
  const groups = [
    group('general', 'Général', [['wifi', 'Wi-Fi'], ['tv', 'Télévision']]),
    group('services', 'Services', [['concierge', 'Conciergerie'], ['shuttle', 'Navette']]),
  ];

  it('puts curated common codes flat (in curated order); the rest stay in categories', () => {
    const { common, categories } = splitRoomAmenities(groups, () => true);
    expect(common.map((o) => o.code)).toEqual(['wifi', 'tv']); // ROOM_COMMON order, common only
    // « general » drops out — both its amenities are common, so the category is empty.
    expect(categories).toEqual([
      { familyCode: 'services', familyLabel: 'Services', options: [
        { id: 'concierge', code: 'concierge', label: 'Conciergerie' },
        { id: 'shuttle', code: 'shuttle', label: 'Navette' },
      ] },
    ]);
  });

  it('honours the availability filter for both common and categories', () => {
    const { common, categories } = splitRoomAmenities(groups, (o) => o.code !== 'wifi' && o.code !== 'concierge');
    expect(common.map((o) => o.code)).toEqual(['tv']);
    expect(categories).toEqual([
      { familyCode: 'services', familyLabel: 'Services', options: [{ id: 'shuttle', code: 'shuttle', label: 'Navette' }] },
    ]);
  });
});

describe('automatic capacity calculations respect dated rows', () => {
  function row(code: string, from = '', to = ''): Item {
    const metric = OPTIONS.find((option) => option.code === code)!;
    return {
      recordId: 'original-' + code, metricId: metric.id, metricCode: code,
      metricLabel: metric.label, value: '2', unit: '', effectiveFrom: from, effectiveTo: to,
    };
  }

  it.each([
    ['HOT', 'bedrooms', '2025-01-01', '2025-12-31'],
    ['HLO', 'bedrooms', '', '2027-12-31'],
    ['RVA', 'bedrooms', '2026-01-01', ''],
    ['CAMP', 'pitches', '2025-01-01', ''],
    ['HPA', 'pitches', '', '2027-12-31'],
  ])('does not replace or shadow dated %s rows on increases or removals', (type, metric, from, to) => {
    const cap = mod([row(metric, from, to), row('meeting_rooms', from, to), row('max_capacity', from, to)]);
    const before = JSON.parse(JSON.stringify(cap));
    for (const count of [3, 0]) {
      const next = count ? [{ quantity: String(count), capacityTotal: '1' }] : [];
      expect(syncDerivedStructural(cap, next, count, type)).toEqual(before);
      expect(syncCapacityWithRooms(cap, [{ quantity: '2', capacityTotal: '1' }], next)).toBeNull();
    }
    expect(cap).toEqual(before);
  });

  it('updates independent undated counts and preserves dated IDs on an explicit maximum edit', () => {
    const maximum = row('max_capacity', '2026-01-01');
    const bedrooms = row('bedrooms');
    const meeting = row('meeting_rooms', '', '2027-01-01');
    const cap = syncDerivedStructural(mod([maximum, bedrooms, meeting]), [{ quantity: '3' }], 0, 'HOT');
    expect(cap.capacityItems).toEqual([maximum, { ...bedrooms, value: '3' }, meeting]);
    expect(upsertMaxCapacity(cap, '20').capacityItems[0]).toEqual({ ...maximum, value: '20' });
  });

  it('leaves ambiguous counts untouched', () => {
    const cap = mod([row('bedrooms'), { ...row('bedrooms'), recordId: 'second' }]);
    expect(syncDerivedStructural(cap, [], 0, 'HOT')).toEqual(cap);
  });
});
