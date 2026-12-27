'use client';

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { EditorLeaveDialog, useEditorReturn } from './EditorReturn';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useUiStore } from '../../store/ui-store';
import { counterScope, excludesCounter } from '../../hooks/counter-read';
import { useSessionStore } from '../../store/session-store';
import { sessionQueryScopeKey } from '../../app/session-query-cache';
import { useCreationAnnouncement, useCreationNotice } from './create/creation-notice';
import { useToast } from '../../hooks/useToast';
import { useVisitorCompletionModel } from '../../hooks/useVisitorCompletionModel';
import { isStatusChangedElsewhere, STATUS_ACTION_CONFIRM } from './sections/status-actions';
import { loadObjectWorkspace, useObjectWorkspaceQuery, usePublishObjectWorkspaceMutation, useSetObjectStatusMutation, useObjectVersionsQuery, useRestoreObjectVersionMutation } from '../../hooks/useExplorerQueries';
import type { ObjectWorkspaceResource, WorkspaceModuleId } from '../../services/object-workspace';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import { getArchetypeMeta, type ArchetypeCode, type ArchetypeMeta, TYPE_LABEL } from './archetypes';
import { useObjectEditorState } from './useObjectEditorState';
import { LoiMeetingSummary } from './sections/blocks/LoiMeetingSummary';
import { useUnsavedDraftGuard } from './useUnsavedDraftGuard';
import { usePrinting } from './primitives/usePrinting';
import { useEditorSave } from './useEditorSave';
import { makeSections, type SectionItem } from './section-config';
import { getDirtySections, MODULE_KEY_MAP } from './editor-state';
import {
  computeNavHint,
  computeOverallCompletion,
  computeUnstaffedCounterDisplay,
  computeSectionCompletions,
  type SectionCompletion,
} from './editor-completion';
import { evaluateEssentialCompletion } from './editor-essential-completion';
import { visitScope } from './section-applicability';
import { validateForPublication, type Issue } from './editor-validation';
import { SectionStateContext } from './section-state';
import { focusCorrection } from './correction-focus';
import { moduleSectionNums, saveResultToIssues, publishErrorToIssue } from './save-issues';
import { SectionDisclosureContext, useSectionDisclosure } from './section-disclosure';
import { moderationVisit } from '../moderation/moderation-visit';
import { rubricLabel } from '../moderation/moderation-queue';
import { BlockersModal } from './widgets/BlockersModal';
import { VersionHistoryModal } from './widgets/VersionHistoryModal';
import { ImportExportModal } from './widgets/ImportExportModal';
import {
  serializeObjectJson,
  serializeObjectCsv,
  parseImportedObjectJson,
  stripCatalogOptions,
  restoreCatalogOptions,
  type ObjectIoMeta,
} from './io/object-io-serialize';
import { downloadTextFile, readFileText, triggerPrint } from './io/object-io-effects';
import { getRegisteredSections, MODE_ESSENTIAL } from './sections/section-registry';
import { EditorTopbar, type EditorMode, type EditorActionFeedback } from './shell/EditorTopbar';
import { EditorNav, type EditorNavSectionState } from './shell/EditorNav';
import { EditorRail } from './shell/EditorRail';
import { useEditorPresence } from './presence/useEditorPresence';
import { SectionPresenceBadge } from './widgets/SectionPresenceBadge';
import { PeerSavedBanner } from './widgets/PeerSavedBanner';
import { ConfirmDialog } from './primitives';
import { EditorModalContext } from './primitives/EditorModal';
import { buildEditorTools, archiveTargetStatus, type EditorToolKey } from './shell/editor-tools';
import type { HistoryRailItem } from './widgets/HistoryRail';
import { useEditorScrollSpy } from './useEditorScrollSpy';
import { useKeepActiveFieldVisible } from './useKeepActiveFieldVisible';
import './object-editor.css';
import './editor-print.css';
import { strictErrorMessage } from '../../lib/strict-error-message';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const STATUS_CHANGED_ELSEWHERE = 'Le statut de la fiche a changé ailleurs. Rechargez-la avant d’agir.';

function focusSectionTitle(num: string): void {
  document.getElementById(`section-${num}`)?.querySelector<HTMLElement>('[data-section-title]')?.focus({ preventScroll: true });
}

/** Compare editable content, not a refreshed catalog or the gallery CAS/read token. */
function changedSinceSave(
  sent: ObjectWorkspaceModules,
  current: ObjectWorkspaceModules,
  nonApplicableModules: readonly WorkspaceModuleId[] = [],
): boolean {
  const content = (modules: ObjectWorkspaceModules): ObjectWorkspaceModules => {
    const clean = stripCatalogOptions(modules);
    return clean.media ? { ...clean, media: { ...clean.media, galleryWriteBaseline: undefined } } : clean;
  };
  return Object.values(getDirtySections({
    objectId: '', baseline: content(sent), draft: content(current),
  }, nonApplicableModules)).some(Boolean);
}

/** « Enregistré » / « Publié » restent 1,2 s à l’écran : le délai part de l’image qui les affiche.
 *  Lancé dès le changement d’état, il s’écoulait pendant le rendu de l’éditeur. */
