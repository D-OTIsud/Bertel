"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDashboardFilterStore } from '../store/dashboard-filter-store';
import { useDashboardExplorerStore } from '../store/explorer-store';
import { useExplorerReferencesQuery } from '../hooks/useExplorerQueries';
import { dashboardStatsParams } from '../lib/dashboard-stats-params';
import {
  getDashboardScorecards,
  getDashboardScorecardsV4,
  getDashboardTypeBreakdown,
  getDashboardTypeBreakdownV4,
  getDashboardCityDistribution,
  getDashboardCityDistributionV4,
  getDashboardActualisation,
  getDashboardActualisationV4,
  getDashboardCompleteness,
  getDashboardCompletenessV4,
  getDashboardDistinctionOverview,
  getDashboardDistinctionOverviewV4,
  getDashboardCrmActivity,
  getDashboardCrmOpen,
  getDashboardTeamActivity,
} from '../services/dashboard-rpc';
import { useDashboardQuery, DASHBOARD_STALE_TIME_MS } from '../hooks/useDashboardQuery';
import { useMetricSnapshotSeries } from '../hooks/useMetricSnapshotSeries';
import { useVisitorCompletionModel } from '../hooks/useVisitorCompletionModel';
import {
  COMPLETENESS_V2_METRIC_KEY,
  COMPLETENESS_V3_METRIC_KEY,
  COMPLETENESS_V4_METRIC_KEY,
  LEGACY_COMPLETENESS_METRIC_KEY,
} from '../types/metric-snapshot';
import { FiltersPanel } from '../components/explorer/FiltersPanel';
import { ExplorerActiveFilters } from '../components/explorer/ExplorerActiveFilters';
import { DashboardPeriodSection } from '../components/dashboard/DashboardPeriodSection';
import { ScorecardStrip } from '../components/dashboard/ScorecardStrip';
import { TypeBreakdown } from '../components/dashboard/TypeBreakdown';
import { CommuneDistribution } from '../components/dashboard/CommuneDistribution';
import { ActivityRhythmChart } from '../components/dashboard/ActivityRhythmChart';
import { ContributorsTable } from '../components/dashboard/ContributorsTable';
import { CrmBacklogWidget } from '../components/dashboard/CrmBacklogWidget';
import { CrmFlowWidget } from '../components/dashboard/CrmFlowWidget';
import { NetTimeWidget } from '../components/dashboard/NetTimeWidget';
import { ActualisationTable } from '../components/dashboard/ActualisationTable';
import { CompletenessTable } from '../components/dashboard/CompletenessTable';
import { DistinctionOverview } from '../components/dashboard/DistinctionOverview';
import { DashboardTabs } from '../components/dashboard/DashboardTabs';
import { TimeseriesWidget } from '../components/dashboard/TimeseriesWidget';
import { WidgetFrame } from '../components/dashboard/WidgetFrame';

const PERCENT = { unit: ' %', decimals: 1 } as const;

