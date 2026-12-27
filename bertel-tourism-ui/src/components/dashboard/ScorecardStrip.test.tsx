import { fireEvent, render, screen, within } from '@testing-library/react';
import { ScorecardStrip } from './ScorecardStrip';
import type { DashboardScorecards, DashboardCrmOpen } from '../../types/dashboard';

const base: DashboardScorecards = {
  total: 359, published: 359, published_pct: 100, avg_completeness: 91.8,
  distinctions: 75, distinctions_pct: 20.9, pending_changes: 0,
  delta_30d: 0, delta_pct: -100, avg_processing_days: null,
};
const crmOpen: DashboardCrmOpen = {
  open_interactions: 170, open_tasks: 2, total: 172, recent_interactions: 3, backlog_interactions: 167,
};
const clear = { open_interactions: 0, open_tasks: 0, total: 0, recent_interactions: 0, backlog_interactions: 0 };

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

function crm() {
  return within(screen.getByRole('complementary', { name: 'Suivi CRM' }));
}

describe('ScorecardStrip', () => {
  it('compare les deux périodes de 30 jours et conserve les zéros', () => {
    const { rerender } = render(<ScorecardStrip data={base} />);
    expect(screen.getByText('+0 sur les 30 derniers jours')).toBeVisible();
    expect(screen.getByText('−100 % par rapport aux 30 jours précédents')).toBeVisible();
    rerender(<ScorecardStrip data={{ ...base, delta_30d: 38, delta_pct: 12.5 }} />);
    expect(screen.getByText('+38 sur les 30 derniers jours')).toBeVisible();
    expect(screen.getByText('+12,5 % par rapport aux 30 jours précédents')).toBeVisible();
    rerender(<ScorecardStrip data={{ ...base, delta_pct: null }} />);
    expect(screen.queryByText(/jours précédents|ce mois/)).not.toBeInTheDocument();
  });

  it.each([0, 92, 99.9, 99.9999, 100])('distingue la moyenne %s de la part de fiches complètes', (mean) => {
    render(<ScorecardStrip data={{ ...base, avg_completeness: mean }} />);
    expect(screen.getByText('Remplissage moyen des champs essentiels')).toBeVisible();
    expect(screen.getByText(mean.toLocaleString('fr-FR', { maximumFractionDigits: 20 }) + ' %')).toBeVisible();
    expect(screen.queryByText(/non disponible/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/tous essentiels présents/i)).not.toBeInTheDocument();
  });

  it('distingue mesure inconnue, périmètre vide et moyenne de zéro', () => {
    const { rerender } = render(<ScorecardStrip data={{ ...base, avg_completeness: null }} crmOpen={clear} />);
    expect(screen.getByText('Indisponible')).toBeVisible();
    rerender(<ScorecardStrip data={{ ...base, total: 0, avg_completeness: null, distinctions: 0, distinctions_pct: 0 }} crmOpen={clear} />);
    expect(screen.getByText('Aucun relevé sur cette période.')).toBeVisible();
    expect(screen.queryByText('Indisponible')).not.toBeInTheDocument();
  });

  // Audit 3.6: two fill rates exist; each figure names the records it counts.
  it('dit sous chaque chiffre les fiches qu’il compte', () => {
    render(<ScorecardStrip data={{ ...base, distinctions_pct: 20.9 }} scope="Fiches publiées et brouillons" />);
    expect(screen.getAllByText('Fiches publiées et brouillons')).toHaveLength(2);
    expect(screen.getByText('20,9 % des fiches publiées et brouillons')).toBeVisible();
    for (const name of ['Inscrits SIT', 'Remplissage moyen des champs essentiels', 'Classés / labellisés']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeVisible();
    }
  });

  it('compte seulement les demandes récentes et les tâches dans le signal principal', () => {
    render(<ScorecardStrip data={base} crmOpen={crmOpen} />);
    expect(crm().getByRole('status')).toHaveTextContent('5 éléments à traiter');
    expect(crm().getByText('Demandes de moins de 90 jours').parentElement).toHaveTextContent('3');
    expect(crm().getByText('Tâches à faire').parentElement).toHaveTextContent('2');
    expect(crm().getByText('Demandes plus anciennes ou sans date').parentElement).toHaveTextContent('167');
    expect(crm().getByRole('link', { name: 'Ouvrir le suivi CRM' })).toHaveAttribute('href', '/crm');
  });

  it('ne désigne pas une tâche seule comme une demande récente', () => {
    render(<ScorecardStrip data={base} crmOpen={{ ...clear, open_tasks: 1, total: 1 }} />);
    expect(crm().getByRole('status')).toHaveTextContent('1 élément à traiter');
  });

  it('garde le reliquat ancien visible sans le déclarer traité', () => {
    render(<ScorecardStrip data={base} crmOpen={{ ...clear, open_interactions: 167, total: 167, backlog_interactions: 167 }} />);
    expect(crm().getByRole('status')).toHaveTextContent('Aucune demande récente ni tâche à faire');
    expect(crm().getByText('167')).toBeVisible();
    expect(crm().queryByText('Aucune intervention à traiter')).not.toBeInTheDocument();
  });

  it('annonce le seul filtre applicable au CRM avec les trois vrais zéros', () => {
    const { rerender } = render(<ScorecardStrip data={base} crmOpen={clear} />);
    expect(crm().getByText('Tous les acteurs · Seul le filtre prestataires s’applique ici.')).toBeVisible();
    expect(crm().getByRole('status')).toHaveTextContent('Aucune intervention à traiter');
    expect(crm().getAllByText('0')).toHaveLength(3);
    expect(crm().getByRole('link', { name: 'Voir le suivi CRM' })).toHaveAttribute('href', '/crm');
    rerender(<ScorecardStrip data={base} crmOpen={clear} providerOnly />);
    expect(crm().getByText(/Avec prestataire uniquement · Les autres filtres/)).toBeVisible();
    expect(crm().queryByText(/Tous les acteurs/)).not.toBeInTheDocument();
  });

  it('ne présente aucune valeur CRM inventée pendant le chargement ou après un échec', () => {
    const retry = jest.fn();
    const { rerender } = render(<ScorecardStrip data={base} crmPending />);
    expect(screen.getByText('359')).toBeVisible();
    expect(crm().getByRole('status')).toHaveTextContent('Chargement…');
    expect(crm().queryByText('0')).not.toBeInTheDocument();
    rerender(<ScorecardStrip data={base} onRetryCrm={retry} />);
    expect(crm().getByRole('status')).toHaveTextContent('Indisponible');
    expect(crm().queryByText('0')).not.toBeInTheDocument();
    fireEvent.click(crm().getByRole('button', { name: 'Réessayer' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
