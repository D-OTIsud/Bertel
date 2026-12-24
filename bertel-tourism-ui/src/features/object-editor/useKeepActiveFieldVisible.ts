'use client';

import { useEffect, type RefObject } from 'react';

/** Marge conservée entre le champ actif et le bord de la zone utile. */
const EDGE_MARGIN = 16;

const NON_TEXT_INPUTS = new Set([
  'button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit',
]);

/** Champs qui ouvrent le clavier virtuel (les seuls concernés par un rétrécissement de la zone utile). */
function isTextEntry(el: Element): el is HTMLElement {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

function availableHeight(): number {
  return window.visualViewport?.height ?? window.innerHeight;
}

/**
 * Garde le champ en cours de saisie visible dans `.edit-main` quand la zone utile rétrécit
 * (clavier mobile, visualViewport, fenêtre raccourcie). Sur téléphone, la barre de validation
 * basse est dans le flux : sans correction, le champ actif peut se retrouver sous elle.
 *
 * Volontairement minimal :
 * - n'agit qu'au rétrécissement de la hauteur disponible, jamais au focus ni à chaque frappe ;
 * - ne défile que `.edit-main`, du strict écart nécessaire (pas de scrollIntoView, qui
 *   déplacerait aussi le body et les conteneurs en overflow: hidden) ;
 * - ne touche jamais au focus ; ignore les champs hors de `.edit-main` et ceux des dialogues.
 */
export function useKeepActiveFieldVisible(mainRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const viewport = window.visualViewport ?? null;
    let lastHeight = availableHeight();
    let frame = 0;

    const reveal = () => {
      frame = 0;
      const main = mainRef.current;
      const active = document.activeElement;
      if (!main || !active || !main.contains(active) || !isTextEntry(active)) return;
      if (active.closest('dialog, [role="dialog"]')) return;

      const area = main.getBoundingClientRect();
      const visibleTop = viewport ? viewport.offsetTop : 0;
      const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const top = Math.max(area.top, visibleTop) + EDGE_MARGIN;
      const bottom = Math.min(area.bottom, visibleBottom) - EDGE_MARGIN;
      if (bottom <= top) return;

      const field = active.getBoundingClientRect();
      let delta = 0;
      if (field.height > bottom - top) {
        // Champ plus haut que la zone (long textarea) : seulement s'il est entièrement masqué.
        if (field.top >= bottom) delta = field.top - top;
        else if (field.bottom <= top) delta = field.bottom - bottom;
      } else if (field.bottom > bottom) {
        delta = field.bottom - bottom;
      } else if (field.top < top) {
        delta = field.top - top;
      }
      if (Math.abs(delta) >= 1) main.scrollTop += delta;
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(reveal);
    };
    const onResize = () => {
      const height = availableHeight();
      const shrank = height < lastHeight - 0.5;
      lastHeight = height;
      if (shrank) schedule();
    };

    // La grille de l'éditeur peut finir son redimensionnement après celui du
    // viewport. Recalculer alors avec le bord réel de la barre d'actions.
    const main = mainRef.current;
    let lastMainHeight = main?.clientHeight ?? 0;
    const observer = main && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      const height = main.clientHeight;
      if (height < lastMainHeight) schedule();
      lastMainHeight = height;
    }) : null;
    if (main) observer?.observe(main);
    window.addEventListener('resize', onResize);
    viewport?.addEventListener('resize', onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
      viewport?.removeEventListener('resize', onResize);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [mainRef]);
}
