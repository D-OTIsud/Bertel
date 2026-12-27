import { createContext, useCallback, useMemo, useState } from 'react';

export interface SectionDisclosure {
  isClosed: (num: string) => boolean;
  open: (num: string) => void;
  toggle: (num: string) => void;
}

/** Null outside the editor page: a section then has no fold control. */
export const SectionDisclosureContext = createContext<SectionDisclosure | null>(null);

interface Decided {
  record: string;
  closed: ReadonlySet<string>;
}

/**
 * Finished sections start folded (audit 3.5). The choice is made once, when a record is first
 * readable: a section that becomes complete while someone types never folds under their fingers.
 */
export function useSectionDisclosure() {
  const [decided, setDecided] = useState<Decided | null>(null);
  const change = useCallback((num: string, next: (isClosed: boolean) => boolean) => setDecided((current) => {
    if (!current) return current;
    const isClosed = current.closed.has(num);
    if (next(isClosed) === isClosed) return current;
    const closed = new Set(current.closed);
    if (isClosed) closed.delete(num); else closed.add(num);
    return { ...current, closed };
  }), []);
  const open = useCallback((num: string) => change(num, () => false), [change]);
  const toggle = useCallback((num: string) => change(num, (isClosed) => !isClosed), [change]);
  /** Call during render once the record can be read. */
  const decide = (record: string, finished: () => readonly string[]) => {
    if (decided?.record !== record) setDecided({ record, closed: new Set(finished()) });
  };
  const context = useMemo<SectionDisclosure>(
    () => ({ isClosed: (num) => decided?.closed.has(num) ?? false, open, toggle }),
    [decided, open, toggle],
  );
  return { context, open, decide };
}
