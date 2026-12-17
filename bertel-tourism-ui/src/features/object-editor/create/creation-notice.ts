import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { sessionQueryScopeKey } from '../../../app/session-query-cache';
import { useSessionStore } from '../../../store/session-store';

export type CreationOutcome = 'nature-unconfirmed';

// A single in-memory marker. Never persist an assignment, a backend error or a URL.
interface Marker { scope: string; objectId: string }
const usePending = create<{ marker: Marker | null }>(() => ({ marker: null }));
const announced = new WeakSet<Marker>();
let unsubscribe: (() => void) | undefined;

function clear(marker: Marker) {
  if (usePending.getState().marker !== marker) return;
  unsubscribe?.();
  unsubscribe = undefined;
  usePending.setState({ marker: null });
}

export function rememberCreationOutcome(objectId: string, outcome?: CreationOutcome) {
  const previous = usePending.getState().marker;
  if (previous) clear(previous);
  const session = useSessionStore.getState();
  if (outcome !== 'nature-unconfirmed' || session.status !== 'ready' || !session.userId) return;
  const marker = { scope: sessionQueryScopeKey(session), objectId };
  unsubscribe = useSessionStore.subscribe((next, previous) => {
    if (sessionQueryScopeKey(next) !== marker.scope || next.authAuthority?.epoch !== previous.authAuthority?.epoch) clear(marker);
  });
  usePending.setState({ marker });
}

/** Called on committed shell navigations, never on a temporary editor unmount. */
export function clearAbandonedCreation(pathname: string) {
  const marker = usePending.getState().marker;
  if (marker && pathname.replace(/\/$/, '') !== `/objects/${marker.objectId}/edit`) clear(marker);
}

export function useCreationNotice(objectId: string) {
  const scope = useSessionStore(sessionQueryScopeKey);
  const marker = usePending((state) => state.marker);
  return marker?.objectId === objectId && marker.scope === scope ? () => clear(marker) : null;
}

// Keep the warning visible on remount but announce only the first committed display.
export function useCreationAnnouncement() {
  const marker = usePending((state) => state.marker);
  const [shown, setShown] = useState<Marker | null>(null);
  const repeated = marker !== null && marker !== shown && announced.has(marker);
  useEffect(() => {
    if (marker && !announced.has(marker)) setShown(marker);
  }, [marker]);
  useEffect(() => {
    if (shown) announced.add(shown);
  }, [shown]);
  return { repeated, visible: repeated || (marker !== null && marker === shown) };
}
