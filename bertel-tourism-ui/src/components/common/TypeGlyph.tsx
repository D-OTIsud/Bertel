import { Building2 } from 'lucide-react';
import { defaultMarkerStyles, markerIconCatalog } from '../../config/map-markers';
import { normalizeExplorerObjectType } from '../../utils/facets';

/** Pictogramme du type d'une fiche, mêmes glyphe et teinte que la légende de la carte. */
export function TypeGlyph({ type, size, className }: { type: string; size?: number; className?: string }) {
  // Une organisation n'est pas un type de la carte : elle garde le bâtiment.
  if (type.toUpperCase() === 'ORG') return <Building2 size={size} className={className} aria-hidden />;
  const style = defaultMarkerStyles[normalizeExplorerObjectType(type)];
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      fill="none"
      stroke={style.color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      // Glyphe : constante interne de confiance (markerIconCatalog), jamais une saisie.
      dangerouslySetInnerHTML={{ __html: markerIconCatalog[style.icon].glyph }}
    />
  );
}
