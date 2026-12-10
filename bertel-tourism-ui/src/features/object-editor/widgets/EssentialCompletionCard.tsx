import { useId, type CSSProperties } from 'react';
import type { EssentialCompletion, EssentialCriterionStatus } from '../editor-essential-completion';

interface EssentialCompletionCardProps {
  completion: EssentialCompletion;
  sectionNums: readonly string[];
  onGoToSection: (num: string) => void;
}

const CRITERION_STATUS: Record<EssentialCriterionStatus, string> = {
  complete: 'Renseigné',
  missing: 'À compléter',
  not_applicable: 'Non requis',
  unavailable: 'Indisponible',
};

export function EssentialCompletionCard({ completion, sectionNums, onGoToSection }: EssentialCompletionCardProps) {
  const titleId = useId();
  const { score, criteria, complete, applicable, enrichments } = completion;
  const firstMissing = criteria.find(({ status }) => status === 'missing');
  const count = `${complete} sur ${applicable} critères`;
  const enrichmentCount = enrichments.length;
  const progressSegments: CSSProperties | undefined = applicable > 1
    ? ({ '--essential-segments': applicable } as CSSProperties)
    : undefined;

  return (
    <section className="card essential-completion" aria-labelledby={titleId}>
      <h4 id={titleId}>Remplissage essentiel</h4>
      {score === null ? (
        <p className="essential-completion__unavailable" role="status">Remplissage indisponible</p>
      ) : (
        <>
          <div className="essential-completion__score" aria-hidden="true">
            <span className="essential-completion__percent">{score}<small> %</small></span>
            <span className="essential-completion__count">{count}</span>
          </div>
          <div className="essential-completion__track" style={progressSegments} data-segmented={progressSegments ? '' : undefined}>
            <progress
              aria-labelledby={titleId}
              aria-valuetext={`${score} %, ${count}`}
              max={100}
              value={score}
            />
          </div>
        </>
      )}
      {firstMissing && (
        sectionNums.includes(firstMissing.section) ? (
          <button type="button" className="essential-completion__missing" onClick={() => onGoToSection(firstMissing.section)}>
            <span>À compléter</span>
            <strong>{firstMissing.label}</strong>
          </button>
        ) : (
          <div className="essential-completion__missing">
            <span>À compléter</span>
            <strong>{firstMissing.label}</strong>
          </div>
        )
      )}
      <details className="essential-completion__details">
        <summary>
          <span>Voir le détail</span>
          {enrichmentCount > 0 && (
            <span className="essential-completion__extra-count">
              {enrichmentCount} {enrichmentCount === 1 ? 'ajout facultatif' : 'ajouts facultatifs'}
            </span>
          )}
        </summary>
        <ul className="essential-completion__criteria">
          {criteria.map((criterion) => (
            <li key={criterion.code} data-status={criterion.status}>
              {criterion.status === 'missing' && sectionNums.includes(criterion.section) ? (
                <button type="button" onClick={() => onGoToSection(criterion.section)}>
                  {criterion.label}<span>À compléter</span>
                </button>
              ) : (
                <div>
                  {criterion.label}
                  <span className={criterion.status === 'complete' ? 'sr-only' : undefined}>
                    {CRITERION_STATUS[criterion.status]}
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
        {enrichmentCount > 0 && (
          <div className="essential-completion__extras">
            <h5>Compléments facultatifs</h5>
            <ul>{enrichments.map((entry) => <li key={entry}>{entry}</li>)}</ul>
          </div>
        )}
      </details>
    </section>
  );
}