function useClearSuccessAfterDisplay(feedback: EditorActionFeedback, setFeedback: (value: EditorActionFeedback) => void) {
  useEffect(() => {
    if (feedback !== 'success') return;
    let timer = 0;
    const frame = window.requestAnimationFrame(() => { timer = window.setTimeout(() => setFeedback('idle'), 1200); });
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [feedback, setFeedback]);
}

/** Full-page object editor. Fetches the workspace resource, then hands off to
 *  EditorReady so the editor hooks only run once data is present. */
export function ObjectEditPage({ objectId }: { objectId: string }) {
  const read = useObjectWorkspaceQuery(objectId);
  const { isError, error, refetch, isFetching } = read;
  const userId = useSessionStore((state) => state.userId);
  const identity = JSON.stringify([objectId, userId]);
  const previous = useRef<{ identity: string; data: ObjectWorkspaceResource } | null>(null);
  if (read.data) previous.current = { identity, data: read.data };
  // A vocabulary generation changes the query key while the draft still belongs
  // to the same editor. Keep that editor mounted, including when local storage
  // is unavailable; an object/account transition never reuses this fallback.
  const data = read.data ?? (previous.current?.identity === identity ? previous.current.data : undefined);
  const loadError = isError ? (
      <div className="panel-card panel-card--warning" role="alert">
        <p>{(error as Error).message}</p>
        <button type="button" className="btn btn--ghost" disabled={isFetching} onClick={() => void refetch()}>
          {isFetching ? 'Vérification…' : 'Réessayer'}
        </button>
      </div>
  ) : null;
  if (!data) {
    return loadError ?? <div className="panel-card">Chargement de l&apos;éditeur…</div>;
  }
  // §46: no silent archetype fallback — an unmapped type (ORG, or future enum values not yet
  // wired) gets an explicit unsupported panel instead of rendering as a Hébergement.
  const meta = getArchetypeMeta(data.type);
  if (!meta) {
    return (
      <div className="panel-card panel-card--warning">
        Le type d&apos;objet «{data.type ?? '?'}» n&apos;est pas pris en charge par l&apos;éditeur de fiches.
        Les organisations (ORG) se gèrent via l&apos;administration d&apos;équipe.
      </div>
    );
  }
  // Keep the editor mounted during vocabulary refresh or after a failed read:
  // its unsaved draft lives in component state. Pause editing until the current read succeeds;
  // the memory-only draft export remains available without a server read or write.
  return (
    <>
      {loadError}
      <EditorModalContext.Provider value={`${data.name} · ${data.type ? TYPE_LABEL[data.type as keyof typeof TYPE_LABEL] || data.type : meta.family}`}>
        <EditorReady resource={data} objectId={objectId} meta={meta} workspaceQueryKey={read.workspaceQueryKey} workspaceReadReady={Boolean(read.data) && !isError && !isFetching} workspaceReadFailed={isError || !read.data} />
      </EditorModalContext.Provider>
    </>
  );
}

function flattenSectionItems(groups: ReturnType<typeof makeSections>): SectionItem[] {
  return groups.flatMap((group) => group.items);
}

function sectionStateFrom(
  completions: SectionCompletion[],
  validation: { blockers: Issue[]; warnings: Issue[] },
  draft: ObjectWorkspaceModules,
  archetype: ArchetypeCode,
  typeCode: string,
  essentialCompletionV4: boolean,
): Record<string, EditorNavSectionState> {
  const blockerSections = new Set(validation.blockers.map((issue) => issue.section));
  const warningSections = new Set(validation.warnings.map((issue) => issue.section));

  return Object.fromEntries(
    completions.map((completion) => {
      if (essentialCompletionV4 && typeCode === 'PNA' && completion.num === '06'
        && !draft.visitorInformation?.pnaAccess && !visitScope(draft).conflict
        && !blockerSections.has('06') && !warningSections.has('06')) {
        return [completion.num, { pct: null, status: 'quiet', hint: '' }];
      }
      const status = blockerSections.has(completion.num)
        ? 'req'
        : warningSections.has(completion.num)
          ? 'warn'
          : completion.stat;
      const hint = computeNavHint(completion.num, draft, completion.pct, archetype, typeCode);
      return [
        completion.num,
        {
          pct: completion.pct,
          status,
          hint,
        },
      ];
    }),
  );
}

function buildHistoryItems(draft: ObjectWorkspaceModules): HistoryRailItem[] {
  const items: HistoryRailItem[] = [];

  if (draft.syncIdentifiers.objectUpdatedAt) {
    items.push({
      who: draft.syncIdentifiers.objectUpdatedAtSource || 'Bertel',
      what: 'a mis à jour la fiche',
      when: draft.syncIdentifiers.objectUpdatedAt,
    });
  }

  const publishedAt = draft.publication.publishedAt || draft.generalInfo.publishedAt;
  if (publishedAt) {
    items.push({
      who: 'Publication',
      what: 'a publié ou préparé la fiche',
      when: publishedAt,
    });
  }

  for (const origin of draft.syncIdentifiers.origins.slice(0, 2)) {
    if (origin.updatedAt || origin.createdAt || origin.firstImportedAt) {
      items.push({
        who: origin.sourceSystem || 'Import',
        what: origin.sourceObjectId ? `a synchronisé ${origin.sourceObjectId}` : 'a synchronisé la fiche',
        when: origin.updatedAt || origin.createdAt || origin.firstImportedAt,
      });
    }
  }

  for (const note of draft.providerFollowUp.notes.slice(0, 2)) {
    items.push({
      who: note.createdByName || 'Équipe',
      what: `a ajouté une note ${note.category}`,
      when: note.updatedAt || note.createdAt,
    });
  }

  return items
    .filter((item) => item.when)
    .sort((left, right) => right.when.localeCompare(left.when))
    .slice(0, 5);
}

function NatureNotice({ onReview, onDismiss }: { onReview: () => void; onDismiss: () => void }) {
  const { visible, repeated } = useCreationAnnouncement();
  return (
    <div className="contributor-banner flex flex-wrap items-center gap-2">
      <span role="status" aria-live={repeated ? 'off' : 'polite'}>{visible && 'Fiche créée. Vérifiez la nature dans Identité.'}</span>
      <button type="button" className="ghost-button" onClick={onReview}>Aller à Identité</button>
      <button type="button" className="ghost-button" onClick={onDismiss}>Masquer cet avertissement</button>
    </div>
  );
}

function EditorReady({ resource, objectId, meta, workspaceQueryKey, workspaceReadReady, workspaceReadFailed }: { resource: ObjectWorkspaceResource; objectId: string; meta: ArchetypeMeta; workspaceQueryKey: QueryKey; workspaceReadReady: boolean; workspaceReadFailed: boolean }) {
  useDocumentTitle(`${resource.name} · Fiche · Bertel`);
  const toast = useToast();
  const openDrawer = useUiStore((state) => state.openDrawer);
  const userId = useSessionStore((state) => state.userId);
  const editor = useObjectEditorState(objectId, resource.modules, userId, resource.nonApplicableModules);
  const latestDraft = useRef(editor.draft);
  latestDraft.current = editor.draft;
  const langPrefs = useSessionStore((state) => state.langPrefs);
  const navigation = useEditorReturn(objectId, editor.isDirty);
  const { confirmLeave } = useUnsavedDraftGuard(editor.isDirty, {
    handlesHistory: true,
    message: 'Vos modifications ne sont pas encore enregistrées dans la fiche. Quitter cette page sans enregistrer ?',
  });
  const { save, saving } = useEditorSave(objectId);
  // P1.3 — contributor fork: a user without direct canonical write proposes changes through the
  // moderation queue instead of writing directly. The canonical-write capability is uniform across
  // every content section (canDirectCanonical == canWriteSafeWorkspaceRpc), so generalInfo is a
  // faithful page-level signal. The backend gate stays the real security; this is ergonomic only.
  const canWriteCanonicalDirect = resource.permissions.generalInfo.canDirectWrite;
  const contributorMode = !canWriteCanonicalDirect;
  const publishObject = usePublishObjectWorkspaceMutation(objectId);
  const [mode, setMode] = useState<EditorMode>('complet');
  // Paper gets every section, including those folded by the quick mode.
  const printing = usePrinting();
  const dismissCreationNotice = useCreationNotice(objectId);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [blockersModalOpen, setBlockersModalOpen] = useState(false);
  const [reviewButton, setReviewButton] = useState<HTMLButtonElement | null>(null);
  const [modalContext, setModalContext] = useState<'publish' | 'save' | 'publish-deferred'>('publish');
  const [saveErrors, setSaveErrors] = useState<Issue[]>([]);
  const [saveFeedback, setSaveFeedback] = useState<EditorActionFeedback>('idle');
  const [publishFeedback, setPublishFeedback] = useState<EditorActionFeedback>('idle');
  const publicationGeneration = useRef(0);
  const publicationMounted = useRef(false);
  useEffect(() => {
    publicationMounted.current = true;
    publicationGeneration.current += 1;
    setPublishFeedback('idle');
    // Observe account transitions synchronously, including A -> B -> A batched
    // into one React render. Returning to A must not revive its older request.
    const unsubscribe = useSessionStore.subscribe((next, previous) => {
      if (next.userId !== previous.userId) {
        publicationGeneration.current += 1;
        setPublishFeedback('idle');
      }
    });
    return () => {
      unsubscribe();
      publicationMounted.current = false;
      publicationGeneration.current += 1;
    };
  }, [objectId]);
  // Independent timer refs per channel: a shared ref would let a publish flash's clearTimeout
  // cancel the save flash's pending revert-to-idle timer (or vice versa) when save→publish (or
  // the reverse) happens within the 1.2s flash window, stranding that channel on "success".

  useClearSuccessAfterDisplay(saveFeedback, setSaveFeedback);
  useClearSuccessAfterDisplay(publishFeedback, setPublishFeedback);

  const setObjectStatus = useSetObjectStatusMutation(objectId);
  // Contexte dans lequel une confirmation de statut a été ouverte.
  type StatusContext = { userId: string | null; objectId: string; status: string };
  const [archiveConfirm, setArchiveConfirm] = useState<StatusContext | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [unpublish, setUnpublish] = useState<(StatusContext & { reason: string; error: string | null }) | null>(null);
  const [archiveSaving, setArchiveSaving] = useState(false);
  const archiveInFlight = useRef(false);

  // §103 — l'export OUTILS reconstruit l'objet EDITABLE COMPLET via le chargeur
  // (get_object_resource + selects directs), qui exige desormais les catalogues.
  const queryClient = useQueryClient();
  const versionsQuery = useObjectVersionsQuery(objectId);
  const restoreVersion = useRestoreObjectVersionMutation(objectId);
  const [versionsModalOpen, setVersionsModalOpen] = useState(false);
  const restoreIdentity = JSON.stringify([userId, objectId]);
  const restoreScope = useRef({ identity: restoreIdentity, generation: 0, pending: false });
  if (restoreScope.current.identity !== restoreIdentity) {
    restoreScope.current = { identity: restoreIdentity, generation: restoreScope.current.generation + 1, pending: false };
  }
  const [pendingRestore, setPendingRestore] = useState<{
    identity: string; generation: number; versionNumber: number; awaitingRead: boolean;
  } | null>(null);
  const restoring = pendingRestore !== null && pendingRestore.identity === restoreIdentity
    && pendingRestore.generation === restoreScope.current.generation;

  useEffect(() => {
    // Store notifications are synchronous even when React batches A -> B -> A
    // into one render. Returning to A must not revive A's older restoration.
    const unsubscribe = useSessionStore.subscribe((next, previous) => {
      if (next.userId !== previous.userId) {
        restoreScope.current.generation += 1;
        restoreScope.current.pending = false;
        setPendingRestore(null);
      }
    });
    return () => {
      unsubscribe();
      restoreScope.current.generation += 1;
      restoreScope.current.pending = false;
    };
  }, []);

  useEffect(() => {
    if (!restoring || !pendingRestore?.awaitingRead || !workspaceReadReady || resource.id !== objectId) return;
    const current = queryClient.getQueryState<ObjectWorkspaceResource>(workspaceQueryKey);
    // invalidateQueries can resolve before the observer delivers its fresh prop,
    // and can also resolve after a failed/paused refetch. Adopt only the exact
    // successful cache value that the page now observes, including after Retry.
    if (current?.status !== 'success' || current.fetchStatus !== 'idle' || current.isInvalidated || current.data !== resource) return;
    editor.adoptRestoredModules(resource.modules);
    restoreScope.current.pending = false;
    setVersionsModalOpen(false);
    setStatusMessage(`Version v${pendingRestore.versionNumber} restaurée — une nouvelle version a été créée.`);
    setPendingRestore(null);
  }, [restoring, pendingRestore, workspaceReadReady, workspaceQueryKey, resource, objectId, queryClient, editor.adoptRestoredModules]);

  // §E Import / export — frontend-only tool (no backend, no object creation).
  const [importExportOpen, setImportExportOpen] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const exportScope = { objectId, userId, sessionScope: sessionQueryScopeKey(useSessionStore.getState()),
    resourceId: resource.id, editorObjectId: editor.objectId, type: resource.type ?? '', draft: editor.draft };
  const latestExportScope = useRef(exportScope);
  latestExportScope.current = exportScope;

  function handleExportLocalDraft() {
    const current = latestExportScope.current;
    const liveSession = useSessionStore.getState();
    if (!userId || liveSession.userId !== userId || current.sessionScope !== sessionQueryScopeKey(liveSession)
      || current.userId !== userId || current.objectId !== objectId
      || current.resourceId !== objectId || current.editorObjectId !== objectId) {
      setStatusMessage('Export impossible.');
      return;
    }
    try {
      const ioMeta: ObjectIoMeta = { objectId, type: current.type, name: current.draft.generalInfo.name };
      downloadTextFile(`${objectId}-brouillon.json`, 'application/json', serializeObjectJson(stripCatalogOptions(current.draft), ioMeta));
    } catch (error) {
      setStatusMessage(error instanceof Error ? `Export impossible : ${error.message}` : 'Export impossible.');
    }
  }

  async function handleExportJson() {
    try {
      const ws = await loadObjectWorkspace(queryClient, objectId, langPrefs);
      if (editor.isDirty) {
        setStatusMessage(`Export basé sur la fiche enregistrée — vos modifications non sauvegardées n'y figurent pas.`);
      }
      const ioMeta: ObjectIoMeta = { objectId, type: ws.type ?? '', name: ws.name };
      downloadTextFile(`${objectId}.json`, 'application/json', serializeObjectJson(stripCatalogOptions(ws.modules), ioMeta));
    } catch (error) {
      setStatusMessage(error instanceof Error ? `Export impossible : ${error.message}` : 'Export impossible.');
    }
  }

  async function handleExportCsv() {
    try {
      const ws = await loadObjectWorkspace(queryClient, objectId, langPrefs);
      const ioMeta: ObjectIoMeta = { objectId, type: ws.type ?? '', name: ws.name };
      downloadTextFile(`${objectId}.csv`, 'text/csv', serializeObjectCsv(ws.modules, ioMeta));
    } catch (error) {
      setStatusMessage(error instanceof Error ? `Export impossible : ${error.message}` : 'Export impossible.');
    }
  }

  function handleExportPdf() {
    // Close the modal first so the @media print rule (which prints only .edit-main) sees no dialog.
    setImportExportOpen(false);
    // Defer to the next frame so the dialog has unmounted before the print dialog opens.
    requestAnimationFrame(() => triggerPrint());
  }

  async function handleImportFile(file: File) {
    setImportError(null);
    let raw: string;
    try {
      raw = await readFileText(file);
    } catch {
      setImportError('Le fichier n’a pas pu être lu.');
      return;
    }
    const result = parseImportedObjectJson(raw);
    if (!result.ok) {
      setImportError(result.error);
      return;
    }
    // Apply each known module onto the draft — replaceModule marks it dirty by snapshot diff.
    // restoreCatalogOptions keeps the live draft's reference catalogs so a v2 export (catalogs
    // stripped) doesn't blank the dropdowns; file data still wins. A v1 file keeps its catalogs.
    for (const [key, value] of Object.entries(result.modules)) {
      const moduleKey = key as keyof typeof editor.draft;
      editor.replaceModule(
        moduleKey,
        restoreCatalogOptions(value, editor.draft[moduleKey], moduleKey as string) as (typeof editor.draft)[keyof typeof editor.draft],
      );
    }
    setImportExportOpen(false);
    setStatusMessage('Fiche importée dans le brouillon — relisez puis enregistrez.');
  }

  // Real current version = the highest version_number from the history (the parser does not expose
  // object.current_version). null while loading ⇒ the nav badge stays "Bientôt disponible" (no fake v12).
  const currentVersion =
    versionsQuery.data && versionsQuery.data.length > 0
      ? Math.max(...versionsQuery.data.map((v) => v.versionNumber))
      : null;

  async function handleRestoreVersion(versionNumber: number) {
    if (restoreScope.current.pending || saving || savingDraft || publishObject.isPending) return;
    const attempt = { identity: restoreIdentity, generation: ++restoreScope.current.generation, versionNumber, awaitingRead: false };
    restoreScope.current.pending = true;
    setPendingRestore(attempt);
    const isCurrent = () => restoreScope.current.identity === attempt.identity && restoreScope.current.generation === attempt.generation;
    try {
      await restoreVersion.mutateAsync(versionNumber);
      if (isCurrent()) setPendingRestore({ ...attempt, awaitingRead: true });
    } catch (error) {
      if (isCurrent()) {
        restoreScope.current.pending = false;
        setPendingRestore(null);
        setStatusMessage(strictErrorMessage(error, 'Restauration impossible.'));
      }
    }
  }

  const lifecycleStatus = editor.draft.generalInfo.status || editor.draft.publication.status || 'draft';
  const lifecyclePublishedAt = editor.draft.publication.publishedAt || editor.draft.generalInfo.publishedAt || '';
  const isArchived = lifecycleStatus === 'archived';
  // Le brouillon garde ses valeurs quand la fiche change ailleurs : aucune action de statut tant que
  // ce qui est affiché n'est pas ce que le serveur annonce.
  const statusChangedElsewhere = isStatusChangedElsewhere(editor.serverStatus, lifecycleStatus);
  const openedContext = (): StatusContext => ({ userId, objectId, status: lifecycleStatus });
  // Droit retiré, statut changé (ici ou sur le serveur), autre compte ou autre fiche : la
  // confirmation ouverte ne correspond plus à ce qui a été lu et se referme sans rien envoyer.
  const isOutdated = (opened: StatusContext) => !resource.permissions.publication.canDirectWrite
    || statusChangedElsewhere
    || opened.userId !== userId || opened.objectId !== objectId || opened.status !== lifecycleStatus;
  if (unpublish && isOutdated(unpublish)) setUnpublish(null);
  if (archiveConfirm && isOutdated(archiveConfirm)) setArchiveConfirm(null);
  const canUnpublish = resource.permissions.publication.canDirectWrite && lifecycleStatus === 'published' && !statusChangedElsewhere;

  /** Au clic : le compte ou la fiche peuvent avoir changé depuis le dernier rendu.
   *  Le serveur garde ses propres contrôles. */
  function guardRequest(opened: StatusContext) {
    const generation = publicationGeneration.current;
    const isCurrent = () => publicationMounted.current && publicationGeneration.current === generation
      && useSessionStore.getState().userId === opened.userId;
    return { allowed: !isOutdated(opened) && isCurrent(), isCurrent };
  }

  const editorTools = useMemo(
    () =>
      buildEditorTools({
        status: lifecycleStatus,
        canArchive: resource.permissions.publication.canDirectWrite && !statusChangedElsewhere,
        archiveDisabledReason: statusChangedElsewhere ? STATUS_CHANGED_ELSEWHERE : resource.permissions.publication.disabledReason,
        currentVersion,
      }),
    [lifecycleStatus, statusChangedElsewhere, resource.permissions.publication.canDirectWrite, resource.permissions.publication.disabledReason, currentVersion],
  );

  function handleToolSelect(key: EditorToolKey) {
    if (key === 'archive') {
      if (archiveInFlight.current) return;
      setArchiveReason('');
      setArchiveError(null);
      setArchiveConfirm(openedContext());
    } else if (key === 'versions') {
      setVersionsModalOpen(true);
    } else if (key === 'import-export') {
      setImportError(null);
      setImportExportOpen(true);
    }
  }

  async function handleArchiveConfirm() {
    if (!archiveConfirm || archiveInFlight.current || setObjectStatus.isPending) return;
    const target = archiveTargetStatus(lifecycleStatus, lifecyclePublishedAt);
    const reason = archiveReason.trim();
    if (target === 'archived' && !reason) return;
    const request = guardRequest(archiveConfirm);
    if (!request.allowed) {
      setArchiveConfirm(null);
      return;
    }
    archiveInFlight.current = true;
    setArchiveSaving(true);
    setArchiveError(null);
    try {
      await setObjectStatus.mutateAsync(target === 'archived' ? { status: target, reason } : target);
      if (!request.isCurrent()) return;
      editor.setSavedStatus(target);
      setArchiveConfirm(null);
      setArchiveReason('');
      setStatusMessage(isArchived ? 'Fiche restaurée.' : 'Fiche archivée.');
    } catch (error) {
      if (!request.isCurrent()) return;
      setArchiveError(strictErrorMessage(error, 'Changement de statut impossible.'));
    } finally {
      archiveInFlight.current = false;
      setArchiveSaving(false);
    }
  }

  function closeUnpublish() {
    if (!archiveInFlight.current) setUnpublish(null);
  }

  async function handleUnpublishConfirm() {
    const reason = unpublish?.reason.trim();
    if (!unpublish || !reason || archiveInFlight.current || setObjectStatus.isPending) return;
    const request = guardRequest(unpublish);
    if (!request.allowed) {
      setUnpublish(null);
      return;
    }
    archiveInFlight.current = true;
    setUnpublish({ ...unpublish, error: null });
    try {
      await setObjectStatus.mutateAsync({ status: 'hidden', reason });
      if (!request.isCurrent()) return;
      editor.setSavedStatus('hidden');
      setUnpublish(null);
      setStatusMessage('Fiche dépubliée.');
    } catch (error) {
      if (!request.isCurrent()) return;
      const message = strictErrorMessage(error, 'Changement de statut impossible.');
      setUnpublish((current) => current && { ...current, error: message });
    } finally {
      archiveInFlight.current = false;
    }
  }

  const groups = useMemo(() => makeSections(meta.archetype), [meta.archetype]);
  const navItems = useMemo(() => flattenSectionItems(groups), [groups]);
  const sections = useMemo(() => getRegisteredSections(meta.archetype), [meta.archetype]);
  const sectionNums = useMemo(() => sections.map((section) => section.num), [sections]);
  const { mainRef, activeNum, scrollToSection } = useEditorScrollSpy(sectionNums);
  useKeepActiveFieldVisible(mainRef);
  const disclosure = useSectionDisclosure();
  const { open: openSection } = disclosure;
  const pendingEssentialSection = useRef<string | null>(null);
  const goToEssentialSection = useCallback((num: string) => {
    if (!document.getElementById(`section-${num}`)) return;
    openSection(num);
    scrollToSection(num);
    focusSectionTitle(num);
  }, [openSection, scrollToSection]);
  /** Menu, panel and review links: the section opens now, so its fields can take the keyboard. */
  function goToSection(num: string, { focus = true }: { focus?: boolean } = {}) {
    flushSync(() => openSection(num));
    scrollToSection(num);
    if (focus) focusSectionTitle(num);
  }
  // The proposal remains a reminder only. Opening a suggestion never patches the draft.
  const visit = useMemo(() => moderationVisit(queryClient, objectId, new URLSearchParams(navigation.moderationSearch)),
    [queryClient, objectId, userId, navigation.moderationSearch]);
  const visited = useRef<string | null>(null);
  useEffect(() => {
    if (!visit?.module || !workspaceReadReady || contributorMode || visited.current === visit.href) return;
    const section = moduleSectionNums(visit.module, meta.archetype).find((num) => sectionNums.includes(num));
    if (!section) return;
    const frame = requestAnimationFrame(() => {
      if (visited.current === visit.href) return;
      visited.current = visit.href;
      // A late workspace refresh must never redirect someone's typing or
      // undo the position they already chose while reading the cached form.
      const active = document.activeElement;
      if ((active && active !== document.body && active.id !== 'main-content') || mainRef.current?.scrollTop) return;
      flushSync(() => openSection(section));
      // A pending Lieu-dit renders a review group instead of an input. Do not skip to GPS.
      const field = visit.item.field === 'lieu_dit'
        ? mainRef.current?.querySelector<HTMLElement>(
            '[data-moderation-location] > .field :is(.input--pending-review, input:not(:disabled))',
          )
        : null;
      if (field) {
        if (field.matches('[role="group"]')) field.tabIndex = -1;
        field.focus({ preventScroll: true });
        field.scrollIntoView({ block: 'center' });
      } else {
        goToEssentialSection(section);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [visit, workspaceReadReady, contributorMode, meta.archetype, sectionNums, goToEssentialSection, openSection, mainRef]);

  function followEssentialCriterion(num: string) {
    if (mode === 'rapide' && !MODE_ESSENTIAL.has(num)) {
      openSection(num);
      pendingEssentialSection.current = num;
      setMode('complet');
    } else {
      flushSync(() => openSection(num));
      goToEssentialSection(num);
    }
  }
  /** La rubrique visée par une adresse #section-NN, si la fiche la connaît. */
  const addressSection = () => {
    const num = /^#section-(\d{2})$/.exec(window.location.hash)?.[1];
    return num && sectionNums.includes(num) ? num : null;
  };
  // Une adresse saisie ou suivie après le chargement rouvre aussi la rubrique.
  const followAddress = useEffectEvent(() => {
    const num = addressSection();
    if (num) followEssentialCriterion(num);
  });
  useEffect(() => {
    const follow = () => followAddress();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  useEffect(() => {
    const destination = pendingEssentialSection.current;
    if (mode !== 'complet' || !destination) return;
    pendingEssentialSection.current = null;
    goToEssentialSection(destination);
  }, [mode, goToEssentialSection]);
  // Une adresse en #section-NN (« Ajouter les horaires » depuis la fiche) : la section n’existe
  // qu’une fois la fiche chargée, le navigateur ne peut pas la viser seul.
  const hashVisited = useRef(false);
  useEffect(() => {
    if (!workspaceReadReady || hashVisited.current || !/^#section-\d{2}$/.test(window.location.hash)) return;
    // Marquée une fois faite : en mode strict ou pendant une relecture, l’effet est relancé
    // avant cette image et doit pouvoir la reprogrammer.
    const frame = requestAnimationFrame(() => {
      hashVisited.current = true;
      const active = document.activeElement;
      if (active && active !== document.body && active.id !== 'main-content') return;
      followAddress();
    });
    return () => cancelAnimationFrame(frame);
  }, [workspaceReadReady, sectionNums]);
  // Only publication blockers carrying a field get a field target. The section
  // navigator and other corrections stay scroll-only.
  const [correcting, setCorrecting] = useState(false);
  const cancelCorrection = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelCorrection.current?.(), [objectId, userId]);
  function correctField(issue: Issue) {
    cancelCorrection.current?.();
    if (!issue.field || !mainRef.current) return;
    const editable = issue.field === 'chapo' || issue.field === 'description'
      ? resource.permissions.descriptions?.canEditCanonical ?? false
      : true;
    cancelCorrection.current = focusCorrection(mainRef.current, issue.section, issue.field, editable);
  }

  function reviewNature() {
    if (!MODE_ESSENTIAL.has('01')) setMode('complet');
    flushSync(() => openSection('01'));
    scrollToSection('01');
    requestAnimationFrame(() => mainRef.current?.querySelector<HTMLButtonElement>('#section-01 .identity-taxo-trigger')
      ?.focus({ preventScroll: true }));
  }
  const dirtyCount = Object.values(editor.dirtySections).filter(Boolean).length;
  // Realtime collaboration: who else is on this fiche, on which section, and the
  // "a peer just saved" conflict signal (§ collab presence design).
  const presence = useEditorPresence({
    objectId,
    activeSection: activeNum,
    dirtySections: editor.dirtySections,
  });
  const typeCode = resource.type ?? '';
  const { isV4, asOf, isPending: modelPending } = useVisitorCompletionModel();
  const essentialCompletion = useMemo(
    () => isV4 && asOf ? evaluateEssentialCompletion(editor.draft, typeCode, { asOf }) : undefined,
    [editor.draft, typeCode, isV4, asOf],
  );
  const essentialCompletionV4 = essentialCompletion !== undefined;
  const sectionCompletions = useMemo(
    () => computeSectionCompletions(editor.draft, navItems, meta.archetype, typeCode),
    [editor.draft, navItems, meta.archetype, typeCode],
  );
  const scope = useSessionStore(counterScope);
  const omitCounter = !essentialCompletionV4 && workspaceReadReady && meta.archetype === 'SRV'
    && excludesCounter(queryClient, workspaceQueryKey, resource, editor.draft.taxonomy, scope);
  const overallCompletion = useMemo(
    () => omitCounter ? computeUnstaffedCounterDisplay(editor.draft)
      : computeOverallCompletion(editor.draft, meta.archetype, typeCode),
    [editor.draft, meta.archetype, typeCode, omitCounter],
  );
  const validation = useMemo(
    () => validateForPublication(editor.draft, resource.permissions, meta.archetype, typeCode),
    [editor.draft, meta.archetype, resource.permissions, typeCode],
  );
  const navSectionState = useMemo(
    () => sectionStateFrom(sectionCompletions, validation, editor.draft, meta.archetype, typeCode, essentialCompletionV4),
    [sectionCompletions, validation, editor.draft, meta.archetype, typeCode, essentialCompletionV4],
  );
  if (workspaceReadReady && editor.isHydrated && !modelPending) {
    disclosure.decide(JSON.stringify([objectId, userId]), () => {
      // Never fold where someone is working: unsaved edits, or the keyboard is there.
      const busy = new Set(Object.entries(editor.dirtySections)
        .flatMap(([module, dirty]) => dirty ? moduleSectionNums(module as WorkspaceModuleId, meta.archetype) : []));
      const focused = document.activeElement?.closest('[data-section]')?.getAttribute('data-section');
      return sectionNums.filter((num) => navSectionState[num]?.status === 'ok' && !busy.has(num) && num !== focused);
    });
  }
  const validationIssues = useMemo(
    () => [...validation.blockers, ...validation.warnings],
    [validation.blockers, validation.warnings],
  );
  // Sections à compléter que le panneau n’explique pas déjà par un message.
  const todoSections = useMemo(
    () => sectionCompletions
      .map((section) => section.num)
      .filter((num) => navSectionState[num]?.status === 'warn' && !validationIssues.some((issue) => issue.section === num)),
    [sectionCompletions, navSectionState, validationIssues],
  );
  const historyItems = useMemo(() => buildHistoryItems(editor.draft), [editor.draft]);
  const sectionLabels = useMemo(
    () => Object.fromEntries(navItems.map((item) => [item.num, item.label])),
    [navItems],
  );

  /** Persist local draft modules to the database (shared by publish and draft-save). */
  async function persistDirtyModules(isCurrent?: () => boolean): Promise<{ ok: boolean; saveErrors: Issue[]; changedDuringSave?: boolean }> {
    if (editor.recoveryConflicts.length > 0) {
      const message = 'Des modifications locales et celles du serveur se chevauchent. Gardez votre brouillon ou choisissez les valeurs du serveur avant de sauvegarder.';
      setStatusMessage(message);
      return { ok: false, saveErrors: [{ section: 'Brouillon local', message, tone: 'warn' }] };
    }
    const dirty = (Object.keys(editor.dirtySections) as WorkspaceModuleId[]).filter(
      (m) => editor.dirtySections[m],
    );
    if (dirty.length === 0) {
      return { ok: true, saveErrors: [] };
    }

    // State updates replace module values: this reference is the exact request
    // snapshot, including the gallery's shared stable-ID retry allocator.
    const sentModules = editor.draft;
    const result = await save(dirty, resource.permissions, sentModules, {
      canWriteCanonicalDirect,
      baseline: editor.baseline,
      ...(canWriteCanonicalDirect && dirty.includes('event') && workspaceReadReady
        && resource.id === objectId && editor.objectId === objectId && resource.type === 'FMA'
        ? { loadedEvent: resource.modules.event } : {}),
      nonApplicableModules: resource.nonApplicableModules,
    });
    // The request may settle after its editor/account has changed. Ignore the
    // old continuation before acknowledgement, presence or status feedback.
    if (isCurrent && !isCurrent()) return { ok: false, saveErrors: [] };
    // Check B against the latest visible C before acknowledgement attaches
    // server IDs/baselines. This never clones the shared gallery retry allocator.
    const changedDuringSave = changedSinceSave(sentModules, latestDraft.current, resource.nonApplicableModules);
    // Only canonical writes establish persisted room IDs. Proposal submission is not a save.
    editor.commitModules(
      result.saved.filter((m) => m !== 'publication').map((m) => MODULE_KEY_MAP[m]),
      { canonicalRooms: true, canonicalPlaces: true, canonicalModules: result.canonicalModules, sentModules, nameOnly: true },
    );
    // Submitted proposals fold into the local baseline so the contributor isn't asked to
    // submit the same unchanged values again, but they do not become canonical room records.
    editor.commitModules(
      result.submitted.filter((m) => m !== 'publication').map((m) => MODULE_KEY_MAP[m]),
      { sentModules, nameOnly: true },
    );
    if (result.saved.includes('publication') || result.submitted.includes('publication')) {
      editor.commitModules(['generalInfo'], { sentModules, publicationSettingsOnly: true });
    }

    // Tell the other editors of this fiche so they can reload before clobbering. Only direct saves
    // changed the DB — submitted proposals are pending and must not signal a peer reload.
    if (result.saved.length > 0) {
      presence.broadcastSaved();
    }

    // A pre-existing assignment or a submitted proposal cannot confirm the correction.
    if (dismissCreationNotice && result.saved.includes('taxonomy')) {
      const savedNature = sentModules.taxonomy.domains[0]?.assignment?.nodeId;
      if (savedNature && savedNature !== editor.baseline.taxonomy.domains[0]?.assignment?.nodeId
        && savedNature === latestDraft.current.taxonomy.domains[0]?.assignment?.nodeId) dismissCreationNotice();
    }

    const issues = saveResultToIssues(result, meta.archetype);
    if (result.failed.length > 0) {
      // §48 — keep the terse save-bar message; the modal carries the full per-section detail.
      setStatusMessage(`${result.failed.length} section(s) en échec : ${result.failed[0].message}`);
      return { ok: false, saveErrors: issues };
    }
    if (result.blocked.length > 0) {
      setStatusMessage(
        `${result.saved.length} section(s) enregistrée(s), ${result.blocked.length} bloquée(s).`,
      );
      return { ok: false, saveErrors: issues };
    }

    return { ok: true, saveErrors: [], changedDuringSave };
  }

  /** Persist work-in-progress without publishing and without the blocker gate. */
  async function handleSaveDraft() {
    if (restoreScope.current.pending) return;
    setStatusMessage(null);
    setSavingDraft(true);
    setSaveFeedback('pending');
    try {
      const { ok, saveErrors: errors } = await persistDirtyModules();
      if (ok) {
        setSaveErrors([]);
        // Confirmation en snackbar (D4 useToast) — le libellé topbar revient à son état « à jour ».
        toast.success(contributorMode ? 'Modification soumise pour validation' : 'Brouillon enregistré');
        setSaveFeedback('success');
      } else {
        setSaveErrors(errors);
        setModalContext('save');
        setBlockersModalOpen(true);
        setSaveFeedback('error');
      }
    } finally {
      setSavingDraft(false);
    }
  }

  async function handlePublish() {
    if (restoreScope.current.pending) return;
    const generation = publicationGeneration.current;
    const isCurrent = () => publicationMounted.current
      && publicationGeneration.current === generation
      && useSessionStore.getState().userId === userId;
    if (!isCurrent()) return;
    if (statusChangedElsewhere) {
      setStatusMessage(STATUS_CHANGED_ELSEWHERE);
      return;
    }
    if (validation.blockers.length > 0) {
      // The review carries the only count: no second, soon stale, status message.
      showBlockers(document.activeElement instanceof HTMLButtonElement ? document.activeElement : null);
      setStatusMessage(null);
      return;
    }

    setStatusMessage(null);
    setPublishFeedback('pending');
    const { ok, saveErrors: errors, changedDuringSave } = await persistDirtyModules(isCurrent);
    if (!isCurrent()) return;
    if (!ok) {
      setSaveErrors(errors);
      setModalContext('save');
      setBlockersModalOpen(true);
      setPublishFeedback('error');
      return;
    }
    if (changedDuringSave) {
      setSaveErrors([]);
      setModalContext('publish-deferred');
      setBlockersModalOpen(true);
      setPublishFeedback('idle');
      return;
    }

    try {
      await publishObject.mutateAsync(true);
      if (!isCurrent()) return;
      editor.setSavedStatus('published');
      setSaveErrors([]);
      toast.success('Fiche enregistrée et publiée');
      setPublishFeedback('success');
    } catch (error) {
      if (!isCurrent()) return;
      const issue = publishErrorToIssue(error);
      setSaveErrors([issue]);
      setPublishFeedback('error');
      setModalContext('save');
      setBlockersModalOpen(true);
      setStatusMessage(issue.message);
    }
  }

  /** Open the explanatory modal from the topbar validation chip. */
  function showBlockers(button: HTMLButtonElement | null) {
    cancelCorrection.current?.();
    setReviewButton(button);
    setSaveErrors([]);
    setModalContext('publish');
    setBlockersModalOpen(true);
  }

  function closeBlockers() {
    setBlockersModalOpen(false);
    setReviewButton(null);
  }

  /** Same drawer as Explorer — stay on the edit route while previewing. */
  function openPreviewDrawer() {
    openDrawer(objectId);
  }

  /** Reload to pull a peer's just-saved changes. The unsaved-draft guard warns first
   *  so a local in-progress draft is never silently discarded. */
  function handleReloadFromPeer() {
    if (!confirmLeave()) {
      return;
    }
    window.location.reload();
  }

  const showRecovery = editor.localDraftRecovered && !editor.localDraftUnavailable && !editor.recoveryConflicts.length;
  const lastSavedAt = editor.draft.syncIdentifiers.objectUpdatedAt;
  const lastUpdatedSource = editor.draft.syncIdentifiers.objectUpdatedAtSource;
  const typeLabel = TYPE_LABEL[typeCode.toUpperCase()] ?? typeCode;

  return (
    <div className={`edit-flat object-editor ${meta.accent}`}>
      {visit && (
        <div className="moderation-return">
          <button type="button" className="ghost-button" onClick={navigation.back}>
            <span aria-hidden="true">←</span> Retour à la modération
          </button>
          <div role="status" className="moderation-return__recovery">
            {showRecovery && <><strong>Modifications locales retrouvées.</strong> Vérifiez-les avant d’enregistrer.</>}
          </div>
          {visit.item && !contributorMode && !workspaceReadFailed && (
            <p>
              Suggestion {visit.position} sur {visit.total} · En attente · {rubricLabel(visit.item)}
              <span>Valeur proposée <ins>{visit.item.after || '—'}</ins></span>
            </p>
          )}
        </div>
      )}
      <div style={{ display: 'contents' }} inert={workspaceReadFailed || undefined}>
      <EditorTopbar
        objectName={resource.name}
        archetypeCodeName={typeLabel}
        mode={mode}
        dirtyCount={dirtyCount}
        lastSavedAt={lastSavedAt}
        lastUpdatedSource={lastUpdatedSource}
        publicationStatus={lifecycleStatus}
        blockerCount={validation.blockers.length}
        warningCount={validation.warnings.length}
        publishing={publishObject.isPending}
        saving={saving || restoring}
        savingDraft={savingDraft}
        saveFeedback={saveFeedback}
        publishFeedback={publishFeedback}
        contributorMode={contributorMode}
        statusMessage={statusMessage}
        roster={presence.roster}
        onModeChange={setMode}
        onPreview={openPreviewDrawer}
        returnLabel={navigation.label}
        onCancel={navigation.back}
        onPublish={() => void handlePublish()}
        onUnpublish={canUnpublish ? () => setUnpublish({ ...openedContext(), reason: '', error: null }) : undefined}
        onSaveDraft={() => void handleSaveDraft()}
        onShowBlockers={showBlockers}
        reviewLabel={correcting ? 'Retour au bilan' : 'Ouvrir le bilan'}
      />
      {/* D14 : le mode contributeur était invisible (seul un message transitoire au save
          le trahissait) — bandeau persistant expliquant le circuit de validation. */}
      {contributorMode && (
        <div className="contributor-banner" role="note">
          <strong>Mode contributeur</strong> — vos modifications ne s’appliquent pas directement :
          elles sont soumises à la modération de l’organisation avant publication.
        </div>
      )}
      </div>
      <EditorLeaveDialog
        navigation={navigation}
        name={editor.draft.generalInfo.name !== editor.baseline.generalInfo.name ? editor.draft.generalInfo.name : null}
        local={Boolean(userId) && !editor.localDraftUnavailable}
        contributor={contributorMode}
      />
      {editor.localDraftUnavailable && (
        <div className="contributor-banner" role="alert">
          <strong>Brouillon local indisponible</strong> — Vos modifications restent dans cet onglet. Enregistrez ou exportez-les avant de fermer.
          <button type="button" className="btn" onClick={handleExportLocalDraft}
            disabled={!userId || resource.id !== objectId || editor.objectId !== objectId}>
            Exporter le brouillon JSON
          </button>
        </div>
      )}
      <div style={{ display: 'contents' }} inert={workspaceReadFailed || undefined}>
      {dismissCreationNotice && resource.id === objectId && editor.objectId === objectId && !workspaceReadFailed && (
        <NatureNotice onReview={reviewNature} onDismiss={dismissCreationNotice} />
      )}
      {editor.recoveryConflicts.length > 0 && (
        <div className="contributor-banner" role="alert">
          <strong>Brouillon à vérifier</strong> — vos modifications locales sont conservées, mais certaines données ont aussi changé sur le serveur. La sauvegarde est bloquée jusqu’à votre choix.
          <button type="button" className="ghost-button" disabled={restoring} onClick={editor.keepRecoveredDraft}>
            Garder mes modifications
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={restoring}
            onClick={() => {
              const keys = new Set(editor.recoveryConflicts.map((path) => path.split('.')[0].split('[')[0] as keyof ObjectWorkspaceModules));
              for (const key of keys) {
                if (!Object.prototype.hasOwnProperty.call(editor.draft, key)) continue;
                if (key === 'generalInfo') editor.resetModule(key, { conflictsOnly: true });
                else editor.resetModule(key);
              }
            }}
          >
            Utiliser les valeurs du serveur
          </button>
        </div>
      )}
      <PeerSavedBanner
        notice={presence.savedNotice}
        onReload={handleReloadFromPeer}
        onDismiss={presence.dismissSavedNotice}
      />
      <div className="edit-body">
        <EditorNav
          groups={groups}
          activeNum={activeNum}
          sectionState={navSectionState}
          onSelect={goToSection}
          tools={editorTools}
          onToolSelect={handleToolSelect}
        />
        <SectionStateContext.Provider value={navSectionState}>
        <SectionDisclosureContext.Provider value={disclosure.context}>
        <div ref={mainRef} className="edit-main" onScroll={visit ? () => { visited.current = visit.href; } : undefined}>
          {!visit && showRecovery && (
            <div className="mb-3 rounded-lg bg-teal-soft p-3 text-sm text-primary-ink" role="status">
              <strong>Modifications locales retrouvées.</strong> Elles sont affichées ici, sans avoir été enregistrées dans la fiche.
            </div>
          )}
          {sections.map(({ num, Component }) => (
            <div key={num} className="edit-section-host">
              {(presence.peersBySection[num]?.length ?? 0) > 0 && (
                <div className="edit-section-host__badge">
                  <SectionPresenceBadge peers={presence.peersBySection[num]} />
                </div>
              )}
              <Component
                editor={editor}
                permissions={resource.permissions}
                objectId={objectId}
                typeCode={typeCode}
                archetype={meta.archetype}
                loiMeetingSummary={num === '06' && typeCode === 'LOI' && workspaceReadReady ? (
                  <LoiMeetingSummary objectId={objectId} editor={editor} resource={resource} workspaceKey={workspaceQueryKey} />
                ) : undefined}
                essentialCompletionV4={essentialCompletionV4}
                folded={!printing && mode === 'rapide' && !MODE_ESSENTIAL.has(num)}
              />
            </div>
          ))}
        </div>
        </SectionDisclosureContext.Provider>
        </SectionStateContext.Provider>
        <EditorRail
          objectId={objectId}
          status={lifecycleStatus}
          overallCompletion={overallCompletion}
          essentialCompletion={essentialCompletion}
          sectionNums={sectionNums}
          sections={sectionCompletions.map((section) => ({ ...section, stat: navSectionState[section.num]?.status ?? section.stat }))}
          issues={validationIssues}
          todoSections={todoSections}
          sectionLabels={sectionLabels}
          historyItems={historyItems}
          onGoToSection={goToSection}
          onGoToIssue={(issue) => {
            goToSection(issue.section, { focus: !issue.field });
            correctField(issue);
          }}
          onGoToEssentialSection={followEssentialCriterion}
        />
      </div>
      <VersionHistoryModal
        open={versionsModalOpen}
        onClose={() => setVersionsModalOpen(false)}
        objectId={objectId}
        versions={versionsQuery.data ?? []}
        isLoading={versionsQuery.isLoading}
        canRestore={resource.permissions.publication.canDirectWrite}
        restoreDisabledReason={
          resource.permissions.publication.disabledReason ?? 'Vos droits ne permettent pas de restaurer une version.'
        }
        restoringVersion={restoring ? pendingRestore.versionNumber : null}
        onRestore={(versionNumber) => void handleRestoreVersion(versionNumber)}
      />
      <ConfirmDialog
        open={archiveConfirm !== null}
        title={isArchived ? 'Restaurer la fiche' : 'Archiver la fiche'}
        message={
          <>{isArchived
            ? 'La fiche quittera l’état archivé et redeviendra modifiable (brouillon ou hors-ligne). Elle pourra être republiée.'
            : 'La fiche sera archivée et retirée du site public. Retrouvez-la avec le filtre « Archivé » pour la restaurer.'
          }{archiveError && <span role="alert" className="block mt-3">{archiveError}</span>}</>}
        confirmLabel={isArchived ? 'Restaurer' : 'Archiver'}
        cancelLabel="Annuler"
        tone={isArchived ? 'default' : 'danger'}
        busy={archiveSaving || setObjectStatus.isPending}
        justification={isArchived ? undefined : {
          label: 'Motif de l’archivage', value: archiveReason,
          onChange: (value) => { setArchiveReason(value); setArchiveError(null); },
        }}
        onCancel={() => {
          if (archiveInFlight.current) return;
          setArchiveConfirm(null);
          setArchiveReason('');
          setArchiveError(null);
        }}
        onConfirm={() => void handleArchiveConfirm()}
      />
      <ConfirmDialog
        open={unpublish !== null}
        title={STATUS_ACTION_CONFIRM.unpublish.title}
        message={<>{STATUS_ACTION_CONFIRM.unpublish.message}{unpublish?.error && <span role="alert" className="block mt-3">{unpublish.error}</span>}</>}
        confirmLabel={STATUS_ACTION_CONFIRM.unpublish.confirmLabel}
        cancelLabel="Annuler"
        tone={STATUS_ACTION_CONFIRM.unpublish.tone}
        busy={setObjectStatus.isPending}
        justification={{
          label: 'Motif de la dépublication',
          value: unpublish?.reason ?? '',
          onChange: (value) => setUnpublish((current) => current && { ...current, reason: value, error: null }),
        }}
        onCancel={closeUnpublish}
        onConfirm={() => void handleUnpublishConfirm()}
      />
      <BlockersModal
        published={lifecycleStatus === 'published'}
        open={blockersModalOpen}
        onClose={closeBlockers}
        reviewButton={reviewButton}
        context={modalContext}
        requiredBlockers={validation.blockers}
        objectName={editor.draft.generalInfo.name || resource.name}
        onCorrect={(issue) => {
          setCorrecting(true);
          return issue.field ? () => correctField(issue) : null;
        }}
        onPublish={() => {
          closeBlockers();
          void handlePublish();
        }}
        publishDisabled={workspaceReadFailed || saving || savingDraft || restoring || publishObject.isPending}
        saveErrors={saveErrors}
        warnings={validation.warnings}
        sectionLabels={sectionLabels}
        onGoToSection={(num) => {
          goToSection(num, { focus: false });
          closeBlockers();
          return () => focusSectionTitle(num);
        }}
      />
      <ImportExportModal
        open={importExportOpen}
        onClose={() => setImportExportOpen(false)}
        onExportJson={() => void handleExportJson()}
        onExportCsv={() => void handleExportCsv()}
        onExportPdf={handleExportPdf}
        onImportFile={(file) => void handleImportFile(file)}
        importError={importError}
      />
      </div>
    </div>
  );
}
