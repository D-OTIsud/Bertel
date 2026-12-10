export const PNA_ACCESS_OPTIONS = [
  { v: 'unrestricted', l: 'Accès libre' },
  { v: 'restricted', l: 'Accès réglementé' },
  { v: 'closed_to_public', l: 'Fermé au public' },
] as const;

export type PnaSiteAccess = typeof PNA_ACCESS_OPTIONS[number]['v'];

export function parsePnaSiteAccess(value: unknown): PnaSiteAccess | null {
  return PNA_ACCESS_OPTIONS.find(({ v }) => v === value)?.v ?? null;
}
