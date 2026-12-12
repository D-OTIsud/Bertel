import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ObjectEditPage } from './ObjectEditPage';
import type { ObjectEditorState } from './useObjectEditorState';
import type { ObjectWorkspaceResource } from '../../services/object-workspace';
import type { SectionCompletion } from './editor-completion';
import type { EssentialCompletion } from './editor-essential-completion';
import type { EditorNavSectionState } from './shell/EditorNav';
import type { EditorMode } from './shell/EditorTopbar';
import { fullModulesFixture } from './sections/section-fixture.test-utils';

const mockRefetch = jest.fn();
const mockEvaluateEssentialCompletion = jest.fn();
let mockSectionCompletions: SectionCompletion[];
let mockCompletionModel: { isV4: boolean; asOf: string | undefined };
let mockQuery: { data?: ObjectWorkspaceResource; isError: boolean; error?: Error; refetch: typeof mockRefetch; isFetching: boolean };

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../../hooks/useExplorerQueries', () => ({
  useObjectWorkspaceQuery: () => mockQuery,
  usePublishObjectWorkspaceMutation: () => ({}),
  useSetObjectStatusMutation: () => ({}),
  useObjectVersionsQuery: () => ({ data: [] }),
  useRestoreObjectVersionMutation: () => ({}),
}));
jest.mock('../../store/ui-store', () => ({ useUiStore: () => jest.fn() }));
jest.mock('../../store/session-store', () => ({
  useSessionStore: Object.assign(
    (selector: (state: { langPrefs: string[]; userId: null }) => unknown) => selector({ langPrefs: ['fr'], userId: null }),
    { getState: () => ({ langPrefs: ['fr'], userId: null }), subscribe: () => () => {} },
  ),
}));
jest.mock('../../hooks/useToast', () => ({ useToast: () => jest.fn() }));
jest.mock('../../hooks/useVisitorCompletionModel', () => ({ useVisitorCompletionModel: () => mockCompletionModel }));
jest.mock('./useUnsavedDraftGuard', () => ({ useUnsavedDraftGuard: () => ({ confirmLeave: jest.fn() }) }));
jest.mock('./useEditorSave', () => ({ useEditorSave: () => ({ save: jest.fn(), saving: false }) }));
jest.mock('./presence/useEditorPresence', () => ({
  useEditorPresence: () => ({ roster: [], peersBySection: {} }),
}));
jest.mock('./editor-completion', () => ({
  computeSectionCompletions: () => mockSectionCompletions,
  computeOverallCompletion: () => ({}),
  computeNavHint: (num: string) => num === '06' ? 'Accès à renseigner' : '',
}));
jest.mock('./editor-essential-completion', () => ({
  evaluateEssentialCompletion: (...args: unknown[]) => mockEvaluateEssentialCompletion(...args),
}));
jest.mock('./editor-validation', () => ({ validateForPublication: () => ({ blockers: [], warnings: [] }) }));
jest.mock('./section-config', () => ({ makeSections: () => [] }));
jest.mock('./sections/section-registry', () => ({
  MODE_ESSENTIAL: new Set(),
  getRegisteredSections: () => [{
    num: '01',
    Component: ({ editor, folded }: { editor: ObjectEditorState; folded: boolean }) => {
      const { Fs } = jest.requireActual<typeof import('./primitives/Fs')>('./primitives/Fs');
      return (
        <Fs num="01" title="Identité et catégorie" folded={folded}>
          <h3>Détail du nom</h3>
          <input
            aria-label="Nom commercial"
            value={editor.draft.generalInfo.name}
            onChange={(event) => editor.patchModule('generalInfo', { name: event.target.value })}
          />
        </Fs>
      );
    },
  }],
}));
jest.mock('./shell/EditorTopbar', () => ({
  EditorTopbar: ({ onModeChange }: { onModeChange: (mode: EditorMode) => void }) => (
    <button type="button" onClick={() => onModeChange('rapide')}>Rapide</button>
  ),
}));
jest.mock('./shell/EditorNav', () => ({
  EditorNav: ({ sectionState }: { sectionState: Record<string, EditorNavSectionState> }) => {
    const access = sectionState['06'];
    return access ? <output aria-label="Section 06" data-status={access.status}>{access.hint}</output> : null;
  },
}));
jest.mock('./shell/EditorRail', () => ({
  EditorRail: ({
    essentialCompletion,
    sectionNums,
    onGoToEssentialSection,
  }: { essentialCompletion?: EssentialCompletion; sectionNums: string[]; onGoToEssentialSection: (num: string) => void }) => {
    const { EssentialCompletionCard } = jest.requireActual<typeof import('./widgets/EssentialCompletionCard')>(
      './widgets/EssentialCompletionCard',
    );
    return essentialCompletion
      ? <EssentialCompletionCard completion={essentialCompletion} sectionNums={sectionNums} onGoToSection={onGoToEssentialSection} />
      : null;
  },
}));
jest.mock('./widgets/BlockersModal', () => ({ BlockersModal: () => null }));
jest.mock('./widgets/VersionHistoryModal', () => ({ VersionHistoryModal: () => null }));
jest.mock('./widgets/ImportExportModal', () => ({ ImportExportModal: () => null }));
jest.mock('./widgets/PeerSavedBanner', () => ({ PeerSavedBanner: () => null }));

const resource = {
  id: 'HOTRUN1',
  name: 'Nom enregistré',
  type: 'HOT',
  permissions: { generalInfo: { canDirectWrite: true }, publication: { canDirectWrite: true } },
  modules: {
    generalInfo: { name: 'Nom enregistré', status: 'draft', commercialVisibility: 'full' },
    publication: { status: 'draft' },
    syncIdentifiers: { origins: [] },
    providerFollowUp: { notes: [] },
  },
} as unknown as ObjectWorkspaceResource;

