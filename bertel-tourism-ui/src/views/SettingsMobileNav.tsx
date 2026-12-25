'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * Sommaire repliable des réglages sur mobile. Sur bureau, le bouton est masqué et les
 * enveloppes sont en `display: contents` : le rail reste l'enfant direct de la grille.
 * La section et son périmètre sont lus sur l'entrée active du rail, seule source des libellés.
 */
export function SettingsMobileNav({ activeSection, children }: { activeSection: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState({ scope: '', section: '' });
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const previousSectionRef = useRef(activeSection);

  // Sans dépendances : les libellés du rail peuvent changer avec le rôle ou les droits.
  useLayoutEffect(() => {
    const item = panelRef.current?.querySelector('.settings-rail__item.is-active');
    const group = item?.closest('.settings-rail__group')?.querySelector('.settings-rail__group-label');
    const scope = Array.from(group?.childNodes ?? [], (node) => node.textContent?.trim()).filter(Boolean).join(' · ');
    const section = (item?.querySelector('.settings-rail__item-label') ?? item)?.textContent?.trim() ?? '';
    setCurrent((previous) => (previous.scope === scope && previous.section === section ? previous : { scope, section }));
  });

  function close() {
    setOpen(false);
    toggleRef.current?.focus();
  }

  // Fermer seulement quand la section change réellement : une confirmation
  // « Quitter sans enregistrer » annulée laisse le sommaire et son déclencheur en place.
  useEffect(() => {
    if (previousSectionRef.current === activeSection) return;
    previousSectionRef.current = activeSection;
    if (open) close();
  }, [activeSection, open]);

  return (
    <div
      className={`settings-mobile-nav${open ? ' is-open' : ''}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) close();
      }}
    >
      <button
        ref={toggleRef}
        type="button"
        className="settings-mobile-nav__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="settings-mobile-nav__current">
          <span className="settings-mobile-nav__scope">{current.scope || 'Réglages'}</span>
          <strong>{current.section || 'Sommaire'}</strong>
        </span>
        <ChevronDown size={18} aria-hidden />
      </button>
      <div
        id={panelId}
        ref={panelRef}
        className="settings-mobile-nav__panel"
        onClick={(event) => {
          // Rechoisir la section courante ne change rien : on replie simplement.
          if (open && (event.target as Element).closest('.settings-rail__item.is-active')) close();
        }}
      >
        {children}
      </div>
    </div>
  );
}
