import type { SectionCompletion } from '../editor-completion';
import type { EditorNavStatus } from './EditorNav';
import type { EssentialCompletion } from '../editor-essential-completion';
import type { Issue } from '../editor-validation';
import { CompletionRing } from '../widgets/CompletionRing';
import { EssentialCompletionCard } from '../widgets/EssentialCompletionCard';
import { HistoryRail, type HistoryRailItem } from '../widgets/HistoryRail';
import { IssuesRail } from '../widgets/IssuesRail';
import { PresenceRail } from '../widgets/PresenceRail';

interface EditorRailProps {
  objectId: string;
  status: string;
  overallCompletion: number;
  essentialCompletion?: EssentialCompletion;
  sectionNums?: readonly string[];
  /** Chaque ligne porte l’état affiché par le menu et l’en-tête. */
  sections: (Omit<SectionCompletion, 'stat'> & { stat: EditorNavStatus })[];
  issues: Issue[];
  todoSections?: string[];
  /** num → libellé, pour regrouper le diagnostic par section nommée. */
  sectionLabels?: Record<string, string>;
  historyItems: HistoryRailItem[];
  onGoToSection: (num: string) => void;
  onGoToIssue?: (issue: Issue) => void;
  onGoToEssentialSection?: (num: string) => void;
}

/**
 * 1. À corriger avant publication (blocages puis conseils, par section), 2. Remplissage.
 * L'état de publication et le compteur sont dits une seule fois, dans l'en-tête (audit 3.5).
 */
export function EditorRail({
  objectId,
  status,
  overallCompletion,
  essentialCompletion,
  sectionNums = [],
  sections,
  issues,
  todoSections,
  sectionLabels,
  historyItems,
  onGoToSection,
  onGoToIssue,
  onGoToEssentialSection = onGoToSection,
}: EditorRailProps) {
  return (
    <aside className="edit-side" aria-labelledby="editor-rail-title">
      <h2 id="editor-rail-title" className="sr-only">Suivi de la fiche</h2>
      <IssuesRail items={issues} todoSections={todoSections} sectionLabels={sectionLabels} published={status === 'published'} onGoToSection={onGoToSection} onGoToIssue={onGoToIssue} />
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
