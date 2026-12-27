'use client';

// Carte récap RÉELLE du template OTI — même socle MapLibre que l'Explorer / l'éditeur
// (react-map-gl/maplibre + DEFAULT_APP_MAP_STYLE), pins numérotés alignés sur la
// numérotation des cartes. Remplace le décor du mockup (dégradé + positions factices).
//
// Impression : un canvas WebGL ne se rend ni dans le portail print (display:none) ni au
// Ctrl+P — à chaque idle on fige un cliché JPEG du canvas + les pins re-projetés en % du
// conteneur (les markers DOM ne font pas partie du canvas), dans le même cadrage sur papier. Le bloc .oti-map__printshot
// est révélé par le @media print d'oti-template.css ; onSnapshot remonte le même cliché
// vers le portail d'impression de la compose.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Map, Marker, NavigationControl } from 'react-map-gl/maplibre';
import type { Map as MapLibreMap, MapLibreEvent } from 'maplibre-gl';
import { DEFAULT_APP_MAP_STYLE } from '../../lib/map-style';
import { bboxOf, locatedPois, numberPins, projectPins, type OtiMapSnapshot } from './oti-map-utils';
import type { OtiPoi } from './OtiTemplate';

export interface OtiMapRecapProps {
  pois: OtiPoi[];
  lang: 'fr' | 'en';
  /** Région de l'organisme qui signe la liste, si elle est connue. */
  region?: string | null;
  onSnapshot?: (shot: OtiMapSnapshot) => void;
}

export default function OtiMapRecap({ pois, lang, region = null, onSnapshot }: OtiMapRecapProps) {
  const located = locatedPois(pois);
  const [shot, setShot] = useState<OtiMapSnapshot | null>(null);
  const lastShotRef = useRef('');
  const mapRef = useRef<MapLibreMap | null>(null);

  function capture(map: MapLibreMap) {
    const rect = map.getContainer().getBoundingClientRect();
    // Sans dimensions (impression, aperçu masqué), la carte se redimensionne à vide : garder le dernier cliché.
    if (rect.width <= 0 || rect.height <= 0) return;
    try {
      const url = map.getCanvas().toDataURL('image/jpeg', 0.82);
      const pins = projectPins(located, (lngLat) => map.project(lngLat), rect.width, rect.height);
      const key = `${url}|${JSON.stringify(pins)}`;
      if (key === lastShotRef.current) return;
      lastShotRef.current = key;
      const next: OtiMapSnapshot = { url, ratio: rect.width / rect.height, pins };
      setShot(next);
      onSnapshot?.(next);
    } catch {
      // Canvas illisible (perte de contexte WebGL…) : pas de cliché print, la carte live reste.
    }
  }

  // Les repères sont du DOM : ajouter un lieu ne redessine pas la carte, donc ne relance pas onIdle.
  // Un réordonnancement n'en a pas besoin : les numéros se relisent au rendu.
  const placesKey = located.map(({ poi, lat, lon }) => `${poi.id}:${lat}:${lon}`).sort().join('|');
  useEffect(() => {
    if (mapRef.current) capture(mapRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seul un changement de lieux reprend le cliché
  }, [placesKey]);

  const bb = bboxOf(located);
  if (located.length === 0 || !bb) {
    return null; // le parent (MapRecap) garde le bloc décoratif de repli
  }

  function handleLoad(e: MapLibreEvent) {
    mapRef.current = e.target;
    if (!bb) return;
    e.target.fitBounds(
      [
        [bb[0], bb[1]],
        [bb[2], bb[3]],
      ],
      { padding: 42, maxZoom: 13, duration: 0 },
    );
  }

  return (
    <div
      className={shot ? 'oti-map oti-map--live oti-map--shot' : 'oti-map oti-map--live'}
      style={shot ? ({ '--oti-shot-ratio': shot.ratio } as CSSProperties) : undefined}
    >
      <div className="oti-map__canvas">
        <Map
          mapStyle={DEFAULT_APP_MAP_STYLE}
          initialViewState={{
            longitude: (bb[0] + bb[2]) / 2,
            latitude: (bb[1] + bb[3]) / 2,
            zoom: 9,
          }}
          attributionControl={false}
          dragRotate={false}
          scrollZoom={false}
          canvasContextAttributes={{ preserveDrawingBuffer: true }}
          style={{ width: '100%', height: '100%' }}
          onLoad={handleLoad}
          onIdle={(e) => capture(e.target)}
        >
          {located.map(({ poi, n, lat, lon }) => (
            <Marker key={poi.id} longitude={lon} latitude={lat} anchor="center">
              <span className="oti-map__pin oti-map__pin--live" title={poi.name}>
                {n}
              </span>
            </Marker>
          ))}
          <NavigationControl position="top-right" showCompass={false} visualizePitch={false} />
        </Map>
      </div>
      {shot ? (
        <div className="oti-map__printshot" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot.url} alt="" />
          {numberPins(shot.pins, pois).map((p) => (
            <span key={p.id} className="oti-map__pin" style={{ left: `${p.xPct}%`, top: `${p.yPct}%` }}>
              {p.n}
            </span>
          ))}
        </div>
      ) : null}
      {/* Légende dupliquée du repli de MapRecap (pas d'import runtime depuis OtiTemplate : code-split). */}
      <div className="oti-map__cap">
        <div className="s oti-script">{lang === 'en' ? 'Your route' : 'Votre parcours'}</div>
        <div className="t">{region ?? (lang === 'en' ? 'on the map' : 'sur la carte')}</div>
      </div>
      <span className="oti-map__attrib">© OpenStreetMap</span>
    </div>
  );
}
