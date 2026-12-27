import { useQuery } from '@tanstack/react-query';
import { getApiClient } from '../lib/supabase';
import { useSessionStore } from '../store/session-store';

const LEGACY_MODEL = 'visitor-completion-v3';
const ESSENTIAL_MODEL = 'visitor-completion-v4';

interface VisitorCompletionModel {
  model_version: typeof LEGACY_MODEL | typeof ESSENTIAL_MODEL;
  as_of: string;
}

async function fetchVisitorCompletionModel(signal: AbortSignal): Promise<VisitorCompletionModel | null> {
  const client = getApiClient();
  if (!client) return null;

  const { data, error } = await client.schema('api').rpc('get_visitor_completion_model').abortSignal(signal);
  if (error) {
    // The prior production schema does not expose this capability.
    if (error.code === 'PGRST202' || error.code === '42883') return null;
    throw error;
  }
  if (!data || (data.model_version !== LEGACY_MODEL && data.model_version !== ESSENTIAL_MODEL)
    || typeof data.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.as_of)) {
    throw new Error('Contrat de remplissage invalide.');
  }
  return { model_version: data.model_version, as_of: data.as_of };
}

export function useVisitorCompletionModel(): { isV4: boolean; asOf: string | undefined; isPending?: boolean } {
  const demoMode = useSessionStore((state) => state.demoMode);
  const userId = useSessionStore((state) => state.userId);
  const query = useQuery({
    queryKey: ['visitor-completion-model', userId],
    queryFn: ({ signal }) => fetchVisitorCompletionModel(signal),
    enabled: Boolean(userId) && !demoMode,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
    meta: { persist: false },
  });
  const isV4 = !demoMode && Boolean(userId) && query.data?.model_version === ESSENTIAL_MODEL;
  // Pending only while a model is actually being fetched: a disabled query never settles.
  const isPending = query.isLoading;
  return { isV4, asOf: isV4 ? query.data?.as_of : undefined, isPending };
}
