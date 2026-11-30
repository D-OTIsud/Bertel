'use client';

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { List } from 'lucide-react';
import type { ObjectTypeCode } from '../../types/domain';
import { defaultMarkerStyles, markerIconCatalog } from '../../config/map-markers';

/**
 * Légende des marqueurs (impl. 3.3) — décode les 7 familles d'archétype.
 *
 * SOURCE UNIQUE : chaque pastille reprend EXACTEMENT la couleur ET le glyphe du
 * marqueur, lus dans `defaultMarkerStyles` — la même table qui génère les PNG de
 * `public/markers/` (cf. `scripts/generate-marker-pngs.ts`). Le glyphe vient de
 * `markerIconCatalog[icon].glyph`, donc la légende ne peut pas diverger des pins.
 * (Décision §126 : les défauts reprennent les icônes lucide du modal « Créer une
 * fiche » — HEB=lit double, RES=couverts croisés, ACT=montagne, VIS=monument,
 * EVT=cotillons — pour aligner légende, pins et cartes sur le sélecteur de type.)
 * Bouton bas-gauche ; la légende se révèle au survol, au focus ou au toucher.
 */
interface LegendEntry {
  bucket: ObjectTypeCode;
  label: string;
}

const LEGEND: LegendEntry[] = [
  { bucket: 'HOT', label: 'Hébergement' },
  { bucket: 'RES', label: 'Restauration' },
  { bucket: 'ACT', label: 'Activité' },
  { bucket: 'ITI', label: 'Itinéraire' },
  { bucket: 'VIS', label: 'Site & visite' },
  { bucket: 'SRV', label: 'Service' },
  { bucket: 'EVT', label: 'Événement' },
];

export function MapLegend() {
  const panelId = useId();
  const anchorName = `--map-legend-${panelId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    if (!panel || !trigger) return;

    // The top layer is viewport-relative. Keep an equivalent tether for browsers
    // without CSS anchors, including when the map moves after a resize/scroll.
    const place = () => {
      const bounds = trigger.getBoundingClientRect();
      panel.style.setProperty('--map-legend-left', `${Math.max(8, Math.min(bounds.left, window.innerWidth - 190))}px`);
      panel.style.setProperty('--map-legend-bottom', `${window.innerHeight - bounds.top + 8}px`);
      panel.style.setProperty('--map-legend-room', `${Math.max(80, bounds.top - 16)}px`);
    };
    const beforeToggle = (event: Event) => {
      if ((event as ToggleEvent).newState !== 'open') return;
      // Safari treats an unsupported hint as manual, which would lose light
      // dismiss on touch. Change its type BEFORE the browser opens the popover.
      if (panel.popover !== 'hint') panel.setAttribute('popover', 'auto');
      place();
    };
    const syncExpanded = (event: Event) => setOpen((event as ToggleEvent).newState === 'open');
    panel.addEventListener('beforetoggle', beforeToggle);
    panel.addEventListener('toggle', syncExpanded);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place);
    if (trigger.parentElement?.parentElement) resizeObserver?.observe(trigger.parentElement.parentElement);

    // Load only the missing browser capabilities, in dependency order. ARIA is
    // already present in the markup before the interest polyfill initializes.
    const enhance = async () => {
      if (!('popover' in HTMLElement.prototype)) await import('@oddbird/popover-polyfill');
      if (!('interestForElement' in HTMLButtonElement.prototype)) await import('interestfor');
    };
    void enhance();

    return () => {
      panel.removeEventListener('beforetoggle', beforeToggle);
      panel.removeEventListener('toggle', syncExpanded);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      resizeObserver?.disconnect();
    };
  }, []);

  return (
    <div className="map-legend">
      <button
        ref={triggerRef}
        type="button"
        className="map-legend__trigger"
        style={{ anchorName } as CSSProperties}
        {...{ interestfor: panelId }}
        popoverTarget={panelId}
        popoverTargetAction="show"
        aria-expanded={open}
        aria-controls={panelId}
      >
        <List size={16} aria-hidden="true" />
        Légende
      </button>
      <div
        ref={panelRef}
        id={panelId}
        className="map-legend__panel"
        style={{ positionAnchor: anchorName } as CSSProperties}
        {...{ popover: 'hint' as const }}
        role="tooltip"
        aria-label="Légende des types"
      >
        <div className="map-legend__content">
          <div className="map-legend__title">Légende des types</div>
          <ul className="map-legend__list">
            {LEGEND.map(({ bucket, label }) => {
              const style = defaultMarkerStyles[bucket];
              const glyph = markerIconCatalog[style.icon].glyph;
              return (
                <li key={bucket} className="map-legend__row">
                  <span className="map-legend__dot" data-marker-icon={style.icon} style={{ background: style.color }}>
                    {/* Glyphe interne de confiance, identique aux marqueurs PNG. */}
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden
                      dangerouslySetInnerHTML={{ __html: glyph }}
                    />
                  </span>
                  {label}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
