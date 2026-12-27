'use client';

import { usePathname } from 'next/navigation';
import { GlobalObjectSearch } from './GlobalObjectSearch';
import { sessionQueryScopeKey } from '../../app/session-query-cache';
import { Menu } from 'lucide-react';
import { useSessionStore } from '../../store/session-store';
import { useUiStore } from '../../store/ui-store';
import { realtimeScopeKey } from '../../lib/realtime-scope';
import { LivePresenceIndicator } from './LivePresenceIndicator';
import { CreateObjectButton } from '../../features/object-editor/create/CreateObjectButton';

function pageLabelFromPath(pathname: string | null): string {
  if (!pathname || pathname === '/') return 'Accueil';
  const seg = pathname.replace(/^\//, '').split('/')[0] ?? '';
  const map: Record<string, string> = {
    explorer: 'Explorer',
    dashboard: 'Tableau de bord',
    crm: 'CRM',
    moderation: 'Modération',
    aide: 'Aide',
    listes: 'Listes',
    rgpd: 'RGPD',
    audits: 'Audits',
    publications: 'Publications',
    settings: 'Paramètres',
    login: 'Connexion',
  };
  return map[seg] ?? seg.charAt(0).toUpperCase() + seg.slice(1);
}

export function TopBar() {
  const pathname = usePathname();
  const pageLabel = pageLabelFromPath(pathname);
  const PageTitle = /^\/(aide|listes|rgpd)(\/|$)/.test(pathname ?? '') ? 'span' : 'h1';
  // La page des listes a sa propre recherche (« Rechercher une liste ») : une seule à l'écran.
  const globalSearch = pathname !== '/listes';
  const scope = useSessionStore(sessionQueryScopeKey);
  const setMobileNavOpen = useUiStore((state) => state.setMobileNavOpen);
  const showLivePresence = useSessionStore((state) => state.demoMode || realtimeScopeKey(state) !== null);

  return (
    <header className="relative z-40 flex min-h-14 flex-none flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-[10px] py-[8px] md:gap-4 md:px-5">
      <div className="flex min-w-0 items-center gap-1 font-display text-sm font-bold tracking-tight max-[360px]:basis-[min-content] sm:gap-2.5 sm:text-[15px]">
        {/* D12 : ouvre le tiroir de navigation mobile (le rail est masqué < 768px). */}
        <button
          type="button"
          className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-surface2 hover:text-ink md:hidden"
          aria-label="Ouvrir la navigation"
          onClick={() => setMobileNavOpen(true)}
        >
          <Menu className="h-4 w-4" />
        </button>
        <PageTitle className="min-w-0 break-words text-ink">{pageLabel}</PageTitle>
      </div>

      {globalSearch && <GlobalObjectSearch key={JSON.stringify([pathname, scope])} pathname={pathname} />}

      <div className="flex max-w-full flex-wrap items-center gap-[6px]">
        <CreateObjectButton />
        {showLivePresence && <LivePresenceIndicator />}
      </div>
    </header>
  );
}
