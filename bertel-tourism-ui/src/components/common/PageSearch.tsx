'use client';

import { useState, type KeyboardEvent } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useNameMatchQuery } from '../../hooks/useNameMatchQuery';
import type { NameMatch } from '../../services/name-search';
import { useCrmSearchStore } from '../../store/crm-search-store';
import { useExplorerStore } from '../../store/explorer-store';
import { useUiStore } from '../../store/ui-store';
import { ExplorerSearchSuggestions, shouldShowSuggestions } from '../layout/ExplorerSearchSuggestions';

const SUGGESTIONS_LISTBOX_ID = 'explorer-search-suggestions';
const CRM_SEARCH_PLACEHOLDER = 'Rechercher un acteur : nom, prénom, établissement, téléphone, e-mail…';
const EXPLORER_SEARCH_PLACEHOLDER = 'Filtrer : nom, ville, équipement, plat, label…';

// Le filtre d'Explorer et de l'annuaire CRM, posé DANS la page (3.1-b) : la barre du haut
// garde la seule recherche générale.
export function PageSearch({ isCrm }: { isCrm: boolean }) {
  const explorerSearch = useExplorerStore((state) => state.common.search);
  const setExplorerSearch = useExplorerStore((state) => state.setSearch);
  const crmSearch = useCrmSearchStore((state) => state.search);
  const setCrmSearch = useCrmSearchStore((state) => state.setSearch);
  const search = isCrm ? crmSearch : explorerSearch;
  const setSearch = isCrm ? setCrmSearch : setExplorerSearch;
  const openDrawer = useUiStore((state) => state.openDrawer);
  // ---------------------------------------------------------------------------
  // Concordances directes (spec 2026-08-26) — EXPLOREUR SEULEMENT. Le CRM garde sa
  // recherche serveur d'acteurs (§195) : `isCrm` coupe tout ce bloc.
  //
  // La liste vit dans ExplorerSearchSuggestions, mais le CLAVIER vit ici : c'est
  // l'`<Input>` qui porte le focus, et un menu ne doit jamais le lui voler.
  // ---------------------------------------------------------------------------
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [suggestionIndex, setSuggestionIndex] = useState(-1);
  const suggestionTerm = isCrm ? '' : search;
  // Même hook, même clé de requête que le composant : TanStack sert les deux depuis
  // le cache, il n'y a donc pas de second aller-retour.
  const { data: suggestions } = useNameMatchQuery(suggestionsOpen ? suggestionTerm : '');
  const suggestionsVisible = !isCrm && shouldShowSuggestions(suggestionsOpen, suggestionTerm, suggestions.length);
  const activeIndex = suggestionIndex < suggestions.length ? suggestionIndex : -1;

  // Remise à zéro de l'index QUAND LE TERME CHANGE, faite PENDANT LE RENDU et non
  // dans un `useEffect` (doctrine §213) : deux effets du même commit liraient tous
  // deux l'état d'AVANT, et une flèche pressée juste après une frappe viserait la
  // ligne de la saisie précédente. L'ajustement d'état re-rend immédiatement.
  const [prevSuggestionTerm, setPrevSuggestionTerm] = useState(suggestionTerm);
  if (prevSuggestionTerm !== suggestionTerm) {
    setPrevSuggestionTerm(suggestionTerm);
    setSuggestionIndex(-1);
  }

  const closeSuggestions = () => {
    setSuggestionsOpen(false);
    setSuggestionIndex(-1);
  };

  const pickSuggestion = (match: NameMatch) => {
    // Ouvre la fiche SANS toucher aux filtres : c'est de la navigation. L'URL
    // `?fiche=` suit toute seule (mécanique D25) — rien à écrire ici.
    openDrawer(match.id);
    closeSuggestions();
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!suggestionsVisible) {
      // Échap ferme le menu même quand il vient de disparaître ; les autres touches
      // suivent leur cours normal (la recherche complète reste pilotée par le store).
      if (event.key === 'Escape') {
        closeSuggestions();
      }
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setSuggestionIndex((prev) => {
        if (prev < 0 || prev >= suggestions.length) return delta === 1 ? 0 : suggestions.length - 1;
        return (prev + delta + suggestions.length) % suggestions.length;
      });
      return;
    }
    if (event.key === 'Enter') {
      const picked = suggestions[activeIndex];
      if (picked) {
        // Une ligne est sélectionnée : Entrée y va. Sinon on ne fait RIEN de
        // spécial — la recherche complète continue, le store porte déjà le terme.
        event.preventDefault();
        pickSuggestion(picked);
      } else {
        closeSuggestions();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSuggestions();
    }
  };

  return (
    <div className="relative flex min-h-[44px] w-full min-w-0 max-w-[860px] flex-none items-center gap-2 rounded-shellMd border border-[var(--field-border)] bg-bgTint px-3.5 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
      <label className="flex min-w-0 flex-1 items-center gap-2 [@media(pointer:coarse)]:min-h-11">
        <Search className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden="true" />
        <Input
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            if (!isCrm) setSuggestionsOpen(true);
          }}
          onFocus={() => setSuggestionsOpen(true)}
          onBlur={closeSuggestions}
          onKeyDown={handleSearchKeyDown}
          placeholder={isCrm ? CRM_SEARCH_PLACEHOLDER : EXPLORER_SEARCH_PLACEHOLDER}
          aria-label={isCrm ? 'Rechercher un acteur' : 'Filtrer les résultats'}
          role={isCrm ? undefined : 'combobox'}
          aria-expanded={isCrm ? undefined : suggestionsVisible}
          aria-controls={suggestionsVisible ? SUGGESTIONS_LISTBOX_ID : undefined}
          aria-activedescendant={
            suggestionsVisible && activeIndex >= 0
              ? `${SUGGESTIONS_LISTBOX_ID}-${activeIndex}`
              : undefined
          }
          className="h-auto min-w-0 text-ellipsis border-0 bg-transparent p-0 text-[1rem] text-ink shadow-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
        />
      </label>
      {isCrm ? null : (
        <ExplorerSearchSuggestions
          query={suggestionTerm}
          open={suggestionsOpen}
          activeIndex={activeIndex}
          onPick={pickSuggestion}
          listboxId={SUGGESTIONS_LISTBOX_ID}
        />
      )}
    </div>
  );
}
