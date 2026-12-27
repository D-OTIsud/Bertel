import { useSyncExternalStore } from 'react';

// La plateforme ne change pas pendant la session : rien à surveiller.
const subscribe = () => () => {};
const isApplePlatform = () => /Mac|iPhone|iPad/.test(navigator.platform);

/** « ⌘K » sur Mac, « Ctrl K » ailleurs. Le rendu serveur annonce « Ctrl K ». */
export function useShortcutLabel(key: string): string {
  const apple = useSyncExternalStore(subscribe, isApplePlatform, () => false);
  return apple ? `⌘${key}` : `Ctrl ${key}`;
}
