import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DashboardPage from './DashboardPage';
import { useDashboardFilterStore } from '../store/dashboard-filter-store';
import { useDashboardExplorerStore, useExplorerStore } from '../store/explorer-store';
import {
  getDashboardActualisation,
  getDashboardActualisationV4,
  getDashboardCityDistribution,
  getDashboardCityDistributionV4,
  getDashboardCompleteness,
  getDashboardCompletenessV4,
  getDashboardCrmActivity,
  getDashboardCrmOpen,
  getDashboardDistinctionOverview,
  getDashboardDistinctionOverviewV4,
  getDashboardScorecards,
  getDashboardScorecardsV4,
  getDashboardTeamActivity,
  getDashboardTypeBreakdown,
  getDashboardTypeBreakdownV4,
} from '../services/dashboard-rpc';
import { getMetricSnapshotSeries } from '../services/metric-snapshot-rpc';
import { useVisitorCompletionModel } from '../hooks/useVisitorCompletionModel';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));

// Modèle v3 par défaut, comme le hook tant que la base n'a pas activé la v4.
jest.mock('../hooks/useVisitorCompletionModel', () => ({
  useVisitorCompletionModel: jest.fn(() => ({ isV4: false, asOf: undefined })),
}));

jest.mock('../services/explorer-reference', () => ({
  listExplorerReferences: jest.fn().mockResolvedValue({
    cities: [], lieuDits: [], taxonomies: [], accessibilityDisabilityTypes: [], accessibilityAmenities: [],
    sustainabilityCategories: [], rankedLabelSchemes: [], rankedLabelSchemeValues: {}, tags: [],
    environmentTags: [], amenityFamilies: [], hotCapacityMetrics: [], resCapacityMetrics: [], itiPractices: [],
  }),
}));

jest.mock('../services/dashboard-rpc', () => ({
  getDashboardScorecards: jest.fn().mockResolvedValue({
    total: 10, published: 8, published_pct: 80, avg_completeness: 92,
    distinctions: 4, distinctions_pct: 40,
    pending_changes: 1, delta_30d: 2, delta_pct: null, avg_processing_days: null,
  }),
  // Même forme que la v3 ; seule la moyenne de remplissage diffère.
  getDashboardScorecardsV4: jest.fn().mockResolvedValue({
    total: 10, published: 8, published_pct: 80, avg_completeness: 96,
    distinctions: 4, distinctions_pct: 40,
    pending_changes: 1, delta_30d: 2, delta_pct: null, avg_processing_days: null,
  }),
  getDashboardTypeBreakdown: jest.fn().mockResolvedValue({
    total: 10,
    rows: [{ type: 'HOT', count: 10, published: 8, draft: 2, archived: 0, pct_of_total: 100 }],
  }),
  getDashboardTypeBreakdownV4: jest.fn().mockResolvedValue({
    total: 10,
    rows: [{ type: 'HOT', count: 10, published: 8, draft: 2, archived: 0, pct_of_total: 100 }],
  }),
  getDashboardCityDistribution: jest.fn().mockResolvedValue({
    rows: [{ city: 'Le Tampon', count: 5, delta_30d: 1 }],
  }),
  // Commune différente : prouve à l'écran que le widget lit bien la réponse v4.
  getDashboardCityDistributionV4: jest.fn().mockResolvedValue({
    rows: [{ city: 'Saint-Joseph', count: 3, delta_30d: 0 }],
  }),
  getDashboardActualisation: jest.fn().mockResolvedValue({
    threshold_days: 90,
    rows: [{ type: 'HOT', total: 10, up_to_date: 7, to_review: 2, stale: 1, rate: 70, weekly_rates: null }],
  }),
  getDashboardActualisationV4: jest.fn().mockResolvedValue({
    threshold_days: 90,
    rows: [{ type: 'HOT', total: 10, up_to_date: 7, to_review: 2, stale: 1, rate: 70, weekly_rates: null }],
  }),
  getDashboardDistinctionOverviewV4: jest.fn().mockResolvedValue({
    total_scoped: 10, with_distinction: 4, without_distinction: 6, distinction_pct: 40,
    by_scheme: [{ scheme_code: 'hot_stars', scheme_name: 'Étoiles hôtel', display_group: 'official_classification', count: 4 }],
  }),
  getDashboardCompleteness: jest.fn().mockResolvedValue({
    rows: [{ type: 'HOT', total: 10, avg_score: 95, complete_pct: 80, missing_top_field: 'photos', below_80: [] }],
  }),
  getDashboardCompletenessV4: jest.fn().mockResolvedValue({
    rows: [{ type: 'HOT', total: 10, avg_score: 97, complete_pct: 90, missing_top_field: 'photos', below_80: [] }],
    model_version: 'visitor-completion-v4',
  }),
  getDashboardDistinctionOverview: jest.fn().mockResolvedValue({
    total_scoped: 10, with_distinction: 4, without_distinction: 6, distinction_pct: 40,
    by_scheme: [{ scheme_code: 'hot_stars', scheme_name: 'Étoiles hôtel', display_group: 'official_classification', count: 4 }],
  }),
  getDashboardCrmOpen: jest.fn().mockResolvedValue({
    // Les deux clés de 17h sont OBLIGATOIRES ici : `jest.mock` remplace tout le module, donc
    // un mock incomplet ne fait pas échouer tsc — il rend « NaN » à l'écran, en silence.
    open_interactions: 170, open_tasks: 2, total: 172,
    recent_interactions: 3, backlog_interactions: 167,
  }),
  getDashboardTeamActivity: jest.fn().mockResolvedValue({
    weeks: [
      { week_start: '2026-08-24', editor_days: 3, editors: 2, objects_touched: 2, created: 0 },
      { week_start: '2026-08-31', editor_days: 2, editors: 2, objects_touched: 2, created: 0 },
    ],
    contributors: [
      { user_id: 'u1', display_name: 'David Philippe', active_days: 18, objects_touched: 486,
        bulk_days: 5, first_at: '2026-06-16T05:51:03Z', last_at: '2026-08-31T07:04:52Z' },
    ],
  }),
  getDashboardCrmActivity: jest.fn().mockResolvedValue({
    open_by_age: [
      { bucket: 'lt_30d', count: 3 }, { bucket: 'd30_90', count: 0 },
      { bucket: 'd90_1y', count: 24 }, { bucket: 'gt_1y', count: 143 },
    ],
    open_by_topic: [
      { code: 'demande_signaletique', name: 'Demande signalétique', count: 123, oldest: '2018-11-14T00:00:00Z' },
    ],
    monthly_flow: [
      { month: '2026-07-01', created: 0, resolved: 2 },
      { month: '2026-08-01', created: 3, resolved: 0 },
    ],
    net: { avg_days: null, count: 0 },
  }),
}));

