'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';

/**
 * Actions secondaires d'une carte repliées sous « Plus » (audit 3.7). Le panneau reste dans le
 * flux : un menu absolu serait coupé par l'`overflow: hidden` du panneau CRM. Échap referme et
 * rend le focus au bouton. Choisir une action referme aussi, le focus revenant d'abord sur
 * « Plus » pour qu'une fenêtre ouverte par l'action puisse le lui rendre.
 */
export function TlMoreActions({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  return (
    <div
      className="tl-more"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        toggleRef.current?.focus();
      }}
    >
      <button
        ref={toggleRef}
        type="button"
        className="crm-btn sm"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        <MoreHorizontal size={13} aria-hidden /> Plus
      </button>
      {open ? (
        <div
          id={panelId}
          className="tl-more__panel"
          role="group"
          aria-label={label}
          onClickCapture={(event) => {
            if (!(event.target as HTMLElement).closest('button')) return;
            toggleRef.current?.focus();
            setOpen(false);
          }}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