beforeEach(() => {
  mockRefetch.mockReset();
  mockEvaluateEssentialCompletion.mockReset();
  mockSectionCompletions = [];
  mockCompletionModel = { isV4: false, asOf: undefined };
  mockQuery = { data: resource, isError: false, refetch: mockRefetch, isFetching: false };
});

it('keeps the existing PNA access hint only while v3 is shown', () => {
  const modules = fullModulesFixture();
  mockQuery = { ...mockQuery, data: { ...resource, type: 'PNA', modules } };
  mockSectionCompletions = [{ num: '06', label: 'Visite & médiation', pct: 0, stat: 'warn' }];
  mockEvaluateEssentialCompletion.mockReturnValue({
    score: 100, applicable: 4, complete: 4, criteria: [], enrichments: [],
  } satisfies EssentialCompletion);
  const client = new QueryClient();
  const page = () => <QueryClientProvider client={client}><ObjectEditPage objectId="HOTRUN1" /></QueryClientProvider>;
  const { rerender } = render(page());
  expect(screen.getByText('Accès à renseigner')).toHaveAttribute('data-status', 'warn');

  mockCompletionModel = { isV4: true, asOf: '2026-12-10' };
  rerender(page());
  expect(screen.queryByText('Accès à renseigner')).not.toBeInTheDocument();
  expect(screen.getByRole('status', { name: 'Section 06' })).toBeEmptyDOMElement();
  expect(screen.getByRole('status', { name: 'Section 06' })).toHaveAttribute('data-status', 'quiet');
});

it('gates v4 on the server date and focuses a missing criterion in full and quick modes', async () => {
  const user = userEvent.setup();
  const scrollDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: jest.fn() });
  try {
    mockCompletionModel = { isV4: true, asOf: undefined };
    mockEvaluateEssentialCompletion.mockImplementation((draft) => {
      const completed = Boolean(draft.generalInfo.name);
      return {
        score: completed ? 100 : 0,
        complete: completed ? 1 : 0,
        applicable: 1,
        criteria: [{ code: 'identity', label: 'Identité et catégorie', section: '01', status: completed ? 'complete' : 'missing' }],
        enrichments: [],
      } satisfies EssentialCompletion;
    });
    const client = new QueryClient();
    const page = () => <QueryClientProvider client={client}><ObjectEditPage objectId="HOTRUN1" /></QueryClientProvider>;
    const { rerender } = render(page());
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(mockEvaluateEssentialCompletion).not.toHaveBeenCalled();

    mockCompletionModel = { isV4: true, asOf: '2026-12-10' };
    rerender(page());
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '100');
    expect(mockEvaluateEssentialCompletion).toHaveBeenLastCalledWith(expect.anything(), 'HOT', { asOf: '2026-12-10' });
    fireEvent.change(screen.getByLabelText('Nom commercial'), { target: { value: '' } });
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '0');

    for (const quickMode of [false, true]) {
      if (quickMode) {
        await user.click(screen.getByRole('button', { name: 'Rapide' }));
        expect(screen.queryByLabelText('Nom commercial')).not.toBeInTheDocument();
      }
      const criterion = screen.getByRole('button', { name: /À compléter.*Identité et catégorie/ });
      criterion.focus();
      if (quickMode) {
        const query = window.matchMedia('(prefers-reduced-motion: reduce)');
        jest.mocked(window.matchMedia).mockReturnValueOnce({ ...query, matches: true });
      }
      await user.keyboard('{Enter}');
      expect(HTMLElement.prototype.scrollIntoView).toHaveBeenLastCalledWith({
        block: 'start', behavior: quickMode ? 'instant' : 'smooth',
      });
      const title = screen.getByRole('heading', { level: 2, name: 'Identité et catégorie' });
      expect(title).toHaveFocus();
      expect(title).toHaveAttribute('tabindex', '-1');
      await user.tab();
      expect(screen.getByLabelText('Nom commercial')).toHaveFocus();
      expect(screen.getByLabelText('Nom commercial')).toHaveValue('');
    }
  } finally {
    if (scrollDescriptor) {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollDescriptor);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  }
});

it('preserves the unsaved draft while a failed permissions refresh pauses editor interaction', () => {
  const client = new QueryClient();
  const page = () => <QueryClientProvider client={client}><ObjectEditPage objectId="HOTRUN1" /></QueryClientProvider>;
  const { rerender } = render(page());
  fireEvent.change(screen.getByLabelText('Nom commercial'), { target: { value: 'Modification non enregistrée' } });

  mockQuery = { ...mockQuery, isError: true, error: new Error('Vos droits n’ont pas pu être vérifiés.') };
  rerender(page());

  expect(screen.getByRole('alert')).toHaveTextContent('Vos droits n’ont pas pu être vérifiés.');
  const draftInput = screen.getByLabelText('Nom commercial');
  expect(draftInput).toHaveValue('Modification non enregistrée');
  expect(draftInput.closest('[inert]')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(mockRefetch).toHaveBeenCalledTimes(1);

  mockQuery = { ...mockQuery, isError: false, error: undefined };
  rerender(page());

  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Nom commercial')).toHaveValue('Modification non enregistrée');
  expect(screen.getByLabelText('Nom commercial').closest('[inert]')).toBeNull();
});

it('blocks initial editor loading when permissions have never been verified', () => {
  mockQuery = { ...mockQuery, data: undefined, isError: true, error: new Error('Vos droits n’ont pas pu être vérifiés.') };
  render(<ObjectEditPage objectId="HOTRUN1" />);

  expect(screen.getByRole('alert')).toHaveTextContent('Vos droits n’ont pas pu être vérifiés.');
  expect(screen.queryByLabelText('Nom commercial')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});
