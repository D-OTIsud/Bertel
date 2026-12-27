'use client';

import { useCallback, useState } from 'react';

/**
 * Largeur réelle d'un graphique SVG : le viewBox suit la place disponible, les libellés gardent
 * leur taille CSS sur téléphone (un viewBox fixe de 900 les réduisait à 4 px).
 */
export function useFittedWidth(max: number): [number, (svg: SVGSVGElement | null) => (() => void) | void] {
  const [width, setWidth] = useState(max);
  const observe = useCallback((svg: SVGSVGElement | null) => {
    if (!svg) return;
    // Un graphique masqué ou non mesuré annonce 0 : on garde alors la dernière largeur.
    const measure = () => {
      if (svg.clientWidth > 0) setWidth(Math.min(max, Math.max(220, svg.clientWidth)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [max]);
  return [width, observe];
}
