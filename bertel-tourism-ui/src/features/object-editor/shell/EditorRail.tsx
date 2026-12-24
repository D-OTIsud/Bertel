import type { SectionCompletion } from '../editor-completion';
import type { EssentialCompletion } from '../editor-essential-completion';
import type { Issue } from '../editor-validation';
import { CompletionRing } from '../widgets/CompletionRing';
import { EssentialCompletionCard } from '../widgets/EssentialCompletionCard';
import { HistoryRail, type HistoryRailItem } from '../widgets/HistoryRail';
import { IssuesRail } from '../widgets/IssuesRail';
import { PresenceRail } from '../widgets/PresenceRail';
import { StatusChip } from '../widgets/StatusChip';

interface EditorRailProps {
  objectId: string;
  status: string;
  overallCompletion: number;
  essentialCompletion?: EssentialCompletion;
  sectionNums?: readonly string[];
  publishable: boolean;
  sections: SectionCompletion[];
  issues: Issue[];
  /** num → libellé, pour regrouper le diagnostic par section nommée. */
  sectionLabels?: Record<string, string>;
  historyItems: HistoryRailItem[];
  onGoToSection: (num: string) => void;
  onGoToIssue?: (issue: Issue) => void;
  onGoToEssentialSection?: (num: string) => void;
}

/**
 * Ordre validé : 1. Publication (statut réel + publiable / n blocages),
 * 2. À corriger avant publication (blocages puis conseils, par section),
 * 3. Remplissage. La publiabilité n'est plus mêlée aux lignes de remplissage.
 */
export function EditorRail({
  objectId,
  status,
  overallCompletion,
  essentialCompletion,
  sectionNums = [],
  publishable,
  sections,
  issues,
  sectionLabels,
  historyItems,
  onGoToSection,
  onGoToIssue,
  onGoToEssentialSection = onGoToSection,
}: EditorRailProps) {
  const blockerCount = issues.filter((issue) => issue.tone === 'req').length;
  return (
    <aside className="edit-side" aria-labelledby="editor-rail-title">
      <h2 id="editor-rail-title" className="sr-only">Suivi de la fiche</h2>
      <StatusChip status={status} blockerCount={publishable ? 0 : blockerCount} />
      <IssuesRail items={issues} sectionLabels={sectionLabels} onGoToSection={onGoToSection} onGoToIssue={onGoToIssue} />
      {essentialCompletion ? (
        <EssentialCompletionCard
          key={objectId}
          completion={essentialCompletion}
          sectionNums={sectionNums}
          onGoToSection={onGoToEssentialSection}
        />
      ) : (
        <CompletionRing overall={overallCompletion} sections={sections.slice(0, 8)} />
      )}
      <PresenceRail objectId={objectId} />
      <HistoryRail items={historyItems} />
    </aside>
  );
}
