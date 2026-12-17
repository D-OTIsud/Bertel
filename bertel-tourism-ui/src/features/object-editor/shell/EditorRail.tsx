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
  historyItems: HistoryRailItem[];
  onGoToSection: (num: string) => void;
  onGoToIssue?: (issue: Issue) => void;
  onGoToEssentialSection?: (num: string) => void;
}

export function EditorRail({
  objectId,
  status,
  overallCompletion,
  essentialCompletion,
  sectionNums = [],
  publishable,
  sections,
  issues,
  historyItems,
  onGoToSection,
  onGoToIssue,
  onGoToEssentialSection = onGoToSection,
}: EditorRailProps) {
  return (
    <aside className="edit-side" aria-labelledby="editor-rail-title">
      <h2 id="editor-rail-title" className="sr-only">Suivi de la fiche</h2>
      <StatusChip status={status} />
      {essentialCompletion ? (
        <EssentialCompletionCard
          key={objectId}
          completion={essentialCompletion}
          sectionNums={sectionNums}
          onGoToSection={onGoToEssentialSection}
        />
      ) : (
        <CompletionRing overall={overallCompletion} publishable={publishable} sections={sections.slice(0, 8)} />
      )}
      <IssuesRail items={issues} onGoToSection={onGoToSection} onGoToIssue={onGoToIssue} />
      <PresenceRail objectId={objectId} />
      <HistoryRail items={historyItems} />
    </aside>
  );
}
