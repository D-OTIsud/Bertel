import { useEffect, useState, type RefObject } from 'react';
import { useSessionStore } from '@/store/session-store';
import { localDraftKey } from './local-draft-key';

type CrmContext = { view: 'annuaire' | 'taches' | 'timeline'; originActorId?: string };
export type EditorOrigin = {
  objectId: string;
  screen: 'explorer' | 'crm' | 'moderation';
  crm?: CrmContext;
  userId: string | null;
};

// Keep the origin on the two actual history entries. The in-memory handoff spans
// only the client navigation to the editor. No actor name or draft in the URL.
let pending: EditorOrigin | null = null;

export function rememberEditorOrigin(objectId: string, crm?: CrmContext) {
  const screen = window.location.pathname.replace(/\/$/, '').slice(1);
  pending = null;
  if (screen !== 'explorer' && screen !== 'moderation' && !(screen === 'crm' && crm)) return;
  const origin: EditorOrigin = { objectId, screen, crm, userId: useSessionStore.getState().userId };
  window.history.replaceState({ ...window.history.state, bertelEditorOrigin: origin }, '');
  pending = origin;
}

export function enterEditor(objectId: string): EditorOrigin | null {
  const previous = window.history.state?.bertelEditorEntry as EditorOrigin | undefined;
  const origin = pending;
  pending = null;
  if (previous?.objectId === objectId && previous.userId === useSessionStore.getState().userId) return previous;
  if (origin?.objectId !== objectId || origin.userId !== useSessionStore.getState().userId) return null;
  window.history.replaceState({ ...window.history.state, bertelEditorEntry: origin }, '');
  return origin;
}

export function editorReturnTarget(): EditorOrigin | null {
  const origin = window.history.state?.bertelEditorOrigin as EditorOrigin | undefined;
  return origin && window.location.pathname.replace(/\/$/, '') === '/' + origin.screen
    && origin.userId === useSessionStore.getState().userId ? origin : null;
}

export function forgetEditorOrigin() {
  const { bertelEditorOrigin: _origin, ...state } = window.history.state ?? {};
  if (_origin) window.history.replaceState(state, '');
}

// A result can be virtualized or waiting for the CRM query. Focus its actual
// control when mounted, without disturbing the restored Explorer scroll offset.
export function useEditorReturnTarget(objectId: string, target: RefObject<HTMLElement | null>, ready: boolean) {
  const userId = useSessionStore((state) => state.userId);
  const [draftKey, setDraftKey] = useState<string | null>(null);
  useEffect(() => {
    if (!ready || !target.current || editorReturnTarget()?.objectId !== objectId) return;
    const key = userId && localDraftKey(userId, objectId);
    function refresh() {
      try {
        const raw = key && window.localStorage.getItem(key);
        const copy = raw && JSON.parse(raw);
        setDraftKey(copy?.objectId === objectId && copy.draft ? key : null);
      } catch { setDraftKey(null); }
    }
    function onStorage(event: StorageEvent) {
      if (event.key === key || event.key === null) refresh();
    }
    refresh();
    window.addEventListener('storage', onStorage);
    const control = target.current;
    const frame = requestAnimationFrame(() => {
      if (control.isConnected && (document.activeElement === document.body || document.activeElement?.id === 'main-content')) {
        control.focus({ preventScroll: true });
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('storage', onStorage);
    };
  }, [objectId, target, ready, userId]);
  return Boolean(userId && draftKey === localDraftKey(userId, objectId));
}