export default function DashboardPage() {
  const activeTab = useDashboardFilterStore((s) => s.activeTab);
  const updatedAtFrom = useDashboardFilterStore((s) => s.updatedAtFrom);
  const updatedAtTo = useDashboardFilterStore((s) => s.updatedAtTo);
  const resetButtonRef = useRef<HTMLButtonElement>(null);
  const resetFilters = useCallback(() => {
    useDashboardExplorerStore.getState().resetAll();
    useDashboardFilterStore.getState().clearPeriod();
  }, []);

  // État de filtre riche = instance Explorer indépendante du Dashboard.
  const selectedBuckets = useDashboardExplorerStore((s) => s.selectedBuckets);
  const common = useDashboardExplorerStore((s) => s.common);
  const providerOnly = common.providerOnly === true;
  const hot = useDashboardExplorerStore((s) => s.hot);
  const iti = useDashboardExplorerStore((s) => s.iti);
  const res = useDashboardExplorerStore((s) => s.res);
  const evt = useDashboardExplorerStore((s) => s.evt);
  const vis = useDashboardExplorerStore((s) => s.vis);
  const srv = useDashboardExplorerStore((s) => s.srv);

  const references = useExplorerReferencesQuery();
  // Like Explorer, match the server markup before exposing a restored reference cache.
  const [referencesHydrated, setReferencesHydrated] = useState(false);
  useEffect(() => {
    setReferencesHydrated(true);
  }, []);
  const filtersReferences = referencesHydrated ? references.data : undefined;

  const params = useMemo(
    () => dashboardStatsParams(
      { selectedBuckets, common, hot, iti, res, evt, vis, srv },
      { updatedAtFrom: updatedAtFrom ?? undefined, updatedAtTo: updatedAtTo ?? undefined },
    ),
    [selectedBuckets, common, hot, iti, res, evt, vis, srv, updatedAtFrom, updatedAtTo],
  );

  // v3 par défaut : seule une activation explicite (isV4 === true) bascule sur la v4.
  // Une erreur ou une attente côté hook laisse donc l'ancien comportement intact.
  const completionModel = useVisitorCompletionModel();
  const isV4 = completionModel.isV4 === true;

  // Héro permanent ; les widgets d'onglet ne fetchent que quand leur onglet est visible.
  // Deux clés séparées : la moyenne de remplissage v3 n'est jamais servie comme v4.
  const scorecardsV3 = useDashboardQuery('scorecards', params, getDashboardScorecards, !isV4);
  const scorecardsV4 = useDashboardQuery('scorecards-v4', params, getDashboardScorecardsV4, isV4);
  const scorecards = isV4 ? scorecardsV4 : scorecardsV3;
  // Le périmètre prestataires agit aussi sur l'activité. Les autres facettes
  // restent propres aux objets : elles n'entrent pas dans ces clés de cache.
  const crmOpen = useQuery({
    queryKey: ['dashboard', 'crm-open', providerOnly],
    queryFn: () => getDashboardCrmOpen(providerOnly),
    staleTime: DASHBOARD_STALE_TIME_MS,
  });
  // Tous les widgets filtrés suivent le même modèle que le bandeau : la facette de
  // remplissage v4 doit produire le même périmètre partout. Clés « -v4 » distinctes.
  const typeBreakdownV3 = useDashboardQuery(
    'type-breakdown', params, getDashboardTypeBreakdown, activeTab === 'quality' && !isV4,
  );
  const typeBreakdownV4 = useDashboardQuery(
    'type-breakdown-v4', params, getDashboardTypeBreakdownV4, activeTab === 'quality' && isV4,
  );
  const typeBreakdown = isV4 ? typeBreakdownV4 : typeBreakdownV3;
  const actualisationV3 = useDashboardQuery(
    'actualisation', params, getDashboardActualisation, activeTab === 'quality' && !isV4,
  );
  const actualisationV4 = useDashboardQuery(
    'actualisation-v4', params, getDashboardActualisationV4, activeTab === 'quality' && isV4,
  );
  const actualisation = isV4 ? actualisationV4 : actualisationV3;
  // Deux clés de cache distinctes : un payload v3 ne peut jamais être servi comme v4.
  const completenessV3 = useDashboardQuery(
    'completeness', params, getDashboardCompleteness, activeTab === 'quality' && !isV4,
  );
  const completenessV4 = useDashboardQuery(
    'completeness-v4', params, getDashboardCompletenessV4, activeTab === 'quality' && isV4,
  );
  const completeness = isV4 ? completenessV4 : completenessV3;
  const v2Completeness = useMetricSnapshotSeries(
    { metricKey: COMPLETENESS_V2_METRIC_KEY, scope: 'global', grain: 'week' },
    activeTab === 'quality' && !providerOnly,
  );
  const hasV2Completeness = !v2Completeness.isPlaceholderData
    && Boolean(v2Completeness.data?.points.length);
  // Chaque version reste une série séparée, sélectionnable seule (aucune concaténation).
  const completenessMetrics = isV4
    ? [
      { key: COMPLETENESS_V4_METRIC_KEY, label: 'Remplissage (calcul v4)', ...PERCENT },
      { key: COMPLETENESS_V3_METRIC_KEY, label: 'Calcul v3', ...PERCENT },
      ...(hasV2Completeness ? [{ key: COMPLETENESS_V2_METRIC_KEY, label: 'Calcul v2', ...PERCENT }] : []),
      { key: LEGACY_COMPLETENESS_METRIC_KEY, label: 'Ancien calcul', ...PERCENT },
      { key: 'classified_count', label: 'Classés' },
    ]
    : [
      { key: COMPLETENESS_V3_METRIC_KEY, label: 'Remplissage', ...PERCENT },
      ...(hasV2Completeness ? [{ key: COMPLETENESS_V2_METRIC_KEY, label: 'Calcul précédent', ...PERCENT }] : []),
      { key: LEGACY_COMPLETENESS_METRIC_KEY, label: 'Ancien calcul', ...PERCENT },
      { key: 'classified_count', label: 'Classés' },
    ];
  // Même périmètre que la carte CRM ; fetch uniquement sur l'onglet visible.
  const teamActivity = useQuery({
    queryKey: ['dashboard', 'team-activity', providerOnly],
    queryFn: () => getDashboardTeamActivity(providerOnly),
    staleTime: DASHBOARD_STALE_TIME_MS,
    enabled: activeTab === 'activity',
  });
  const crmActivity = useQuery({
    queryKey: ['dashboard', 'crm-activity', providerOnly],
    queryFn: () => getDashboardCrmActivity(providerOnly),
    staleTime: DASHBOARD_STALE_TIME_MS,
    enabled: activeTab === 'activity',
  });
  const cityDistributionV3 = useDashboardQuery(
    'city-distribution', params, getDashboardCityDistribution, activeTab === 'offer' && !isV4,
  );
  const cityDistributionV4 = useDashboardQuery(
    'city-distribution-v4', params, getDashboardCityDistributionV4, activeTab === 'offer' && isV4,
  );
  const cityDistribution = isV4 ? cityDistributionV4 : cityDistributionV3;
  const distinctionsV3 = useDashboardQuery(
    'distinctions', params, getDashboardDistinctionOverview, activeTab === 'offer' && !isV4,
  );
  const distinctionsV4 = useDashboardQuery(
    'distinctions-v4', params, getDashboardDistinctionOverviewV4, activeTab === 'offer' && isV4,
  );
  const distinctions = isV4 ? distinctionsV4 : distinctionsV3;

  return (
    <div className="min-h-0 p-4">
      <div className="dashboard-layout">
        <aside className="dashboard-filters-sidebar filter-context-sidebar">
          <DashboardPeriodSection />
          <FiltersPanel
            references={filtersReferences}
            useStore={useDashboardExplorerStore}
            typeSpecificFacets={selectedBuckets.length === 1}
            // §205 — pas d'« Archivé » ici : buildDashboardStatsParams restreint
            // p_status à published/draft, la chip serait un contrôle mort.
            includeArchivedStatus={false}
            contextPage="dashboard"
            completionV4={isV4}
            onReset={resetFilters}
            periodActive={Boolean(updatedAtFrom || updatedAtTo)}
            resetButtonRef={resetButtonRef}
          />
        </aside>

        <main className="dashboard-main">
          <ExplorerActiveFilters
            useStore={useDashboardExplorerStore}
            showExplorerBridge
            contextPage="dashboard"
            period={{ updatedAtFrom: updatedAtFrom ?? undefined, updatedAtTo: updatedAtTo ?? undefined }}
            onClearPeriod={useDashboardFilterStore.getState().clearPeriod}
            onReset={resetFilters}
            returnFocusRef={resetButtonRef}
          />

          <WidgetFrame isPending={scorecards.isPending} error={scorecards.error} onRetry={() => scorecards.refetch()}>
            {scorecards.data && <ScorecardStrip data={scorecards.data} crmOpen={crmOpen.data} providerOnly={providerOnly} />}
          </WidgetFrame>

          <DashboardTabs />

          {activeTab === 'quality' && (
            <section className="dashboard-panel" role="tabpanel" id="dashboard-panel-quality" aria-labelledby="dashboard-tab-quality">
              <TimeseriesWidget
                // Le widget mémorise sa métrique active au montage : on le remonte
                // quand le modèle change pour ouvrir la série de la version en vigueur.
                key={isV4 ? 'completion-v4' : 'completion-v3'}
                eyebrow="Qualité"
                title="Remplissage dans le temps"
                providerOnly={providerOnly}
                subtitle="Chaque version du calcul affiche ses propres relevés."
                scope="global"
                enabled={activeTab === 'quality'}
                metrics={completenessMetrics}
              />
              {/* Ordre maquette 5.1 : corpus par type → complétude par type → actualisation. */}
              <WidgetFrame
                isPending={typeBreakdown.isPending}
                error={typeBreakdown.error}
                isEmpty={typeBreakdown.data?.rows.length === 0}
                onRetry={() => typeBreakdown.refetch()}
              >
                {typeBreakdown.data && <TypeBreakdown data={typeBreakdown.data} />}
              </WidgetFrame>
              <WidgetFrame
                isPending={completeness.isPending}
                error={completeness.error}
                isEmpty={completeness.data?.rows.length === 0}
                onRetry={() => completeness.refetch()}
              >
                {completeness.data && <CompletenessTable data={completeness.data} />}
              </WidgetFrame>
              <WidgetFrame
                isPending={actualisation.isPending}
                error={actualisation.error}
                isEmpty={actualisation.data?.rows.length === 0}
                onRetry={() => actualisation.refetch()}
              >
                {actualisation.data && <ActualisationTable data={actualisation.data} />}
              </WidgetFrame>
            </section>
          )}

          {activeTab === 'offer' && (
            <section role="tabpanel" id="dashboard-panel-offer" aria-labelledby="dashboard-tab-offer">
            <div className="dashboard-panel">
              <TimeseriesWidget
                eyebrow="Offre"
                title="Corpus dans le temps"
                providerOnly={providerOnly}
                subtitle="Croissance nette du corpus, tous statuts, relevée chaque nuit."
                scope="global"
                enabled={activeTab === 'offer'}
                metrics={[{ key: 'corpus_count', label: 'Corpus', color: 'var(--acc-asc)' }]}
              />
              <div className="dashboard-kpi__row">
                <WidgetFrame
                  isPending={cityDistribution.isPending}
                  error={cityDistribution.error}
                  isEmpty={cityDistribution.data?.rows.length === 0}
                  onRetry={() => cityDistribution.refetch()}
                >
                  {cityDistribution.data && <CommuneDistribution data={cityDistribution.data} />}
                </WidgetFrame>
                <WidgetFrame
                  isPending={distinctions.isPending}
                  error={distinctions.error}
                  onRetry={() => distinctions.refetch()}
                >
                  {distinctions.data && <DistinctionOverview data={distinctions.data} />}
                </WidgetFrame>
              </div>
            </div>
            </section>
          )}

          {activeTab === 'activity' && (
            <section role="tabpanel" id="dashboard-panel-activity" aria-labelledby="dashboard-tab-activity">
            <div className="dashboard-panel">
              {providerOnly && <p className="text-[12px] text-ink-3">Activité sur les objets avec prestataire et échanges directement liés à ces prestataires. Les autres filtres ne s’appliquent pas à ces indicateurs d’activité.</p>}
              <TimeseriesWidget
                eyebrow="Activité"
                title="Demandes ouvertes dans le temps"
                providerOnly={providerOnly}
                subtitle="Le gros de ce qui reste à traiter, relevé chaque nuit."
                scope="global"
                enabled={activeTab === 'activity'}
                metrics={[{ key: 'crm_backlog', label: 'À traiter', color: 'var(--warn)' }]}
              />
              <WidgetFrame
                isPending={teamActivity.isPending && activeTab === 'activity'}
                error={teamActivity.error}
                isEmpty={teamActivity.data?.weeks.length === 0}
                emptyLabel="Aucune saisie relevée sur les douze dernières semaines."
                onRetry={() => teamActivity.refetch()}
              >
                {teamActivity.data && <ActivityRhythmChart data={teamActivity.data} />}
              </WidgetFrame>
              <WidgetFrame
                isPending={teamActivity.isPending && activeTab === 'activity'}
                error={teamActivity.error}
                isEmpty={teamActivity.data?.contributors.length === 0}
                emptyLabel="Aucun contributeur sur les douze dernières semaines."
                onRetry={() => teamActivity.refetch()}
              >
                {teamActivity.data && <ContributorsTable data={teamActivity.data} />}
              </WidgetFrame>
              <div className="dashboard-kpi__row">
                <WidgetFrame
                  isPending={crmActivity.isPending && activeTab === 'activity'}
                  error={crmActivity.error}
                  isEmpty={crmActivity.data?.open_by_age.every((b) => b.count === 0)}
                  emptyLabel="Aucune demande ouverte : rien n’attend de traitement."
                  onRetry={() => crmActivity.refetch()}
                >
                  {crmActivity.data && <CrmBacklogWidget data={crmActivity.data} />}
                </WidgetFrame>
                <WidgetFrame
                  isPending={crmActivity.isPending && activeTab === 'activity'}
                  error={crmActivity.error}
                  emptyLabel="Aucun mouvement de demandes sur douze mois."
                  onRetry={() => crmActivity.refetch()}
                >
                  {crmActivity.data && <CrmFlowWidget data={crmActivity.data} />}
                </WidgetFrame>
              </div>
              <WidgetFrame
                isPending={crmActivity.isPending && activeTab === 'activity'}
                error={crmActivity.error}
                emptyLabel="Temps de traitement non calculable."
                onRetry={() => crmActivity.refetch()}
              >
                {crmActivity.data && <NetTimeWidget data={crmActivity.data} />}
              </WidgetFrame>
            </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

export { DashboardPage };
