import { getApiClient } from '../lib/supabase';
import { useSessionStore } from '../store/session-store';
import type { DashboardStatsParams } from '../lib/dashboard-stats-params';
import { DASHBOARD_CRM_AGE_BUCKETS } from '../types/dashboard';
import { VISITOR_COMPLETION_MODEL_V4 } from '../types/metric-snapshot';
import type {
  DashboardActualisation,
  DashboardCityDistribution,
  DashboardCompleteness,
  DashboardCrmActivity,
  DashboardCrmOpen,
  DashboardDistinctionOverview,
  DashboardScorecards,
  DashboardTeamActivity,
  DashboardTypeBreakdown,
} from '../types/dashboard';

// ─── RPC client helper (mirrors requireRpcClient in rpc.ts) ──────────────────

function requireDashboardRpcClient() {
  const client = getApiClient();
  if (!client) {
    throw new Error('Supabase non configuré. Activez le mode demo pour utiliser les données mock.');
  }
  return client;
}

// ─── Phase 2A — Live RPC functions ───────────────────────────────────────────
// params est déjà la charge utile aplatie attendue par les fonctions SQL
// (voir dashboardStatsParams dans lib/dashboard-stats-params.ts) — les getters
// ne font que la transmettre au RPC, sans transformation supplémentaire.

// Les widgets filtrés existent en deux versions : la RPC « _v4 » applique la facette
// de remplissage v4 au même périmètre que le bandeau et la complétude v4. Même
// signature, même forme, même mode démo : seul le nom de la RPC change.
type FilteredDashboardMocks = {
  scorecards: DashboardScorecards;
  typeBreakdown: DashboardTypeBreakdown;
  cityDistribution: DashboardCityDistribution;
  actualisation: DashboardActualisation;
  distinctionOverview: DashboardDistinctionOverview;
};

async function callFilteredDashboardRpc<K extends keyof FilteredDashboardMocks>(
  rpcName: string,
  payload: DashboardStatsParams & { p_limit?: number; p_threshold_days?: number },
  mockKey: K,
): Promise<FilteredDashboardMocks[K]> {
  const { demoMode } = useSessionStore.getState();
  if (demoMode) {
    const { mockDashboardData } = await import('../data/mock-dashboard');
    return mockDashboardData[mockKey] as FilteredDashboardMocks[K];
  }

  const client = requireDashboardRpcClient();
  const { data, error } = await client
    .schema('api')
    .rpc(rpcName, payload);

  if (error) throw error;
  return data as FilteredDashboardMocks[K];
}

export function getDashboardScorecards(params: DashboardStatsParams): Promise<DashboardScorecards> {
  return callFilteredDashboardRpc('get_dashboard_scorecards', params, 'scorecards');
}

/**
 * Bandeau calculé avec la v4 (seul `avg_completeness` change de formule).
 * Même forme que la v3 : la réponse ne porte pas de model_version à vérifier,
 * c'est le nom de la RPC qui fixe la version.
 */
export function getDashboardScorecardsV4(params: DashboardStatsParams): Promise<DashboardScorecards> {
  return callFilteredDashboardRpc('get_dashboard_scorecards_v4', params, 'scorecards');
}

export function getDashboardTypeBreakdown(params: DashboardStatsParams): Promise<DashboardTypeBreakdown> {
  return callFilteredDashboardRpc('get_dashboard_type_breakdown', params, 'typeBreakdown');
}

export function getDashboardTypeBreakdownV4(params: DashboardStatsParams): Promise<DashboardTypeBreakdown> {
  return callFilteredDashboardRpc('get_dashboard_type_breakdown_v4', params, 'typeBreakdown');
}

export function getDashboardCityDistribution(
  params: DashboardStatsParams,
  limit = 20,
): Promise<DashboardCityDistribution> {
  return callFilteredDashboardRpc('get_dashboard_city_distribution', { ...params, p_limit: limit }, 'cityDistribution');
}

export function getDashboardCityDistributionV4(
  params: DashboardStatsParams,
  limit = 20,
): Promise<DashboardCityDistribution> {
  return callFilteredDashboardRpc('get_dashboard_city_distribution_v4', { ...params, p_limit: limit }, 'cityDistribution');
}

export function getDashboardActualisation(
  params: DashboardStatsParams,
  thresholdDays = 90,
): Promise<DashboardActualisation> {
  return callFilteredDashboardRpc(
    'get_dashboard_actualisation', { ...params, p_threshold_days: thresholdDays }, 'actualisation',
  );
}

export function getDashboardActualisationV4(
  params: DashboardStatsParams,
  thresholdDays = 90,
): Promise<DashboardActualisation> {
  return callFilteredDashboardRpc(
    'get_dashboard_actualisation_v4', { ...params, p_threshold_days: thresholdDays }, 'actualisation',
  );
}

export function getDashboardDistinctionOverview(
  params: DashboardStatsParams,
): Promise<DashboardDistinctionOverview> {
  return callFilteredDashboardRpc('get_dashboard_distinction_overview', params, 'distinctionOverview');
}

