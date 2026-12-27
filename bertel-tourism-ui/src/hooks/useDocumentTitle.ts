import { useEffect } from 'react';

/**
 * Titre d'onglet d'une fiche ouverte (tiroir ou éditeur). Le titre de la page revient à la
 * fermeture, sauf si la navigation l'a déjà remplacé.
 */
export function useDocumentTitle(title: string | null) {
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = title;
    return () => {
      if (document.title === title) document.title = previous;
    };
  }, [title]);
}
