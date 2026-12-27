import type { Issue } from '../editor-validation';
import { groupIssuesBySection } from '../save-issues';

interface IssuesRailProps {
  items: Issue[];
  onGoToSection: (num: string) => void;
  onGoToIssue?: (issue: Issue) => void;
  /** num → libellé de section (« 02 · Localisation ») ; sans lui, seul le numéro est affiché. */
  sectionLabels?: Record<string, string>;
  /** Sections à compléter sans message : le panneau les nomme aussi. */
  todoSections?: string[];
  /** La fiche est déjà publiée : les points restants sont « à corriger », pas « avant publication ». */
  published?: boolean;
}

function sectionHeading(num: string, label: string): string {
  return label || `Rubrique ${num}`;
}

/**
 * Diagnostic du rail bureau : les vrais blocages de publication (tone `req`) sont
 * séparés des conseils (tone `warn`), chacun regroupé par section. Le compteur
 * affiché est celui des seuls blocages, identique à l'en-tête et à la modale.
 */
export function IssuesRail({ items, onGoToSection, onGoToIssue, sectionLabels = {}, todoSections = [], published = false }: IssuesRailProps) {
  const blockers = items.filter((item) => item.tone === 'req');
  const advice = items.filter((item) => item.tone !== 'req');
  const blockerGroups = groupIssuesBySection(blockers, sectionLabels);
  const adviceGroups = groupIssuesBySection(advice, sectionLabels);

  function renderGroups(groups: ReturnType<typeof groupIssuesBySection>, dot: 'req' | 'warn', level: 'h4' | 'h5') {
    const Heading = level;
    return groups.map((group) => (
      <section key={group.num} className="issues-rail__group" aria-label={sectionHeading(group.num, group.label)}>
        <Heading className="issues-rail__section">{sectionHeading(group.num, group.label)}</Heading>
        {group.issues.map((item, idx) => (
          <button
            type="button"
            key={`${group.num}-${item.message}-${idx}`}
            className="issue"
            onClick={() => (onGoToIssue ? onGoToIssue(item) : onGoToSection(item.section))}
          >
            <span className={`issue__dot ${dot}`} aria-hidden="true" />
            <span className="issue__body">
              <small>{item.message}</small>
            </span>{' '}
            <span className="issue__go">
              Aller
              <span className="sr-only"> à {group.label || `la section ${group.num}`}</span>
              <span aria-hidden="true"> ›</span>
            </span>
          </button>
        ))}
      </section>
    ));
  }

  return (
    <div className="card issues-rail">
      <h3>
        {published ? 'À corriger' : 'À corriger avant publication'} <span className="issues-rail__count">{blockers.length}</span>
      </h3>
      {blockers.length === 0 ? (
        <p className="rail-empty">{published ? 'Aucun point à corriger.' : 'Aucun blocage avant publication.'}</p>
      ) : (
        renderGroups(blockerGroups, 'req', 'h4')
      )}
      {advice.length > 0 && (
        <div className="issues-rail__advice">
          <h4 className="issues-rail__advice-head">
            Conseils <span className="issues-rail__count is-soft">{advice.length}</span>
          </h4>
          {renderGroups(adviceGroups, 'warn', 'h5')}
        </div>
      )}
      {todoSections.length > 0 && (
        <div className="issues-rail__advice">
          <h4 className="issues-rail__advice-head">
            Aussi à compléter <span className="issues-rail__count is-soft">{todoSections.length}</span>
          </h4>
          {todoSections.map((num) => (
            <button type="button" key={num} className="issue" onClick={() => onGoToSection(num)}>
              <span className="issue__dot warn" aria-hidden="true" />
              <span className="issue__body">
                <small>{sectionHeading(num, sectionLabels[num] ?? '')}</small>
              </span>{' '}
              <span className="issue__go">
                Aller<span aria-hidden="true"> ›</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