export function getDashboardDistinctionOverviewV4(
  params: DashboardStatsParams,
): Promise<DashboardDistinctionOverview> {
  return callFilteredDashboardRpc('get_dashboard_distinction_overview_v4', params, 'distinctionOverview');
}

/**
 * Compteur des éléments CRM ouverts dans le périmètre réel/test de l'utilisateur.
 * Le périmètre prestataires est optionnel ; les autres facettes ne filtrent pas l'activité.
 */
export async function getDashboardCrmOpen(providerOnly = false): Promise<DashboardCrmOpen> {
  const { demoMode } = useSessionStore.getState();
  if (demoMode) {
    return {
      open_interactions: 0, open_tasks: 0, total: 0,
      recent_interactions: 0, backlog_interactions: 0,
    };
  }

  const client = requireDashboardRpcClient();
  const { data, error } = await client
    .schema('api')
    .rpc(providerOnly ? 'get_dashboard_provider_crm_open' : 'get_dashboard_crm_open');

  if (error) throw error;
  return data as DashboardCrmOpen;
}

/**
 * Rythme de saisie de l'équipe sur 12 semaines + table des contributeurs.
 * Série du périmètre réel/test, ou limitée aux objets avec prestataire. Les autres
 * facettes ne filtrent pas l'activité. La formule jours-éditeur de 17h est conservée.
 */
export async function getDashboardTeamActivity(providerOnly = false): Promise<DashboardTeamActivity> {
  const { demoMode } = useSessionStore.getState();
  // Mode démo : la forme VIDE, jamais des données inventées — un rythme d'équipe fabriqué se
  // lirait comme un vrai et n'a aucune valeur de démonstration.
  if (demoMode) {
    return { weeks: [], contributors: [] };
  }

  const client = requireDashboardRpcClient();
  const { data, error } = await client
    .schema('api')
    .rpc(providerOnly ? 'get_dashboard_provider_team_activity' : 'get_dashboard_team_activity');

  if (error) throw error;
  return data as DashboardTeamActivity;
}

/**
 * Arriéré CRM par âge et par sujet, flux mensuel, temps de traitement net.
 * Même périmètre optionnel que getDashboardTeamActivity. Manifeste 17h.
 */
export async function getDashboardCrmActivity(providerOnly = false): Promise<DashboardCrmActivity> {
  const { demoMode } = useSessionStore.getState();
  if (demoMode) {
    return {
      // Les quatre tranches sont émises À ZÉRO plutôt qu'omises : la FORME du contrat ne
      // change pas selon le mode, sinon le widget se code deux fois.
      open_by_age: DASHBOARD_CRM_AGE_BUCKETS.map((bucket) => ({ bucket, count: 0 })),
      open_by_topic: [],
      monthly_flow: [],
      net: { avg_days: null, count: 0 },
    };
  }

  const client = requireDashboardRpcClient();
  const { data, error } = await client
    .schema('api')
    .rpc(providerOnly ? 'get_dashboard_provider_crm_activity' : 'get_dashboard_crm_activity');

  if (error) throw error;
  return data as DashboardCrmActivity;
}


export async function getDashboardCompleteness(
  params: DashboardStatsParams,
): Promise<DashboardCompleteness> {
  const { demoMode } = useSessionStore.getState();
  if (demoMode) {
    const { mockDashboardData } = await import('../data/mock-dashboard');
    return mockDashboardData.completeness;
  }

  const client = requireDashboardRpcClient();
  const { data, error } = await client
    .schema('api')
    .rpc('get_dashboard_completeness', params);

  if (error) throw error;
  return data as DashboardCompleteness;
}

/**
 * Remplissage par type selon le calcul v4 (RPC distincte, même signature que la v3).
 * La réponse DOIT annoncer `visitor-completion-v4` : un autre modèle (ou aucun) est
 * une erreur remontée au widget, jamais un repli silencieux sur une autre version.
 */
export async function getDashboardCompletenessV4(
  params: DashboardStatsParams,
): Promise<DashboardCompleteness> {
  const { demoMode } = useSessionStore.getState();
  if (demoMode) {
    const { mockDashboardData } = await import('../data/mock-dashboard');
    return { ...mockDashboardData.completeness, model_version: VISITOR_COMPLETION_MODEL_V4 };
  }

  const client = requireDashboardRpcClient();
  const { data, error } = await client
    .schema('api')
    .rpc('get_dashboard_completeness_v4', params);

  if (error) throw error;
  const payload = data as DashboardCompleteness | null;
  if (payload?.model_version !== VISITOR_COMPLETION_MODEL_V4) {
    throw new Error(
      `Calcul de remplissage inattendu : ${VISITOR_COMPLETION_MODEL_V4} attendu, `
      + `${payload?.model_version ?? 'aucune version'} reçu.`,
    );
  }
  return payload;
}
