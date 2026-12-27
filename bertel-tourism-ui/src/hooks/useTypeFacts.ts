import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { sessionQueryScopeKey } from '../app/session-query-cache';
import { fetchTypeFactRows, typeFacts } from '../services/explorer-type-facts';
import { useSessionStore } from '../store/session-store';
import type { ObjectCard } from '../types/domain';

/** Dates des événements et parcours des itinéraires visibles, en une lecture par table. */
export function useTypeFacts(cards: ObjectCard[]): Record<string, string> {
  const scope = useSessionStore(sessionQueryScopeKey);
  const fmaIds = useMemo(() => cards.filter((card) => card.type === 'FMA').map((card) => card.id).sort(), [cards]);
  const itiIds = useMemo(() => cards.filter((card) => card.type === 'ITI').map((card) => card.id).sort(), [cards]);
  const { data } = useQuery({
    queryKey: ['explorer-type-facts', scope, fmaIds, itiIds],
    queryFn: ({ signal }) => fetchTypeFactRows(fmaIds, itiIds, signal),
    enabled: fmaIds.length + itiIds.length > 0,
    // Garde les faits pendant qu'une page se charge, jamais ceux d'une autre session ou organisation.
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === scope ? previous : undefined),
    staleTime: 5 * 60_000,
  });
  return useMemo(() => (data ? typeFacts(data) : {}), [data]);
}
