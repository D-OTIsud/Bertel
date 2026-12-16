import type { Issue } from '../editor-validation';

interface IssuesRailProps {
  items: Issue[];
  onGoToSection: (num: string) => void;
  onGoToIssue?: (issue: Issue) => void;
}

export function IssuesRail({ items, onGoToSection, onGoToIssue }: IssuesRailProps) {
  return (
    <div className="card">
      <h3>
        À corriger <span className="small-act">{items.length} ›</span>
      </h3>
      {items.length === 0 ? (
        <p className="rail-empty">Aucun point bloquant détecté.</p>
      ) : (
        items.map((item) => (
          <button
            type="button"
            key={`${item.section}-${item.message}`}
            className="issue"
            onClick={() => onGoToIssue ? onGoToIssue(item) : onGoToSection(item.section)}
          >
            <span className={`issue__dot ${item.tone}`} />
            <span className="issue__body">
              <strong>Section {item.section}</strong>
              <small>{item.message}</small>
            </span>
            <span className="issue__go">Aller ›</span>
          </button>
        ))
      )}
    </div>
  );
}
