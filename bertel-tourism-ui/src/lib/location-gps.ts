/** Parse one complete signed decimal as entered in the GPS fields. */
export function parseCoordString(value?: string | null): number | null {
  const trimmed = value?.trim() ?? '';
  if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

type MainGpsPair =
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'valid'; latitude: number; longitude: number };

export function parseMainGpsPair(
  latitude?: string | null,
  longitude?: string | null,
): MainGpsPair {
  if (!latitude?.trim() && !longitude?.trim()) {
    return { status: 'missing' };
  }

  const lat = parseCoordString(latitude);
  const lon = parseCoordString(longitude);
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180
    || (lat === 0 && lon === 0)) {
    return { status: 'invalid' };
  }

  return { status: 'valid', latitude: lat, longitude: lon };
}

export const MAIN_LOCATION_GPS_REQUIRED = 'MAIN_LOCATION_GPS_REQUIRED';

export const INVALID_GPS_PAIR_MESSAGE =
  'Vérifiez la latitude (−90 à 90) et la longitude (−180 à 180), ou placez le repère sur la carte. Le point 0, 0 ne situe pas la fiche.';
