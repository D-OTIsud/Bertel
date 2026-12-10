/** Granularité de lecture du registre metric_snapshot. */
export type MetricGrain = 'day' | 'week' | 'month';

/**
 * Versions du calcul de remplissage visiteur, écrites en toutes lettres.
 * Chaque version garde sa propre identité : on ne mélange jamais leurs relevés.
 */
export const VISITOR_COMPLETION_MODEL_V2 = 'visitor-completion-v2' as const;
export const VISITOR_COMPLETION_MODEL_V3 = 'visitor-completion-v3' as const;
export const VISITOR_COMPLETION_MODEL_V4 = 'visitor-completion-v4' as const;
/** Version servie par défaut tant que la base n'a pas activé la v4. */
export const VISITOR_COMPLETION_MODEL_VERSION = VISITOR_COMPLETION_MODEL_V3;
export type VisitorCompletionModelVersion =
  | typeof VISITOR_COMPLETION_MODEL_V2
  | typeof VISITOR_COMPLETION_MODEL_V3
  | typeof VISITOR_COMPLETION_MODEL_V4;

/** Separate metric identities keep observations from different formulas apart. */
export const COMPLETENESS_V4_METRIC_KEY = 'completeness_v4_avg' as const;
export const COMPLETENESS_V3_METRIC_KEY = 'completeness_v3_avg' as const;
export const COMPLETENESS_V2_METRIC_KEY = 'completeness_v2_avg' as const;
/** Noms historiques conservés : ils désignent la série courante tant que la v3 est active. */
export const CURRENT_COMPLETENESS_METRIC_KEY = COMPLETENESS_V3_METRIC_KEY;
export const PREVIOUS_COMPLETENESS_METRIC_KEY = COMPLETENESS_V2_METRIC_KEY;
export const LEGACY_COMPLETENESS_METRIC_KEY = 'completeness_avg' as const;

/** Un point de série : valeur au dernier relevé du bucket (stock), pas une somme. */
export interface MetricSnapshotPoint {
  /** ISO date, début du bucket */
  bucket_date: string;
  value: number;
  /** Dénominateur du relevé quand il en porte un (ex. total de fiches). Sinon null. */
  denominator: number | null;
}

export interface MetricSnapshotSeries {
  points: MetricSnapshotPoint[];
  /** Dates des relevés quotidiens sources, indépendantes des buckets d'affichage. */
  firstSnapshotDate: string | null;
  lastSnapshotDate: string | null;
}

export interface MetricSeriesArgs {
  metricKey: string;
  scope: 'global' | 'type' | 'category' | 'commune' | 'status';
  scopeKey?: string;
  from?: string;
  to?: string;
  grain?: MetricGrain;
}
