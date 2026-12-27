import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { readPublicListPreview } from '@/lib/public-list-preview.server';

/**
 * Onglet et aperçu d'un lien partagé : la liste et son organisme, pas l'outil interne (audit 3.11).
 * Organisme inconnu (la lecture publique actuelle ne le donne pas) : aucun nom n'est écrit.
 */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const list = await readPublicListPreview(token);
  const organisation = list?.publisher?.name ?? null;
  const name = list?.name ?? 'Sélection de lieux';
  const title = organisation ? `${name} · ${organisation}` : name;
  const description = organisation ? `Une sélection de lieux proposée par ${organisation}.` : 'Une sélection de lieux à découvrir.';
  return {
    title: { absolute: title },
    description,
    openGraph: {
      title,
      description,
      ...(organisation ? { siteName: organisation } : {}),
      type: 'website',
      ...(list?.coverUrl ? { images: [{ url: list.coverUrl }] } : {}),
    },
  };
}

export default function PublicListLayout({ children }: { children: ReactNode }) {
  return children;
}
