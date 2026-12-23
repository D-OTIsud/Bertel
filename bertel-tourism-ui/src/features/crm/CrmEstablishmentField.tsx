'use client';

import { useId, useMemo, useRef } from 'react';
import { useObjectSearch } from '../object-editor/useObjectSearch';

export interface EstablishmentOption {
  objectId: string;
  objectName: string;
  city?: string;
}

export interface EstablishmentValue {
  text: string;
  selected: EstablishmentOption | null;
}

/** Un libellé, même exact, n'identifie pas une fiche. Seul un choix explicite fournit l'id. */
export function CrmEstablishmentField({ value, options, onChange }: {
  value: EstablishmentValue;
  options: EstablishmentOption[];
  onChange: (value: EstablishmentValue) => void;
}) {
  const { text, selected } = value;
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const query = text.trim().toLocaleLowerCase('fr');
  const search = useObjectSearch(text, { limit: 20, enabled: !selected });
  const matches = useMemo(() => {
    if (selected || query.length < 2 || search.loading || search.error) return [];
    const byId = new Map<string, EstablishmentOption>();
    for (const result of search.results) {
      byId.set(result.id, { objectId: result.id, objectName: result.name, city: result.city });
    }
    // Compléter les résultats du moteur par les rattachements connus de l'annuaire.
    for (const option of options) {
      if (!byId.has(option.objectId) && option.objectName.toLocaleLowerCase('fr').includes(query)) {
        byId.set(option.objectId, option);
      }
    }
    return [...byId.values()].sort((a, b) => {
      const exact = (name: string) => Number(name.trim().toLocaleLowerCase('fr') === query);
      return exact(b.objectName) - exact(a.objectName);
    }).slice(0, 20);
  }, [options, query, search.error, search.loading, search.results, selected]);

  function choose(option: EstablishmentOption | null) {
    onChange({ text: option?.objectName ?? '', selected: option });
    inputRef.current?.focus();
  }
  const describe = ({ city, objectId }: EstablishmentOption) => [city, objectId].filter(Boolean).join(' · ');
  let hint = 'Vous pourrez aussi le rattacher plus tard.';
  if (selected) hint = `Établissement choisi · ${describe(selected)}`;
  else if (query.length === 1) hint = 'Saisissez au moins deux caractères ou videz le champ.';
  else if (query) {
    if (search.loading) hint = 'Recherche des établissements…';
    else if (search.error) hint = 'Recherche indisponible. Réessayez ou videz le champ.';
    else if (!matches.length) hint = 'Établissement introuvable. Modifiez la recherche ou videz le champ.';
    else hint = 'Choisissez un établissement en vérifiant la commune et la référence.';
  }
  return (
    <div className="crm-field crm-establishment">
      <label htmlFor={hintId + '-input'}>Établissement de rattachement (facultatif)</label>
      <input id={hintId + '-input'} ref={inputRef} aria-label="Établissement de rattachement"
        aria-describedby={hintId} autoComplete="off" placeholder="Rechercher un établissement"
        value={text} onChange={(event) => onChange({ text: event.target.value, selected: null })} />
      <p className="crm-field__note" role="status" id={hintId}>{hint}</p>
      {matches.length > 0 && (
        <ul className="crm-establishment__matches" aria-label="Résultats de la recherche">
          {matches.map((option) => (
            <li key={option.objectId}>
              <button type="button" className="crm-btn" onClick={() => choose(option)}>
                <strong>{option.objectName}</strong>
                <span>{describe(option)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!selected && query.length >= 2 && search.error && !search.loading && (
        <button type="button" className="crm-btn" onClick={search.retry}>Réessayer la recherche</button>
      )}
      {text && <button type="button" className="crm-btn" onClick={() => choose(null)}>Effacer l’établissement</button>}
    </div>
  );
}
