// Contenu de l'e-mail de liste, partagé par l'envoi (/api/lists/send) et l'aperçu du composeur.
import { ACCENT_INK, typeLabel } from '@/features/lists/type-meta';
import type { ListEmailData, ListEmailItem } from './ListEmail';

/** Nombre de lieux repris dans l'e-mail ; le bouton ouvre la sélection complète. */
export const LIST_EMAIL_MAX_PLACES = 4;

export interface ListEmailPlace {
  objectId: string;
  name: string;
  type: string;
  city: string | null;
  image: string | null;
  note: string | null;
  phone: string | null;
  web: string | null;
}

export function buildListEmailData({ places, accent, coverUrl, ...data }:
  Omit<ListEmailData, 'items' | 'totalCount' | 'accentInk' | 'coverUrl'>
  & { accent: string; coverUrl: string | null; places: ListEmailPlace[] }): ListEmailData {
  const items: ListEmailItem[] = places.slice(0, LIST_EMAIL_MAX_PLACES).map((place) => ({
    name: place.name || place.objectId,
    typeLabel: typeLabel(place.type, data.lang),
    city: place.city,
    image: place.image,
    note: place.note,
    phone: place.phone,
    web: place.web,
  }));
  return {
    ...data,
    accentInk: ACCENT_INK[accent] ?? ACCENT_INK.teal,
    // Même repli que la page publique : sans couverture choisie, la photo d'un des lieux repris.
    coverUrl: coverUrl ?? items.find((item) => item.image)?.image ?? null,
    items,
    totalCount: places.length,
  };
}
