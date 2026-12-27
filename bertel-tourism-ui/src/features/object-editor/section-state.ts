import { createContext } from 'react';
import type { EditorNavSectionState, EditorNavStatus } from './shell/EditorNav';

/** Un seul état par section, lu par l'en-tête, le menu et le panneau de publication. */
export const SECTION_STATE_LABEL: Record<EditorNavStatus, string> = {
  ok: 'Complet',
  warn: 'À compléter',
  req: 'Bloque la publication',
  na: 'Non applicable',
  quiet: 'Facultatif',
};

export const SectionStateContext = createContext<Record<string, EditorNavSectionState> | null>(null);
