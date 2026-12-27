'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Ellipsis } from 'lucide-react';

interface ActionsMenuProps {
  label: string;
  triggerClassName: string;
  panelClassName: string;
  children: ReactNode;
}

/**
 * Actions secondaires derrière un bouton « … ». Simple bascule (aria-expanded) :
 * Échap et le clic extérieur ferment, le focus revient sur le bouton.
 */
export function ActionsMenu({ label, triggerClassName, panelClassName, children }: ActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    // Un tiroir Radix se ferme sur un Échap capté au niveau du document : le menu le consomme avant.
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape, true);
    document.addEventListener('pointerdown', closeOutside);
    return () => {
      window.removeEventListener('keydown', closeOnEscape, true);
      document.removeEventListener('pointerdown', closeOutside);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Ellipsis className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          className={panelClassName}
          onClick={() => {
            // Le bouton choisi disparaît avec le menu : le clavier repart du bouton « … ».
            setOpen(false);
            triggerRef.current?.focus();
          }}
        >
          {children}
        </div>
      ) : null}
    </>
  );
}
