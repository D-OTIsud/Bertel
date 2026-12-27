'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';

/**
 * Sur petit écran, le sommaire des réglages est une page à part, puis la rubrique s'ouvre avec un
 * retour « Paramètres ». Sur bureau tout est inerte : le rail reste à côté du panneau
 * (enveloppes en `display: contents`, retour masqué).
 */
export function SettingsMobileNav({ activeSection, children }: { activeSection: string; children: ReactNode }) {
  const [onMenu, setOnMenu] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const previousSectionRef = useRef(activeSection);
  const focusNextRef = useRef<'back' | 'item' | null>(null);

  // Une adresse sans rubrique demandée ouvre le sommaire. Lu après le montage : même rendu côté serveur.
  useLayoutEffect(() => {
    if (!new URLSearchParams(window.location.search).has('section')) setOnMenu(true);
  }, []);

  function openSection() {
    focusNextRef.current = 'back';
    setOnMenu(false);
  }

  // Ouvrir seulement quand la rubrique change réellement : une confirmation « Quitter sans
  // enregistrer » annulée laisse le sommaire en place.
  useEffect(() => {
    if (previousSectionRef.current === activeSection) return;
    previousSectionRef.current = activeSection;
    if (onMenu) openSection();
  }, [activeSection, onMenu]);

  // Le focus suit la vue ; sur bureau le retour est masqué, donc rien ne bouge.
  useEffect(() => {
    const target = focusNextRef.current;
    if (!target) return;
    focusNextRef.current = null;
    if (target === 'back') {
      if (backRef.current && getComputedStyle(backRef.current).display !== 'none') backRef.current.focus();
      return;
    }
    panelRef.current?.closest('main')?.scrollTo?.({ top: 0 });
    panelRef.current?.querySelector<HTMLElement>('.settings-rail__item.is-active')?.focus();
  }, [onMenu]);

  return (
    <div className={`settings-mobile-nav${onMenu ? ' is-menu' : ''}`}>
      {!onMenu && (
        <button
          ref={backRef}
          type="button"
          className="settings-mobile-nav__back"
          onClick={() => {
            focusNextRef.current = 'item';
            setOnMenu(true);
            // Recharger depuis le sommaire doit y revenir.
            const url = new URL(window.location.href);
            url.searchParams.delete('section');
            window.history.replaceState(null, '', url.toString());
          }}
        >
          <ChevronLeft size={18} aria-hidden />
          Paramètres
        </button>
      )}
      <div
        ref={panelRef}
        className="settings-mobile-nav__panel"
        onClick={(event) => {
          // Rechoisir la rubrique courante la rouvre (elle ne « change » pas).
          if (onMenu && (event.target as Element).closest('.settings-rail__item.is-active')) openSection();
        }}
      >
        {children}
      </div>
    </div>
  );
}
