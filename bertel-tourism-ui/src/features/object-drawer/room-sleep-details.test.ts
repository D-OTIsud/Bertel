import { formatRoomSleepDetails } from './room-sleep-details';
import { parseRoomTypes } from './utils';

describe('Couchages par unité', () => {
  it.each(['room_types', 'object_room_types'])('associe les couchages aux chambres par identifiant (%s)', alias => {
    const raw = { [alias]: [
      { id: 'family', capacity_total: 4, capacity_adults: 2, capacity_children: 2, quantity: 3 },
      { capacity_adults: '2', capacity_children: '0' },
      { id: 'legacy', max_capacity: 5 },
      { id: 'partial', capacity_adults: 1, capacity_children: '' },
      { id: 'single', capacity_total: 1 },
      { id: 'bed', bed_config_summary: 'Lit double' },
      { id: 'empty' },
    ] };
    const rooms = parseRoomTypes(raw);
    expect(rooms[1].id).toBe('room-1');
    expect(rooms[2].capacityAdults).toBe('5');
    expect(formatRoomSleepDetails(raw, [...rooms].reverse())).toEqual([
      '', 'Lit double', '1 place', '1 adulte', '5 places',
      '2 places · 2 adultes · 0 enfant', '4 places · 2 adultes · 2 enfants',
    ]);
    expect(parseRoomTypes(raw)).toEqual(rooms);
  });

  it('respecte la priorité des listes et écarte les capacités ambiguës', () => {
    const legacy = [{ id: 'a', capacity_total: 7 }];
    const raw = { room_types: [{ id: 'a', capacity_total: 2 }], object_room_types: legacy };
    const rooms = parseRoomTypes(raw);
    expect(formatRoomSleepDetails(raw, rooms)).toEqual(['2 places']);
    expect(formatRoomSleepDetails({ ...raw, room_types: [] }, rooms)).toEqual(['']);
    expect(formatRoomSleepDetails({ ...raw, room_types: null }, rooms)).toEqual(['7 places']);
    const collision = { room_types: [{ capacity_total: 3 }, { id: 'room-0', capacity_total: 4, bed_config: 'Lit simple' }] };
    expect(formatRoomSleepDetails(collision, parseRoomTypes(collision))).toEqual(['', 'Lit simple']);
  });
});
