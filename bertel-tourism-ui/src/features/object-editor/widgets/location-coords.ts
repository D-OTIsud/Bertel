/** Canonical string format written back to object_location fields. */
export function formatCoordString(value: number): string {
  return value.toFixed(6);
}

export const REUNION_MAP_CENTER = {
  longitude: 55.536384,
  latitude: -21.130568,
} as const;

export const LOCATION_MAP_DEFAULT_ZOOM = 10;
export const LOCATION_MAP_PIN_ZOOM = 14;
