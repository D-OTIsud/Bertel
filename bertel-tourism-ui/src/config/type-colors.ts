import type { ArchetypeCode } from '../features/object-editor/archetypes';

/**
 * Une teinte par type (audit 2026-12-25, option 1), pour les repères et les pictogrammes.
 * Les noms restent en encre et les commandes à la couleur de l'organisation.
 * Les jetons --acc-* (00-foundations.css) reprennent ces valeurs : styles.guard le vérifie.
 */
export const TYPE_COLORS: Record<ArchetypeCode, string> = {
  HEB: '#0f6885',
  RES: '#b58629',
  ASC: '#3f9791',
  ITI: '#4f6f28',
  FMA: '#b34b3d',
  VIS: '#7e496b',
  SRV: '#967563',
};
