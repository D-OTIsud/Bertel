"use client";

import { useId } from 'react';
import Link from 'next/link';
import { Bell, CheckCircle2, MinusCircle } from 'lucide-react';
import type { DashboardScorecards, DashboardCrmOpen } from '../../types/dashboard';

interface Props {
  data: DashboardScorecards;
  crmOpen?: DashboardCrmOpen;
  crmPending?: boolean;
  onRetryCrm?: () => void;
  providerOnly?: boolean;
  /** Les fiches comptées par les chiffres, par exemple « Fiches publiées et brouillons ». */
  scope?: string;
}

const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 20 });

function RegistrationTrend({ count, change, scope }: { count: number; change: number | null; scope?: string }) {
  return (
    <p className="summary-stat__sub">
      {scope && <span>{scope}</span>}
      <strong>+{nf.format(count)} sur les 30 derniers jours</strong>
      {change != null && (
        <span>{change < 0 ? '−' : '+'}{nf.format(Math.abs(change))} % par rapport aux 30 jours précédents</span>
      )}
    </p>
  );
}

function AverageCompletion({ data, scope }: Pick<Props, 'data' | 'scope'>) {
  // The aggregate is the server's mean, not a count of complete objects.
  // Per-type data can cover only a subset, so it cannot supply the missing share.
  return (
    <article className="summary-stat" aria-live="polite" aria-atomic="true">
      <h2 className="summary-stat__label">Remplissage moyen des champs essentiels</h2>
      {data.total === 0 ? (
        <p className="summary-stat__sub">Aucun relevé sur cette période.</p>
      ) : (
        <>
          {data.avg_completeness == null
            ? <strong>Indisponible</strong>
            : <strong className="summary-stat__value">{nf.format(data.avg_completeness)} %</strong>}
          {scope && <p className="summary-stat__sub">{scope}</p>}
        </>
      )}
    </article>
  );
}

function CrmSummary({ crmOpen, crmPending, onRetryCrm, providerOnly }: Omit<Props, 'data' | 'scope'>) {
  const titleId = useId();
  // Only recent requests and open tasks drive the alert. Older and undated
  // requests remain visible separately and must not trigger an all-clear.
  const due = crmOpen ? crmOpen.recent_interactions + crmOpen.open_tasks : null;
  const attention = due !== null && due > 0;
  const clear = due === 0 && crmOpen?.backlog_interactions === 0;
  const Icon = attention ? Bell : clear ? CheckCircle2 : MinusCircle;

  return (
    <aside className={`summary-attn summary-attn--${attention ? 'due' : clear ? 'ok' : 'neutral'}`} aria-labelledby={titleId}>
      <div>
        <h2 id={titleId}>Suivi CRM</h2>
        <p className="summary-attn__scope">{providerOnly
          ? 'Avec prestataire uniquement · Les autres filtres ne s’appliquent pas ici.'
          : 'Tous les acteurs · Seul le filtre prestataires s’applique ici.'}</p>
        <p className="summary-attn__status" role="status">
          <Icon aria-hidden="true" size={16} />
          {due === null ? (crmPending ? 'Chargement…' : 'Indisponible')
            : attention ? <span><strong>{nf.format(due)}</strong> {due === 1 ? 'élément à traiter' : 'éléments à traiter'}</span>
            : clear ? 'Aucune intervention à traiter' : 'Aucune demande récente ni tâche à faire'}
        </p>
        {crmOpen && (
          <dl className="summary-attn__details">
            <div><dt>Demandes de moins de 90 jours</dt><dd>{nf.format(crmOpen.recent_interactions)}</dd></div>
            <div><dt>Tâches à faire</dt><dd>{nf.format(crmOpen.open_tasks)}</dd></div>
            <div><dt>Demandes plus anciennes ou sans date</dt><dd>{nf.format(crmOpen.backlog_interactions)}</dd></div>
          </dl>
        )}
      </div>
      <div className="summary-attn__actions">
        {onRetryCrm && <button className="summary-attn__cta" type="button" onClick={onRetryCrm}>Réessayer</button>}
        {/* Explicit tab order keeps the link reachable under WebKit's default keyboard settings. */}
        <Link href="/crm" className="summary-attn__cta" tabIndex={0}>
          {attention ? 'Ouvrir le suivi CRM' : 'Voir le suivi CRM'}
        </Link>
      </div>
    </aside>
  );
}

export function ScorecardStrip({ data, scope, ...crm }: Props) {
  return (
    <section className="dashboard-summary" aria-label="Résumé du tableau de bord">
      <div className="summary-stats">
        <article className="summary-stat">
          <h2 className="summary-stat__label">Inscrits SIT</h2>
          <strong className="summary-stat__value">{nf.format(data.total)}</strong>
          {/* One paragraph: the three stats share label, value and detail rows. */}
          <RegistrationTrend count={data.delta_30d} change={data.delta_pct} scope={scope} />
        </article>
        <AverageCompletion data={data} scope={scope} />
        <article className="summary-stat">
          <h2 className="summary-stat__label">Classés / labellisés</h2>
          <strong className="summary-stat__value">{nf.format(data.distinctions)}</strong>
          <p className="summary-stat__sub">{nf.format(data.distinctions_pct)} % {scope ? `des ${scope.charAt(0).toLowerCase()}${scope.slice(1)}` : 'du corpus'}</p>
        </article>
      </div>
      <CrmSummary {...crm} />
    </section>
  );
}
