import type { EditorNavStatus } from '../shell/EditorNav';
import { SECTION_STATE_LABEL } from '../section-state';

export interface CompletionRingSection {
  label: string;
  pct: number | null;
  stat: EditorNavStatus;
}

interface CompletionRingProps {
  overall: number;
  sections: CompletionRingSection[];
  /** Publiable = aucun bloquant de validation. Découplé du % (richesse). Optionnel (rétro-compat). */
  publishable?: boolean;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function CompletionRing({ overall, sections, publishable }: CompletionRingProps) {
  const percent = clampPct(overall);
  const radius = 56;
  const circumference = 2 * Math.PI * radius;

  return (
    <div className="card completion-card">
      {/* « Voir détails › » était un faux lien inerte : retiré, le détail est déjà listé ci-dessous. */}
      <h3>Remplissage</h3>
      <div className="edit-nav__ring" role="img" aria-label={`Remplissage : ${percent} % des informations renseignées`}>
        <svg width="148" height="148" viewBox="0 0 148 148" aria-hidden="true" focusable="false">
          <circle cx="74" cy="74" r={radius} fill="none" stroke="rgba(24,49,59,0.08)" strokeWidth="10" />
          <circle
            cx="74"
            cy="74"
            r={radius}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={`${(circumference * percent) / 100} ${circumference}`}
          />
        </svg>
        <div className="edit-nav__ring__center">
          <div className="num">
            {percent}
            <small>%</small>
          </div>
        </div>
      </div>
      {/* La légende passe sous l'anneau : elle n'est plus jamais recouverte par le trait. */}
      <p className="edit-nav__ring__legend" aria-hidden="true">informations renseignées</p>
      {publishable !== undefined && (
        <div className="completion-card__row completion-card__publish">
          <span className={`edit-nav__dot ${publishable ? 'ok' : 'warn'}`} />
          <span className="completion-card__label">
            {publishable ? 'Publiable' : 'Publication bloquée'}
          </span>
        </div>
      )}
      <div className="completion-card__list">
        {sections.map((section) => (
          <div key={section.label} className="completion-card__row">
            <span className={`edit-nav__dot ${section.stat}`} />
            <span className="completion-card__label">
              {section.label}
              {/* La pastille de couleur, dite en mots (« Facultatif » et « Non applicable » restent muets). */}
              {section.stat !== 'quiet' && section.stat !== 'na' && (
                <span className="sr-only"> {SECTION_STATE_LABEL[section.stat].toLowerCase()}</span>
              )}
            </span>
            {section.stat !== 'quiet' && (
              <span className="pill-mini">{section.pct === null ? 'Non applicable' : clampPct(section.pct) + '%'}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
