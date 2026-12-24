import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { registerHistoryGuard } from '@/lib/navigation-guard';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { moderationReturnHref } from '../moderation/moderation-visit';
import { enterEditor, type EditorOrigin } from './editor-origin';

const destinations = {
  explorer: { label: "Retour à l'Explorer", action: 'Quitter vers l’Explorer', detail: 'Vous retrouverez l’Explorer.' },
  crm: { label: 'Retour à l’établissement dans le CRM', action: 'Quitter vers le CRM', detail: 'Vous retrouverez l’établissement dans le CRM.' },
  moderation: { label: 'Retour à la modération', action: 'Quitter vers la modération', detail: 'Vous retrouverez la file de modération.' },
  other: { label: 'Retour', action: 'Quitter l’éditeur', detail: 'Vous quitterez cette page.' },
};

// Forward/back direction is available in recent browsers. For older browsers,
// a traversal out of a newly opened editor normally points to its predecessor.
function historyIndex() {
  return (window as Window & { navigation?: { currentEntry?: { index: number } } }).navigation?.currentEntry?.index;
}

export function useEditorReturn(objectId: string, dirty: boolean) {
  const router = useRouter();
  const [origin, setOrigin] = useState<EditorOrigin | null>(null);
  const [moderationSearch, setModerationSearch] = useState('');
  const moderation = moderationReturnHref(objectId, new URLSearchParams(moderationSearch));
  const [request, setRequest] = useState<'arrow' | number | null>(null);
  const departing = useRef(false);
  useLayoutEffect(() => {
    setOrigin(enterEditor(objectId));
    // On a cached re-entry, the browser URL may still be the queue's during render.
    setModerationSearch(window.location.search);
    setRequest(null);
    departing.current = false;
  }, [objectId]);

  useEffect(() => {
    if (!dirty) return;
    const url = window.location.href;
    const index = historyIndex();
    let restoring = 0;
    function onTraverse(event: PopStateEvent) {
      if (departing.current) return;
      if (restoring && window.location.href === url) {
        event.stopImmediatePropagation();
        setRequest(restoring);
        restoring = 0;
        return;
      }
      if (window.location.href.split('#')[0] === url.split('#')[0]) return;
      // popstate is not cancelable. Keep Next on the mounted form, restore the
      // cursor first, then offer a single decision. Never push a duplicate URL.
      event.stopImmediatePropagation();
      const next = historyIndex();
      restoring = index !== undefined && next !== undefined && next !== index ? next - index : -1;
      window.history.go(-restoring);
    }
    return registerHistoryGuard(onTraverse);
  }, [dirty, objectId]);

  const screen = moderation ? 'moderation' : origin?.screen;
  function leave() {
    departing.current = true;
    setRequest(null);
    if (typeof request === 'number') window.history.go(request);
    else if (origin) router.back();
    else router.replace(moderation ?? '/explorer');
  }

  return {
    moderationSearch,
    label: destinations[screen ?? 'explorer'].label,
    // A deep link may include a moderation hint without a matching history
    // entry. Forward and multi-step traversals are not the editor's back arrow.
    destination: typeof request === 'number'
      ? destinations[request === -1 && origin ? origin.screen : 'other']
      : destinations[screen ?? 'explorer'],
    open: request !== null,
    cancel: () => setRequest(null),
    confirm: leave,
    back: () => dirty ? setRequest('arrow') : leave(),
  };
}

export function EditorLeaveDialog({ navigation, name, local, contributor }: {
  navigation: ReturnType<typeof useEditorReturn>;
  name: string | null;
  local: boolean;
  contributor: boolean;
}) {
  const stay = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={navigation.open} onOpenChange={(open) => { if (!open) navigation.cancel(); }}>
      <DialogContent
        showClose={false}
        className="w-[calc(100%-2rem)] rounded-xl bg-surface p-5 text-ink"
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          event.preventDefault();
          stay.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        }}
      >
        <DialogTitle>Quitter l’éditeur ?</DialogTitle>
        <DialogDescription asChild>
          <div className="grid gap-3 text-sm text-ink-2">
            <p>{contributor ? 'Vos modifications n’ont pas encore été proposées à la modération.' : 'Vos modifications ne sont pas encore enregistrées dans la fiche.'}</p>
            {name !== null && <p className="rounded-lg bg-teal-soft p-3 font-semibold text-ink [overflow-wrap:anywhere]">{name.trim() || 'Nom vide'}</p>}
            <p>{local
              ? 'Elles seront reprises à la réouverture si la copie locale est encore disponible sur cet appareil.'
              : 'La copie locale est indisponible. Vous risquez de perdre vos modifications en quittant.'}</p>
            <p>{navigation.destination.detail}</p>
          </div>
        </DialogDescription>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button ref={stay} className="h-auto min-h-11 whitespace-normal" type="button" onClick={navigation.cancel}>Rester dans l’éditeur</Button>
          <Button variant="outline" className="h-auto min-h-11 whitespace-normal" type="button" onClick={navigation.confirm}>{navigation.destination.action}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
