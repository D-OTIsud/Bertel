// Audit 3.4 : le catalogue porte des codes anglais (ref_capacity_metric), l'écran parle français.
const CAPACITY_UNITS: Record<string, readonly [singular: string, plural: string]> = {
  pax: ['personne', 'personnes'],
  seat: ['place', 'places'],
  place: ['place', 'places'],
  bed: ['lit', 'lits'],
  room: ['chambre', 'chambres'],
  pitch: ['emplacement', 'emplacements'],
  campervan: ['camping-car', 'camping-cars'],
  tent: ['tente', 'tentes'],
  vehicle: ['véhicule', 'véhicules'],
  bike: ['vélo', 'vélos'],
  m2: ['m²', 'm²'],
};

/** Unité écrite en français ; un code inconnu reste tel quel. Une plage (« 10-20 ») est au pluriel. */
export function frenchCapacityUnit(unit: string, value: string, metricCode = ''): string {
  const forms = unit === 'room' && metricCode === 'meeting_rooms' ? (['salle', 'salles'] as const) : CAPACITY_UNITS[unit];
  return forms ? forms[Number(value.replace(',', '.')) <= 1 ? 0 : 1] : unit;
}

export const DIFFICULTY_WORDS = ['très facile', 'facile', 'moyen', 'difficile', 'très difficile'] as const;

/** Niveau 1 à 5 : « 2 sur 5 · facile ». Un libellé déjà écrit reste tel quel. */
export function formatDifficulty(raw: string): string {
  const word = DIFFICULTY_WORDS[Number(raw) - 1];
  return word ? `${Number(raw)} sur 5 · ${word}` : raw;
}
