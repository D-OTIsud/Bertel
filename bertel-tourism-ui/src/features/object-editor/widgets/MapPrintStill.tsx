'use client';

// A WebGL canvas does not print reliably: the sheet keeps the HTML points and loses the map
// under them. At every idle the map leaves a still of itself with the places of its points;
// paper shows that still instead of the live map (editor-print.css). The points are placed in
// percent, so they follow the image whatever the width of the sheet. The map has to be built
// with `preserveDrawingBuffer`, and without `reuseMaps`: a recycled map keeps the options of
// whoever built it.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

export type LngLat = [number, number];

export interface MapStill {
  url: string;
  ratio: number;
  points: Array<{ x: number; y: number }>;
}

export function useMapPrintStill(points: LngLat[]) {
  const mapRef = useRef<MapLibreMap | null>(null);
  const [still, setStill] = useState<MapStill | null>(null);

  function capture(map: MapLibreMap) {
    mapRef.current = map;
    const { width, height } = map.getContainer().getBoundingClientRect();
    // Hidden or laid out for paper: keep the last still.
    if (width <= 0 || height <= 0) return;
    try {
      const url = map.getCanvas().toDataURL('image/jpeg', 0.85);
      const next: MapStill = {
        url,
        ratio: width / height,
        points: points.map((point) => {
          const { x, y } = map.project(point);
          return { x: (x / width) * 100, y: (y / height) * 100 };
        }),
      };
      setStill((previous) => (previous && previous.url === url && String(previous.points.map((p) => [p.x, p.y]))
        === String(next.points.map((p) => [p.x, p.y])) ? previous : next));
    } catch {
      // Unreadable canvas (lost WebGL context): the live map stays.
    }
  }

  // Points are HTML: moving or renumbering them redraws nothing, so no idle follows.
  const key = points.join('|');
  useEffect(() => {
    if (mapRef.current) capture(mapRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of places retakes the still
  }, [key]);

  return { still, capture };
}

export function MapPrintStill({ still, renderPoint }: { still: MapStill | null; renderPoint: (index: number) => ReactNode }) {
  if (!still) return null;
  return (
    <figure className="map-still" aria-hidden="true" style={{ '--map-still-ratio': still.ratio } as CSSProperties}>
      <div className="map-still__sheet">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="map-still__image" src={still.url} alt="" />
        {still.points.map((point, index) => (
          <span key={index} className="map-still__point" style={{ left: `${point.x}%`, top: `${point.y}%` }}>
            {renderPoint(index)}
          </span>
        ))}
      </div>
      <figcaption>OpenFreeMap © OpenMapTiles · Data from OpenStreetMap</figcaption>
    </figure>
  );
}