jest.mock('../services/metric-snapshot-rpc', () => ({
  getMetricSnapshotSeries: jest.fn().mockResolvedValue({
    points: [
      { bucket_date: '2026-06-30', value: 92.3, denominator: 361 },
      { bucket_date: '2026-08-30', value: 91.4, denominator: 843 },
    ],
  }),
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <DashboardPage />
    </QueryClientProvider>
  );
  const result = render(view());
  return { ...result, rerenderPage: () => result.rerender(view()), client };
}

const completionModel = jest.mocked(useVisitorCompletionModel);

describe('DashboardPage — onglets', () => {
  beforeEach(() => {
    completionModel.mockReturnValue({ isV4: false, asOf: undefined });
    useDashboardFilterStore.setState({ updatedAtFrom: null, updatedAtTo: null, activeTab: 'quality' });
    useDashboardExplorerStore.getState().setProviderOnly(false);
    act(() => useDashboardExplorerStore.getState().resetAll());
  });

  it('conserve le bandeau et le tableau v3 par défaut mais ouvre uniquement l’historique v4', async () => {
    const v3 = jest.mocked(getDashboardCompleteness);
    const v4 = jest.mocked(getDashboardCompletenessV4);
    const cardsV3 = jest.mocked(getDashboardScorecards);
    const cardsV4 = jest.mocked(getDashboardScorecardsV4);
    const fetchSeries = jest.mocked(getMetricSnapshotSeries);
    v3.mockClear(); v4.mockClear(); cardsV3.mockClear(); cardsV4.mockClear(); fetchSeries.mockClear();
    renderPage();
    await waitFor(() => expect(v3).toHaveBeenCalledTimes(1));
    await screen.findByRole('button', { name: 'Remplissage' });
    expect(cardsV3).toHaveBeenCalledTimes(1);
    expect(cardsV4).not.toHaveBeenCalled();
    expect(v4).not.toHaveBeenCalled();
    expect(fetchSeries).toHaveBeenCalledTimes(1);
    expect(fetchSeries).toHaveBeenCalledWith({ metricKey: 'completeness_v4_avg', scope: 'global', grain: 'week' });
  });

  it('modèle v4 actif : RPC v4 (bandeau + tableau) et choix entre Remplissage et Avec classification uniquement', async () => {
    completionModel.mockReturnValue({ isV4: true, asOf: '2026-12-15T00:00:00Z' });
    const v3 = jest.mocked(getDashboardCompleteness);
    const v4 = jest.mocked(getDashboardCompletenessV4);
    const cardsV3 = jest.mocked(getDashboardScorecards);
    const cardsV4 = jest.mocked(getDashboardScorecardsV4);
    const fetchSeries = jest.mocked(getMetricSnapshotSeries);
    v3.mockClear(); v4.mockClear(); cardsV3.mockClear(); cardsV4.mockClear(); fetchSeries.mockClear();
    const { client } = renderPage();

    await waitFor(() => expect(v4).toHaveBeenCalledTimes(1));
    expect(v3).not.toHaveBeenCalled();
    await waitFor(() => expect(cardsV4).toHaveBeenCalledTimes(1));
    expect(cardsV3).not.toHaveBeenCalled();
    await waitFor(() => expect(fetchSeries).toHaveBeenCalledWith(
      expect.objectContaining({ metricKey: 'completeness_v4_avg' }),
    ));
    const metrics = within(await screen.findByRole('group', { name: 'Métrique affichée' }));
    expect(metrics.getAllByRole('button')).toHaveLength(2);
    expect(metrics.getByRole('button', { name: 'Remplissage', pressed: true })).toBeVisible();
    expect(metrics.getByRole('button', { name: 'Avec classification', pressed: false })).toBeVisible();
    expect(fetchSeries).toHaveBeenCalledTimes(1);
    // asOf est la date métier du calcul, pas celle du changement de version : jamais affichée ici.
    expect(screen.queryByText(/Chaque version du calcul/)).not.toBeInTheDocument();
    expect(screen.queryByText(/en vigueur/)).not.toBeInTheDocument();
    expect(screen.queryByText(/décembre 2026/)).not.toBeInTheDocument();
    // Clés de cache isolées : un payload v4 ne partage jamais l'entrée de la v3.
    // (Une requête désactivée garde une entrée vide : on vérifie donc les données.)
    const cache = client.getQueryCache();
    expect(cache.findAll({ queryKey: ['dashboard', 'completeness-v4'] }).map((q) => q.state.data))
      .toEqual([expect.objectContaining({ model_version: 'visitor-completion-v4' })]);
    expect(cache.findAll({ queryKey: ['dashboard', 'completeness'] }).every((q) => q.state.data === undefined)).toBe(true);
    expect(cache.findAll({ queryKey: ['dashboard', 'scorecards-v4'] }).map((q) => q.state.data))
      .toEqual([expect.objectContaining({ avg_completeness: 96 })]);
    expect(cache.findAll({ queryKey: ['dashboard', 'scorecards'] }).every((q) => q.state.data === undefined)).toBe(true);
  });

  it('préserve le choix de la seconde courbe lorsque le modèle des widgets filtrés arrive après le premier rendu', async () => {
    const v4 = jest.mocked(getDashboardCompletenessV4);
    const cardsV4 = jest.mocked(getDashboardScorecardsV4);
    const fetchSeries = jest.mocked(getMetricSnapshotSeries);
    v4.mockClear(); cardsV4.mockClear(); fetchSeries.mockClear();
    const { rerenderPage } = renderPage();
    expect(await screen.findByRole('button', { name: 'Remplissage' })).toHaveAttribute('aria-pressed', 'true');
    expect(v4).not.toHaveBeenCalled();
    expect(cardsV4).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Avec classification' }));

    completionModel.mockReturnValue({ isV4: true, asOf: undefined });
    rerenderPage();

    await waitFor(() => expect(v4).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(cardsV4).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'Avec classification', pressed: true })).toBeVisible();
    // The curve counts every granted classification, business sub-types included: not the
    // « Classés / labellisés » counter, which keeps distinctions only.
    expect(screen.getByRole('heading', { name: 'Fiches avec une classification' })).toBeVisible();
    expect(screen.getByText(/même un simple sous-type métier : plus large que « Classés \/ labellisés »/)).toBeVisible();
    expect(fetchSeries.mock.calls.map(([args]) => args.metricKey)).toEqual(['completeness_v4_avg', 'classified_count']);
  });

  it('une erreur de la RPC v4 est affichée, sans repli silencieux sur la v3', async () => {
    completionModel.mockReturnValue({ isV4: true, asOf: undefined });
    const v3 = jest.mocked(getDashboardCompleteness);
    const v4 = jest.mocked(getDashboardCompletenessV4);
    v3.mockClear();
    v4.mockRejectedValueOnce(new Error('Calcul de remplissage inattendu'));
    renderPage();
    expect(await screen.findByText('Impossible de charger ce widget.')).toBeInTheDocument();
    expect(v3).not.toHaveBeenCalled();
  });

  it('une erreur du bandeau v4 est affichée, sans repli silencieux sur le bandeau v3', async () => {
    completionModel.mockReturnValue({ isV4: true, asOf: undefined });
    const cardsV3 = jest.mocked(getDashboardScorecards);
    const cardsV4 = jest.mocked(getDashboardScorecardsV4);
    cardsV3.mockClear();
    cardsV4.mockRejectedValueOnce(new Error('boom'));
    renderPage();
    expect(await screen.findByText('Impossible de charger ce widget.')).toBeInTheDocument();
    expect(cardsV3).not.toHaveBeenCalled();
  });

  describe('widgets filtrés Qualité/Offre : même modèle que le bandeau', () => {
    const pairs = {
      typeBreakdown: [jest.mocked(getDashboardTypeBreakdown), jest.mocked(getDashboardTypeBreakdownV4)],
      actualisation: [jest.mocked(getDashboardActualisation), jest.mocked(getDashboardActualisationV4)],
      city: [jest.mocked(getDashboardCityDistribution), jest.mocked(getDashboardCityDistributionV4)],
      distinctions: [jest.mocked(getDashboardDistinctionOverview), jest.mocked(getDashboardDistinctionOverviewV4)],
    } as const;
    const allMocks = () => Object.values(pairs).flat();
    const unfiltered = () => [
      jest.mocked(getDashboardCrmOpen), jest.mocked(getDashboardTeamActivity), jest.mocked(getDashboardCrmActivity),
    ];

    async function visitQualityThenOffer() {
      await screen.findByText('Corpus par type');
      fireEvent.click(screen.getByRole('tab', { name: 'Offre du territoire' }));
      await screen.findByText('Par commune');
    }

    it('v3 (défaut) : uniquement les RPC v3, aucune RPC v4', async () => {
      allMocks().forEach((m) => m.mockClear());
      renderPage();
      await visitQualityThenOffer();
      await waitFor(() => {
        for (const [v3] of Object.values(pairs)) expect(v3).toHaveBeenCalled();
      });
      for (const [, v4] of Object.values(pairs)) expect(v4).not.toHaveBeenCalled();
      expect(await screen.findByRole('button', { name: /Le Tampon 5/ })).toBeVisible();
      expect(screen.getByRole('button', { name: /Saint-Joseph 0/ })).toBeVisible();
    });

    it('v4 : uniquement les RPC v4, clés « -v4 » distinctes, CRM et équipe inchangés', async () => {
      completionModel.mockReturnValue({ isV4: true, asOf: undefined });
      allMocks().forEach((m) => m.mockClear());
      unfiltered().forEach((m) => m.mockClear());
      const { client } = renderPage();
      await visitQualityThenOffer();
      await waitFor(() => {
        for (const [, v4] of Object.values(pairs)) expect(v4).toHaveBeenCalled();
      });
      for (const [v3] of Object.values(pairs)) expect(v3).not.toHaveBeenCalled();
      expect(await screen.findByRole('button', { name: /Saint-Joseph 3/ })).toBeVisible();
      expect(screen.getByRole('button', { name: /Le Tampon 0/ })).toBeVisible();

      const cache = client.getQueryCache();
      for (const widget of ['type-breakdown', 'actualisation', 'city-distribution', 'distinctions']) {
        expect(cache.findAll({ queryKey: ['dashboard', `${widget}-v4`] }).some((q) => q.state.data !== undefined)).toBe(true);
        expect(cache.findAll({ queryKey: ['dashboard', widget] }).every((q) => q.state.data === undefined)).toBe(true);
      }

      // Les RPC non filtrées n'ont pas de variante v4 : mêmes appels qu'en v3.
      expect(jest.mocked(getDashboardCrmOpen)).toHaveBeenCalledWith(false);
      fireEvent.click(screen.getByRole('tab', { name: 'Activité équipe' }));
      await waitFor(() => expect(jest.mocked(getDashboardTeamActivity)).toHaveBeenCalledWith(false));
      expect(jest.mocked(getDashboardCrmActivity)).toHaveBeenCalledWith(false);
    });

    it('activation v4 en cours de session : chaque widget filtré passe sur sa RPC v4', async () => {
      allMocks().forEach((m) => m.mockClear());
      const { rerenderPage } = renderPage();
      await screen.findByText('Corpus par type');
      await waitFor(() => expect(pairs.typeBreakdown[0]).toHaveBeenCalledTimes(1));

      completionModel.mockReturnValue({ isV4: true, asOf: undefined });
      rerenderPage();
      await waitFor(() => expect(pairs.typeBreakdown[1]).toHaveBeenCalledTimes(1));
      expect(pairs.actualisation[1]).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('tab', { name: 'Offre du territoire' }));
      await waitFor(() => expect(pairs.city[1]).toHaveBeenCalledTimes(1));
      expect(pairs.distinctions[1]).toHaveBeenCalledTimes(1);
      expect(pairs.city[0]).not.toHaveBeenCalled();
      expect(pairs.distinctions[0]).not.toHaveBeenCalled();
    });

    it('une erreur v4 est affichée sans repli sur la RPC v3', async () => {
      completionModel.mockReturnValue({ isV4: true, asOf: undefined });
      allMocks().forEach((m) => m.mockClear());
      pairs.typeBreakdown[1].mockRejectedValueOnce(new Error('boom'));
      renderPage();
      expect(await screen.findByText('Impossible de charger ce widget.')).toBeInTheDocument();
      expect(pairs.typeBreakdown[0]).not.toHaveBeenCalled();
    });
  });

  it('indique la période estimée et la variation en points uniquement pour le remplissage reconstitué', async () => {
    const fetchSeries = jest.mocked(getMetricSnapshotSeries).mockClear();
    fetchSeries.mockResolvedValueOnce({
      points: [
        { bucket_date: '2026-06-15', value: 91.4, denominator: 360 },
        { bucket_date: '2026-12-14', value: 92.7, denominator: 510 },
      ],
      firstSnapshotDate: '2026-06-19', lastSnapshotDate: '2026-12-16',
    });
    renderPage();
    const note = 'Les valeurs antérieures au 10 décembre 2026 sont estimées.';
    expect(await screen.findByText(note)).toBeVisible();
    expect(screen.getByRole('img', { name: /^Remplissage : 2 relevés/ })).toHaveAccessibleDescription(note);
    expect(screen.getByText(/180 jours d’historique/)).toBeVisible();
    expect(screen.getByText('92,7 %', { selector: '.timeseries-value strong' })).toBeVisible();
    expect(screen.getByText('+1,3 point depuis le premier relevé')).toBeVisible();

    fetchSeries.mockResolvedValueOnce({
      points: [
        { bucket_date: '2026-10-26', value: 151, denominator: null },
        { bucket_date: '2026-12-14', value: 156, denominator: null },
      ],
      firstSnapshotDate: '2026-10-30', lastSnapshotDate: '2026-12-16',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Avec classification' }));
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    expect(await screen.findByText('+5 depuis le premier relevé')).toBeVisible();
    expect(screen.getByText('156', { selector: '.timeseries-value strong' })).toBeVisible();
    expect(screen.getByText(/47 jours d’historique/)).toBeVisible();
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: /^Avec classification : 2 relevés/ })).not.toHaveAttribute('aria-describedby');

    fireEvent.click(screen.getByRole('button', { name: 'Remplissage' }));
    expect(await screen.findByText(note)).toBeVisible();
    expect(fetchSeries.mock.calls.map(([args]) => args.metricKey)).toEqual(['completeness_v4_avg', 'classified_count']);
  });

  it('ne qualifie pas d’estimée la semaine du premier relevé mesuré si l’historique commence ce jour-là', async () => {
    jest.mocked(getMetricSnapshotSeries).mockResolvedValueOnce({
      points: [
        { bucket_date: '2026-12-07', value: 92.7, denominator: 510 },
        { bucket_date: '2026-12-14', value: 92.7, denominator: 510 },
      ],
      firstSnapshotDate: '2026-12-10', lastSnapshotDate: '2026-12-16',
    });
    renderPage();
    expect(await screen.findByText(/6 jours d’historique/)).toBeVisible();
    expect(screen.queryByText(/sont estimées/)).not.toBeInTheDocument();
  });

  it('ne remplace pas une série v4 vide par une édition précédente', async () => {
    const fetchSeries = jest.mocked(getMetricSnapshotSeries).mockClear();
    fetchSeries.mockResolvedValueOnce({ points: [], firstSnapshotDate: null, lastSnapshotDate: null });
    renderPage();
    expect(await screen.findByText(/Aucun relevé/)).toBeVisible();
    expect(screen.queryByText(/sont estimées/)).not.toBeInTheDocument();
    expect(fetchSeries.mock.calls.map(([args]) => args.metricKey)).toEqual(['completeness_v4_avg']);
  });

  it("l'onglet Qualité (défaut) montre corpus + complétude + actualisation, pas les communes", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Corpus par type')).toBeInTheDocument());
    expect(screen.getByText('Remplissage par type')).toBeInTheDocument();
    expect(screen.getByText("Taux d'actualisation")).toBeInTheDocument();
    expect(screen.queryByText('Par commune')).not.toBeInTheDocument();
  });

  it("l'onglet Offre montre communes + distinctions", async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Offre du territoire' }));
    await waitFor(() => expect(screen.getByText('Par commune')).toBeInTheDocument());
    // « Distinctions » widget heading — le panneau de filtres a aussi un groupe
    // « Distinctions » (§175) désormais monté en permanence dans la sidebar.
    expect(screen.getByRole('heading', { name: 'Distinctions' })).toBeInTheDocument();
    expect(screen.queryByText("Taux d'actualisation")).not.toBeInTheDocument();
    expect(screen.queryByText('Corpus par type')).not.toBeInTheDocument();
  });

  it("l'onglet Activité rend ses widgets, et plus le panneau « à venir »", async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Activité équipe' }));

    expect(await screen.findByText('Rythme de saisie')).toBeInTheDocument();
    expect(screen.getByText('Contributeurs')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /depuis plus d’un an$/ })).toBeInTheDocument();
    expect(screen.getByText('Ce qui entre et ce qui sort')).toBeInTheDocument();
    expect(screen.getByText('Temps de traitement net')).toBeInTheDocument();
    // Le placeholder a bien disparu — sans cette assertion, l'ajout des widgets pourrait le
    // laisser cohabiter avec eux sans que rien ne le signale.
    expect(screen.queryByText(/suivi d.activité arrive prochainement/i)).not.toBeInTheDocument();
  });

  it("les deux séries d'activité ne sont PAS chargées tant qu'on est sur un autre onglet", async () => {
    const team = getDashboardTeamActivity as jest.Mock;
    const crm = getDashboardCrmActivity as jest.Mock;
    team.mockClear();
    crm.mockClear();

    renderPage();
    await screen.findByText('5');
    expect(team).not.toHaveBeenCalled();
    expect(crm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: 'Activité équipe' }));
    await waitFor(() => expect(team).toHaveBeenCalledTimes(1));
    expect(crm).toHaveBeenCalledTimes(1);
  });

  it('monte le panneau de filtres Explorer + la section Période', async () => {
    renderPage();
    expect(await screen.findByText('Fiches mises à jour')).toBeInTheDocument();
    // Un groupe transverse de l'Explorer est présent.
    expect(screen.getByText('Localisation')).toBeInTheDocument();
  });

  it('recalcule aussi le CRM et l’activité au changement de périmètre prestataires', async () => {
    const open = jest.mocked(getDashboardCrmOpen);
    const team = jest.mocked(getDashboardTeamActivity);
    const crm = jest.mocked(getDashboardCrmActivity);
    open.mockClear(); team.mockClear(); crm.mockClear();
    renderPage();
    await screen.findByText('5');
    fireEvent.click(screen.getByRole('tab', { name: 'Activité équipe' }));
    await waitFor(() => expect(team).toHaveBeenCalledWith(false));
    act(() => useDashboardExplorerStore.getState().setProviderOnly(true));
    await waitFor(() => expect(open).toHaveBeenCalledWith(true));
    await waitFor(() => expect(team).toHaveBeenCalledWith(true));
    expect(crm).toHaveBeenCalledWith(true);
    expect(screen.getByText(/Avec prestataire uniquement ·/)).toBeInTheDocument();
    expect(screen.getByText(/Historique indisponible pour ce périmètre/)).toBeInTheDocument();
  });

  it('affiche le compteur CRM global dans le bandeau', async () => {
    renderPage();
    // La carte met en tête ce qui est RÉCENT (3 demandes + 2 tâches = 5), pas le total : une
    // alerte qui ne redescend jamais cesse d'être une alerte. L'arriéré est dit à part.
    expect(await screen.findByText('5')).toBeInTheDocument();
    expect(screen.getByText('éléments à traiter')).toBeInTheDocument();
    expect(screen.getByText('Demandes plus anciennes ou sans date').parentElement).toHaveTextContent('167');
  });

  it('ne rappelle pas le compteur CRM (global) quand un filtre change, contrairement à un widget filtré', async () => {
    const scorecardsMock = getDashboardScorecards as jest.Mock;
    const crmOpenMock = getDashboardCrmOpen as jest.Mock;
    scorecardsMock.mockClear();
    crmOpenMock.mockClear();

    renderPage();
    await screen.findByText('5');
    expect(scorecardsMock).toHaveBeenCalledTimes(1);
    expect(crmOpenMock).toHaveBeenCalledTimes(1);

    // Changer un filtre régénère `params` → nouvelle queryKey pour les widgets
    // filtrés (ex. scorecards), qui doivent donc refetcher.
    act(() => useDashboardExplorerStore.getState().setCities(['Le Tampon']));

    await waitFor(() => expect(scorecardsMock).toHaveBeenCalledTimes(2));
    // Le compteur CRM est global (queryKey sans filtres) : il ne doit PAS être
    // rappelé, alors qu'un getter dépendant des filtres l'a bien été.
    expect(crmOpenMock).toHaveBeenCalledTimes(1);
  });

  describe.each([
    { model: 'v3', isV4: false, scorecards: getDashboardScorecards, inactive: getDashboardScorecardsV4 },
    { model: 'v4', isV4: true, scorecards: getDashboardScorecardsV4, inactive: getDashboardScorecards },
  ])('statuts du tableau de bord $model', ({ isV4, scorecards, inactive }) => {
    beforeEach(() => {
      completionModel.mockReturnValue({ isV4, asOf: isV4 ? '2026-12-15T00:00:00Z' : undefined });
      jest.mocked(scorecards).mockClear();
      jest.mocked(inactive).mockClear();
    });

    async function expectImplicitStatuses() {
      expect(useDashboardExplorerStore.getState().common.statuses).toEqual([]);
      expect(screen.getByText('Périmètre par défaut : Publié, Brouillon')).toBeInTheDocument();
      for (const label of ['Publié', 'Brouillon']) {
        expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'false');
      }
      await waitFor(() => expect(scorecards).toHaveBeenLastCalledWith(expect.objectContaining({
        p_status: ['published', 'draft'], p_updated_at_from: null, p_updated_at_to: null,
      })));
      expect(inactive).not.toHaveBeenCalled();
    }

    it('inclut les fiches publiées et les brouillons sans sélection explicite à l’ouverture', async () => {
      renderPage();
      await expectImplicitStatuses();
    });

    it.each([
      { status: 'published', label: 'Publié', other: 'Brouillon' },
      { status: 'draft', label: 'Brouillon', other: 'Publié' },
    ])('limite les statistiques au statut explicite $label et affiche sa puce', async ({ status, label, other }) => {
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(useDashboardExplorerStore.getState().common.statuses).toEqual([status]);
      expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: other })).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByRole('button', { name: `Retirer le filtre : Statut · ${label}` })).toBeInTheDocument();
      expect(screen.queryByText(/^(Statut appliqué|Périmètre par défaut)/)).not.toBeInTheDocument();
      await waitFor(() => expect(scorecards).toHaveBeenLastCalledWith(
        expect.objectContaining({ p_status: [status] }),
      ));
      expect(inactive).not.toHaveBeenCalled();
    });

    const resetCases = [
      { entry: 0, choice: 'publié', statuses: ['published'] },
      { entry: 1, choice: 'brouillon', statuses: ['draft'] },
      { entry: 0, choice: 'implicite', statuses: [] },
      { entry: 1, choice: 'implicite', statuses: [] },
      { entry: 0, choice: 'les deux', statuses: ['published', 'draft'] },
      { entry: 1, choice: 'les deux', statuses: ['published', 'draft'] },
    ] as const;
    it.each(resetCases)('le reset $entry ($choice) efface critères et période en préservant onglet, sélection et Explorer', async ({ entry, statuses }) => {
      act(() => {
        useDashboardFilterStore.setState({ updatedAtFrom: '2026-01-01', updatedAtTo: '2026-10-28', activeTab: 'offer' });
        useDashboardExplorerStore.getState().setCities(['Le Tampon']);
        if (statuses.length) useDashboardExplorerStore.getState().setStatuses([...statuses]);
        useDashboardExplorerStore.setState({ selectedObjectIds: ['dashboard-selection'] });
        useExplorerStore.getState().setCities(['Salazie']);
        useExplorerStore.setState({ selectedObjectIds: ['explorer-selection'] });
      });
      // The initial period differs from the reset state even for implicit statuses.
      renderPage();
      await screen.findByRole('heading', { name: 'Distinctions' });
      expect(useDashboardExplorerStore.getState().common.statuses).toEqual(statuses);
      await waitFor(() => expect(scorecards).toHaveBeenLastCalledWith(expect.objectContaining({
        p_status: statuses.length ? statuses : ['published', 'draft'],
        p_updated_at_from: '2026-01-01', p_updated_at_to: '2026-10-28',
      })));
      fireEvent.click(screen.getAllByRole('button', { name: 'Réinitialiser' })[entry]);
      expect(useDashboardFilterStore.getState()).toMatchObject({ updatedAtFrom: null, updatedAtTo: null, activeTab: 'offer' });
      expect(useDashboardExplorerStore.getState().common.cities).toEqual([]);
      expect(useDashboardExplorerStore.getState().selectedObjectIds).toEqual(['dashboard-selection']);
      expect(useExplorerStore.getState().common.cities).toEqual(['Salazie']);
      expect(useExplorerStore.getState().selectedObjectIds).toEqual(['explorer-selection']);
      expect(screen.queryByRole('button', { name: 'Retirer le filtre : Fiches mises à jour' })).not.toBeInTheDocument();
      await expectImplicitStatuses();
    });
  });

  it('replie les filtres sur mobile sans perdre le périmètre ni le focus', async () => {
    const media = window.matchMedia;
    window.matchMedia = query => ({ ...media(query), matches: query === '(max-width: 900px)' });
    try {
      renderPage();
      const filters = await screen.findByRole('button', { name: 'Filtres' });
      expect(filters).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', {name:'7 j'})).not.toBeInTheDocument();
      fireEvent.click(filters);
      fireEvent.click(screen.getByRole('button', { name: '7 j' }));
      fireEvent.click(screen.getByRole('button', { name: 'Publié' }));
      const start = useDashboardFilterStore.getState().updatedAtFrom;
      expect(start).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Voir les indicateurs' }));
      expect(filters).toHaveFocus();
      expect(filters).toHaveTextContent('Filtres (2)');
      fireEvent.click(filters);
      const published = screen.getByRole('button', { name: 'Publié' });
      expect(published).toHaveAttribute('aria-pressed', 'true');
      expect(useDashboardFilterStore.getState().updatedAtFrom).toBe(start);
      fireEvent.keyDown(published, { key: 'Escape' });
      expect(filters).toHaveFocus();
      expect(filters).toHaveAttribute('aria-expanded', 'false');
    } finally {
      window.matchMedia = media;
    }
  });

  it('le retrait de période garde les critères d’objets', async () => {
    act(() => {
      useDashboardFilterStore.getState().setPeriod('2026-01-01', null);
      useDashboardExplorerStore.getState().setCities(['Le Tampon']);
    });
    renderPage();
    await screen.findByText('Corpus par type');
    fireEvent.click(screen.getByRole('button', { name: 'Retirer le filtre : Fiches mises à jour' }));
    expect(useDashboardFilterStore.getState().updatedAtFrom).toBeNull();
    expect(useDashboardExplorerStore.getState().common.cities).toEqual(['Le Tampon']);
  });
});
