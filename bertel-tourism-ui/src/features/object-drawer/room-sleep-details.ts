import { readArray, readString, type RoomTypeItem } from './utils';

// Drawer only. The shared parser also serves exports, where capacityAdults
// can contain a legacy maximum and cannot establish the adult/child split.
export function formatRoomSleepDetails(raw: Record<string, unknown>, rooms: readonly RoomTypeItem[]): string[] {
  function count(value: unknown): number | undefined {
    const text = readString(value).trim();
    return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : undefined;
  }
  function label(value: number | undefined, unit: string): string {
    return value === undefined ? '' : `${value} ${unit}${value > 1 ? 's' : ''}`;
  }

  const capacityById = new Map<string, string>();
  readArray(raw.room_types ?? raw.object_room_types).forEach((row, index) => {
    const id = readString(row.id, `room-${index}`);
    if (capacityById.has(id)) {
      // An explicit ID may also collide with a generated one. Keep only the parsed beds.
      capacityById.set(id, '');
      return;
    }
    const adults = count(row.capacity_adults);
    const children = count(row.capacity_children);
    const total = count(row.capacity_total) ?? count(row.max_capacity)
      ?? (adults !== undefined && children !== undefined ? adults + children : undefined);
    capacityById.set(id, [label(total, 'place'), label(adults, 'adulte'), label(children, 'enfant')]
      .filter(Boolean).join(' · '));
  });
  return rooms.map(room => [capacityById.get(room.id), room.beds === 'n/a' ? '' : room.beds]
    .filter(Boolean).join(' · '));
}
