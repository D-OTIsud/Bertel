import type { WorkspaceSaveResult } from '../../services/workspace-save-result';
import { isPlainRecord as isRecord } from '../../lib/json-read';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import type { WorkspaceModuleId } from '../../services/object-workspace';
import { cloneModules, getDirtySections, MODULE_KEY_MAP, type EditorSnapshot } from './editor-state';
import { mergeDraftAgainstServer } from './draft-recovery';
import { restoreCatalogOptions, stripCatalogOptions } from './io/object-io-serialize';
import { localDraftKey } from './local-draft-key';

const LOCAL_DRAFT_SCHEMA = 1;
const NO_EXCLUDED_MODULES: readonly WorkspaceModuleId[] = [];

function isModuleSnapshot(value: unknown, currentModules: ObjectWorkspaceModules): value is ObjectWorkspaceModules {
  if (!isRecord(value)) return false;
  return Object.keys(currentModules).every((key) => {
    const storedModule = value[key];
    if (key === 'visitorInformation' && storedModule === undefined) return true;
    const currentModule = currentModules[key as keyof ObjectWorkspaceModules];
    if (!isRecord(storedModule) || !isRecord(currentModule)) return false;
    return Object.keys(currentModule).every((field) => !Array.isArray(currentModule[field]) || Array.isArray(storedModule[field]));
  });
}

function readLocalDraft(userId: string, objectId: string, currentModules: ObjectWorkspaceModules): { baseline: ObjectWorkspaceModules; draft: ObjectWorkspaceModules; recoveryConflicts: string[] } | null {
  // Storage access failure is distinct from an absent/malformed draft. The
  // caller must not clean up a recovery copy it was unable to read.
  const raw = window.localStorage.getItem(localDraftKey(userId, objectId));
  try {
    if (!raw) return null;
    const record = JSON.parse(raw) as Record<string, unknown>;
    if (record.schemaVersion !== LOCAL_DRAFT_SCHEMA || record.objectId !== objectId
      || !isModuleSnapshot(record.baseline, currentModules) || !isModuleSnapshot(record.draft, currentModules)) return null;
    const recoveryConflicts = Array.isArray(record.recoveryConflicts) ? [...new Set(record.recoveryConflicts.filter((path): path is string =>
      typeof path === 'string' && Object.keys(currentModules).some((key) => path === key || path.startsWith(`${key}.`) || path.startsWith(`${key}[`)),
    ))] : [];
    return { baseline: record.baseline, draft: record.draft, recoveryConflicts };
  } catch { return null; }
}

/**
 * Owns the editor's mutable `{ baseline, draft }` snapshot of a workspace's
 * modules. Sections read their slice from `draft` and write through the typed
 * updaters; `dirtySections` drives the save bar; `commitModules` folds saved
 * modules' sent snapshots back into the baseline while retaining later edits.
 */
export interface EditorCommitOptions {
  canonicalRooms?: boolean;
  canonicalPlaces?: boolean;
  canonicalModules?: WorkspaceSaveResult;
  /** Exact snapshot handed to an asynchronous writer or proposal submission. */
  sentModules?: ObjectWorkspaceModules;
  /** A direct save or proposal acknowledges only the identity fields that succeeded. */
  nameOnly?: boolean;
  publicationSettingsOnly?: boolean;
}

export interface ObjectEditorState {
  /** Canonical object id this editor edits (for per-object routes like uploads). */
  objectId: string;
  draft: ObjectWorkspaceModules;
  /** Last-saved snapshot (P1.3 — source of the before/after diff on contributor proposals). */
  baseline: ObjectWorkspaceModules;
  dirtySections: Partial<Record<WorkspaceModuleId, boolean>>;
  isDirty: boolean;
  recoveryConflicts: string[];
  localDraftUnavailable: boolean;
  localDraftRecovered?: boolean;
  /** Transient ordering of local media edits, never saved: `closed` is the latest
   *  revision covered by an acknowledgement or an explicit media reset. */
  mediaRemovalSignal?: { readonly revision: number; readonly closed: number };
  patchModule: <K extends keyof ObjectWorkspaceModules>(key: K, patch: Partial<ObjectWorkspaceModules[K]>) => void;
  replaceModule: <K extends keyof ObjectWorkspaceModules>(key: K, value: ObjectWorkspaceModules[K]) => void;
  resetModule: (key: keyof ObjectWorkspaceModules, options?: { conflictsOnly: boolean }) => void;
  mergeSavedModule: <K extends keyof ObjectWorkspaceModules>(key: K, update: (current: ObjectWorkspaceModules[K]) => ObjectWorkspaceModules[K]) => void;
  commitModules: (keys: (keyof ObjectWorkspaceModules)[], options?: EditorCommitOptions) => void;
  /** Explicit post-restore read; ordinary background refetches never call this. */
  adoptRestoredModules: (modules: ObjectWorkspaceModules) => void;
  /** Accept the retained local side of recovery conflicts; saving remains a separate action. */
  keepRecoveredDraft: () => void;
  /** Sets object.status in BOTH draft and baseline (the new saved truth) without
   *  touching other fields — used after a successful status-lifecycle mutation so
   *  the UI reflects the change without a refetch (the snapshot is init-once). */
  setSavedStatus: (status: string) => void;
  /** Statut annoncé par le serveur : dernière lecture, ou notre propre changement confirmé.
   *  Le brouillon garde ses valeurs quand la fiche change ailleurs ; l'écart signale ce cas. */
  serverStatus: string;
  /** The local draft has been looked up: what is shown is what the person will edit. */
  isHydrated: boolean;
}

/** Copies one module slice between snapshots; the generic key keeps it type-safe. */
function copyModule<K extends keyof ObjectWorkspaceModules>(
  target: ObjectWorkspaceModules,
  source: ObjectWorkspaceModules,
  key: K,
): void {
  target[key] = source[key];
}

/** Give the existing three-way merge a media-only identity, including confirmed new UUIDs. */
function rebaseSavedMedia(sent: ObjectWorkspaceModules['media'], local: ObjectWorkspaceModules['media'], saved: ObjectWorkspaceModules['media']) {
  const created = sent.galleryWriteBaseline?.createdIds ?? {};
  const confirmed = new Set(saved.objectItems.map(item => item.id));
  const keyed = (media: ObjectWorkspaceModules['media']) => ({ ...media, objectItems: media.objectItems.map(item => {
    const id = created[item.id] && confirmed.has(created[item.id]) ? created[item.id] : item.id;
    return { ...item, id, recordId: id };
  }) });
  const merged = mergeDraftAgainstServer(keyed(sent), keyed(local), keyed(saved)).value;
  return { ...merged, objectItems: merged.objectItems.map(({ recordId: _mergeIdentity, ...item }) => {
    void _mergeIdentity;
    return item;
  }) };
}

/** Child acknowledgements confirm IDs, not a new server ordering or field values. */
function rebaseSavedChildren<T>(local: T, saved: T, knownKey: 'knownRoomIds' | 'knownPlaceIds'): T {
  type ChildModule = { items: Array<Record<string, unknown>>; knownRoomIds?: string[]; knownPlaceIds?: string[] };
  const current = local as unknown as ChildModule;
  const confirmed = saved as unknown as ChildModule;
  if (!Array.isArray(current?.items) || !Array.isArray(confirmed?.items)) return local;
  const id = (item: Record<string, unknown>) => typeof item.recordId === 'string' && item.recordId ? item.recordId
    : typeof item.uid === 'string' && item.uid ? item.uid : null;
  const byId = new Map(confirmed.items.filter((item) => id(item) !== null).map((item) => [id(item), item]));
  return {
    ...local,
    [knownKey]: confirmed[knownKey],
    items: current.items.map((item) => {
      const record = byId.get(id(item));
      return record ? { ...item, recordId: record.recordId, isNew: false } : item;
    }),
  };
}

export function useObjectEditorState(
  objectId: string,
  modules: ObjectWorkspaceModules,
  userId: string | null = null,
  nonApplicableModules: readonly WorkspaceModuleId[] = NO_EXCLUDED_MODULES,
): ObjectEditorState {
  const identityKey = JSON.stringify([objectId, userId]);
  const freshSnapshot = useMemo<EditorSnapshot>(() => ({
    objectId,
    baseline: cloneModules(modules),
    draft: cloneModules(modules),
  }), [objectId, userId, modules]);
  const [editorState, setEditorState] = useState<{
    identityKey: string;
    snapshot: EditorSnapshot;
    recoveryConflicts: string[];
    // Monotonic for the whole hook instance: an old request can settle after A→B→A.
    mediaRevision: number;
    mediaClosed: number;
  }>(() => ({ identityKey, snapshot: freshSnapshot, recoveryConflicts: [], mediaRevision: 0, mediaClosed: 0 }));
  const stateMatchesIdentity = editorState.identityKey === identityKey;
  // Our own change wins until a read brings something new (demo keeps returning the old status).
  const readStatus = modules.generalInfo?.status || modules.publication?.status || '';
  const [server, setServer] = useState(() => ({ identityKey, read: readStatus, status: readStatus }));
  if (server.identityKey !== identityKey || server.read !== readStatus) setServer({ identityKey, read: readStatus, status: readStatus });
  // Revision of each rendered draft, so an acknowledgement can date what was sent.
  const draftRevisions = useRef(new WeakMap<ObjectWorkspaceModules, number>());
  useLayoutEffect(() => {
    if (stateMatchesIdentity) draftRevisions.current.set(editorState.snapshot.draft, editorState.mediaRevision);
  }, [stateMatchesIdentity, editorState.snapshot.draft, editorState.mediaRevision]);
  // Do not render the previous account's in-memory draft for even one committed render
  // while the account-change effect is waiting to hydrate the next identity.
  const snapshot = stateMatchesIdentity ? editorState.snapshot : freshSnapshot;
  const nonApplicableKeys = nonApplicableModules.map((module) => MODULE_KEY_MAP[module]);
  const recoveryConflicts = stateMatchesIdentity ? editorState.recoveryConflicts.filter((path) =>
    !nonApplicableKeys.some((key) => path === key || path.startsWith(`${key}.`) || path.startsWith(`${key}[`)),
  ) : [];
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [localDraftFailure, setLocalDraftFailure] = useState<string | null>(null);
  const [recoveredKey, setRecoveredKey] = useState<string | null>(null);
  const unreadLocalDraft = useRef<string | null>(null);
  const catalogSource = useRef({ identityKey, modules });

  useEffect(() => {
    setHydratedKey(null);
    let recoveredSnapshot = freshSnapshot;
    let conflicts: string[] = [];
    let stored: ReturnType<typeof readLocalDraft> = null;
    unreadLocalDraft.current = null;
    try {
      stored = userId ? readLocalDraft(userId, objectId, modules) : null;
    } catch {
      unreadLocalDraft.current = identityKey;
      setLocalDraftFailure(identityKey);
    }
    if (stored) {
      const cleanBase = stripCatalogOptions(modules);
      const merged = mergeDraftAgainstServer(stored.baseline, stored.draft, cleanBase);
      // Keep untouched modules exactly as received. Reattaching stripped catalog
      // fields can reorder object keys, making a pristine section look edited.
      const restored = Object.fromEntries(Object.entries(modules).map(([key, module]) => {
        const id = key as keyof ObjectWorkspaceModules;
        const value = merged.value[id];
        return [key, JSON.stringify(value) === JSON.stringify(cleanBase[id])
          ? freshSnapshot.draft[id]
          : restoreCatalogOptions(value, module, key)];
      })) as unknown as ObjectWorkspaceModules;
      recoveredSnapshot = { objectId, baseline: cloneModules(modules), draft: restored };
      conflicts = [...new Set([...stored.recoveryConflicts, ...merged.conflicts])];
    }
    setRecoveredKey(stored ? identityKey : null);
    setEditorState((prev) => ({ ...prev, identityKey, snapshot: recoveredSnapshot, recoveryConflicts: conflicts }));
    setHydratedKey(identityKey);
  // The hook is mounted per object; modules are the fresh server snapshot for that mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectId, userId]);

  useEffect(() => {
    const previous = catalogSource.current;
    catalogSource.current = { identityKey, modules };
    if (previous.identityKey !== identityKey || previous.modules === modules
      || JSON.stringify(previous.modules) === JSON.stringify(modules)) return;
    // Background vocabulary reads replace choices, not the user's editable
    // values or recovery decisions. Update both sides so a label change alone
    // cannot make a clean module dirty.
    const refresh = (current: ObjectWorkspaceModules): ObjectWorkspaceModules => {
      const values = stripCatalogOptions(current);
      const refreshed = Object.fromEntries(Object.entries(modules).map(([key, module]) => [
        key, restoreCatalogOptions(values[key as keyof ObjectWorkspaceModules], module, key),
      ])) as unknown as ObjectWorkspaceModules;
      // The import helper rebuilds sustainability from its live catalog. A
      // withdrawn choice still carries object data and must remain removable.
      for (const category of current.sustainability?.categories ?? []) {
        const target = refreshed.sustainability.categories.find((item) => item.code === category.code);
        const missing = category.actions.filter((action) =>
          (action.selected || action.note || action.documentId) && !target?.actions.some((item) => item.code === action.code),
        ).map((action) => ({ ...action, disabled: true }));
        if (missing.length === 0) continue;
        if (target) target.actions.push(...missing);
        else refreshed.sustainability.categories.push({ ...category, actions: missing });
      }
      return refreshed;
    };
    setEditorState((previous) => previous.identityKey !== identityKey ? previous : {
      ...previous,
      snapshot: { ...previous.snapshot, baseline: refresh(previous.snapshot.baseline), draft: refresh(previous.snapshot.draft) },
    });
  }, [identityKey, modules]);

  useEffect(() => {
    if (!userId || hydratedKey !== identityKey || !stateMatchesIdentity) return;
    try {
      // Retain edits to a now-inapplicable module in local recovery storage, while the
      // visible dirty/save state below excludes it. No hidden draft data is discarded.
      const isDirty = Object.values(getDirtySections(snapshot)).some(Boolean);
      const key = localDraftKey(userId, objectId);
      if (!isDirty && editorState.recoveryConflicts.length === 0) {
        // A failed initial read cannot establish that the previous copy is
        // dispensable. Do not remove it or rehydrate it later over new typing.
        if (unreadLocalDraft.current === identityKey) return;
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, JSON.stringify({
          schemaVersion: LOCAL_DRAFT_SCHEMA,
          objectId,
          baseline: stripCatalogOptions(snapshot.baseline),
          draft: stripCatalogOptions(snapshot.draft),
          recoveryConflicts: editorState.recoveryConflicts,
          savedAt: new Date().toISOString(),
        }));
        unreadLocalDraft.current = null;
      }
      setLocalDraftFailure(null);
    } catch {
      // Keep the in-memory draft and last stored recovery copy intact. Scope
      // the warning to this account/object until a local operation succeeds.
      setLocalDraftFailure(identityKey);
    }
  }, [identityKey, objectId, snapshot, userId, hydratedKey, stateMatchesIdentity, editorState.recoveryConflicts]);

  const replaceModule = useCallback(<K extends keyof ObjectWorkspaceModules>(key: K, value: ObjectWorkspaceModules[K]) => {
    setEditorState((prev) => {
      const current = prev.identityKey === identityKey ? prev.snapshot : freshSnapshot;
      return { ...prev, identityKey, snapshot: { ...current, draft: { ...current.draft, [key]: value } }, recoveryConflicts: prev.identityKey === identityKey ? prev.recoveryConflicts : [], mediaRevision: prev.mediaRevision + (key === 'media' ? 1 : 0) };
    });
  }, [freshSnapshot, identityKey]);

  const patchModule = useCallback(<K extends keyof ObjectWorkspaceModules>(key: K, patch: Partial<ObjectWorkspaceModules[K]>) => {
    setEditorState((prev) => {
      const current = prev.identityKey === identityKey ? prev.snapshot : freshSnapshot;
      return { ...prev, identityKey, snapshot: { ...current, draft: { ...current.draft, [key]: { ...current.draft[key], ...patch } } }, recoveryConflicts: prev.identityKey === identityKey ? prev.recoveryConflicts : [], mediaRevision: prev.mediaRevision + (key === 'media' ? 1 : 0) };
    });
  }, [freshSnapshot, identityKey]);

  const resetModule = useCallback((key: keyof ObjectWorkspaceModules, options?: { conflictsOnly: boolean }) => {
    setEditorState((prev) => {
      if (key === 'generalInfo' && options?.conflictsOnly) {
        // A delayed decision must not resolve a newer restore or another account's draft.
        if (prev.identityKey !== identityKey || prev.snapshot.baseline !== snapshot.baseline) return prev;
        const belongsToInfo = (path: string) =>
          path === key || path.startsWith('generalInfo.') || path.startsWith('generalInfo[');
        const paths = prev.recoveryConflicts.filter(belongsToInfo);
        if (!paths.length) return prev;
        // Only these two independently editable scalars have field-level resolution.
        // Keep the existing whole-module reset for other shapes and explicit resets.
        if (paths.every((path) => path === 'generalInfo.name' || path === 'generalInfo.commercialVisibility')) {
          const { baseline, draft } = prev.snapshot;
          const generalInfo = { ...draft.generalInfo };
          if (paths.includes('generalInfo.name')) generalInfo.name = baseline.generalInfo.name;
          if (paths.includes('generalInfo.commercialVisibility')) {
            generalInfo.commercialVisibility = baseline.generalInfo.commercialVisibility;
          }
          return {
            ...prev,
            snapshot: { ...prev.snapshot, draft: { ...draft, generalInfo } },
            recoveryConflicts: prev.recoveryConflicts.filter((path) => !belongsToInfo(path)),
          };
        }
      }
      const current = prev.identityKey === identityKey ? prev.snapshot : freshSnapshot;
      const conflicts = prev.identityKey === identityKey ? prev.recoveryConflicts : [];
      const mediaRevision = prev.mediaRevision + (key === 'media' ? 1 : 0);
      return {
        identityKey,
        snapshot: { ...current, draft: { ...current.draft, [key]: cloneModules(current.baseline)[key] } },
        recoveryConflicts: conflicts.filter((path) => path !== key && !path.startsWith(`${key}.`) && !path.startsWith(`${key}[`)),
        mediaRevision,
        mediaClosed: key === 'media' ? mediaRevision : prev.mediaClosed,
      };
    });
  }, [freshSnapshot, identityKey, snapshot.baseline]);

  const commitModules = useCallback((keys: (keyof ObjectWorkspaceModules)[], options?: EditorCommitOptions) => {
    // An unknown clone cannot prove that it left after a local removal.
    const sentRevision = options?.sentModules ? draftRevisions.current.get(options.sentModules) : undefined;
    setEditorState((prev) => {
      // A completed request from another object/account must not reactivate it.
      if (prev.identityKey !== identityKey) return prev;
      const current = prev.snapshot;
      const baseline = { ...current.baseline };
      let draft = current.draft;
      const recoveryConflicts = [...prev.recoveryConflicts];
      const sent = options?.sentModules ?? current.draft;
      const acknowledged = cloneModules(sent);
      const canonicalChildren = new Set<keyof ObjectWorkspaceModules>();
      if (options?.canonicalRooms) {
        for (const key of ['rooms', 'meetingRooms'] as const) {
          if (!keys.includes(key)) continue;
          const rooms = acknowledged[key] as unknown as { items?: Array<Record<string, unknown>>; knownRoomIds?: string[] };
          if (rooms && Array.isArray(rooms.items)) {
            rooms.knownRoomIds = rooms.items
              .map((item) => typeof item.recordId === 'string' ? item.recordId : typeof item.uid === 'string' ? item.uid : '')
              .filter(Boolean);
            rooms.items = rooms.items.map((item) => ({
              ...item,
              recordId: typeof item.recordId === 'string' ? item.recordId : typeof item.uid === 'string' ? item.uid : item.recordId,
              isNew: false,
            }));
            canonicalChildren.add(key);
          }
        }
      }
      if (options?.canonicalPlaces && keys.includes('places')) {
        const places = acknowledged.places as unknown as { items?: Array<Record<string, unknown>>; knownPlaceIds?: string[] };
        if (places && Array.isArray(places.items)) {
          places.knownPlaceIds = places.items
            .map((item) => typeof item.recordId === 'string' ? item.recordId : '')
            .filter(Boolean);
          places.items = places.items.map((item) => ({ ...item, isNew: false }));
          canonicalChildren.add('places');
        }
      }
      for (const key of keys) {
        if (key === 'generalInfo' && options?.nameOnly) {
          baseline.generalInfo = { ...baseline.generalInfo, name: acknowledged.generalInfo.name };
        } else if (key === 'generalInfo' && options?.publicationSettingsOnly) {
          baseline.generalInfo = { ...baseline.generalInfo, commercialVisibility: acknowledged.generalInfo.commercialVisibility };
        } else {
          copyModule(baseline, acknowledged, key);
        }
        if (canonicalChildren.has(key)) {
          // Only records actually sent become canonical. Preserve later edits,
          // additions and deletions while carrying the confirmed IDs forward.
          draft = { ...draft, [key]: rebaseSavedChildren(current.draft[key], acknowledged[key], key === 'places' ? 'knownPlaceIds' : 'knownRoomIds') };
        }
      }
      const media = options?.canonicalModules?.media;
      if (keys.includes('media') && media) {
        baseline.media = media;
        draft = { ...draft, media: rebaseSavedMedia(sent.media, current.draft.media, media) };
      }
      const visitorInformation = options?.canonicalModules?.visitorInformation;
      if (keys.includes('visitorInformation') && visitorInformation) {
        baseline.visitorInformation = visitorInformation;
        const merged = mergeDraftAgainstServer(
          { visitorInformation: sent.visitorInformation },
          { visitorInformation: current.draft.visitorInformation },
          { visitorInformation },
        );
        draft = { ...draft, ...merged.value };
        recoveryConflicts.push(...merged.conflicts);
      }
      const coveredRevision = options?.sentModules ? sentRevision : prev.mediaRevision;
      const mediaClosed = keys.includes('media') && coveredRevision !== undefined
        ? Math.max(prev.mediaClosed, coveredRevision) : prev.mediaClosed;
      return { ...prev, identityKey, snapshot: { ...current, baseline, draft }, recoveryConflicts: [...new Set(recoveryConflicts)], mediaClosed };
    });
  }, [identityKey]);

  const mergeSavedModule = useCallback(<K extends keyof ObjectWorkspaceModules>(key: K, update: (current: ObjectWorkspaceModules[K]) => ObjectWorkspaceModules[K]) => {
    setEditorState((prev) => {
      // Une réponse d’une ancienne fiche/session ne doit pas réactiver son état.
      if (prev.identityKey !== identityKey) return prev;
      const current = prev.snapshot;
      return { ...prev, identityKey, snapshot: { ...current,
        baseline: { ...current.baseline, [key]: update(current.baseline[key]) },
        draft: { ...current.draft, [key]: update(current.draft[key]) },
      }, recoveryConflicts: prev.identityKey === identityKey ? prev.recoveryConflicts : [] };
    });
  // This updater reads the matching current state, not the server snapshot.
  // Keep its identity stable when a refetch only supplies a new gallery readId.
  }, [identityKey]);

  const adoptRestoredModules = useCallback((restored: ObjectWorkspaceModules) => {
    setEditorState((prev) => {
      if (prev.identityKey !== identityKey) return prev;
      const current = prev.snapshot;
      // Match rpc_restore_object_version's exposed canonical fields. In particular,
      // restoration does not replace status, media/CAS, prices or opening hours.
      const restoredInfo = {
        ...current.baseline.generalInfo,
        name: restored.generalInfo.name,
        nameTranslations: { ...restored.generalInfo.nameTranslations },
        businessTimezone: restored.generalInfo.businessTimezone,
        commercialVisibility: restored.generalInfo.commercialVisibility,
        regionCode: restored.generalInfo.regionCode,
        secondaryTypes: [...restored.generalInfo.secondaryTypes],
      };
      const merged = mergeDraftAgainstServer(
        { generalInfo: current.baseline.generalInfo },
        { generalInfo: current.draft.generalInfo },
        { generalInfo: restoredInfo },
      );
      return { ...prev, snapshot: { ...current,
        baseline: { ...current.baseline, generalInfo: restoredInfo },
        draft: { ...current.draft, generalInfo: merged.value.generalInfo },
      }, recoveryConflicts: [...new Set([...prev.recoveryConflicts, ...merged.conflicts])] };
    });
  }, [identityKey]);

  const keepRecoveredDraft = useCallback(() => {
    setEditorState((prev) => prev.identityKey !== identityKey ? prev : { ...prev, recoveryConflicts: [] });
  }, [identityKey]);

  const setSavedStatus = useCallback((status: string) => {
    setServer((prev) => prev.identityKey === identityKey ? { ...prev, status } : prev);
    setEditorState((prev) => {
      if (prev.identityKey !== identityKey) return prev;
      const current = prev.snapshot;
      return {
      ...prev,
      identityKey,
      snapshot: {
      ...current,
      baseline: {
        ...current.baseline,
        generalInfo: { ...current.baseline.generalInfo, status },
        publication: { ...current.baseline.publication, status },
      },
      draft: {
        ...current.draft,
        generalInfo: { ...current.draft.generalInfo, status },
        publication: { ...current.draft.publication, status },
      },
      },
      recoveryConflicts: prev.identityKey === identityKey ? prev.recoveryConflicts : [],
    };
    });
  }, [identityKey]);

  const dirtySections = useMemo(() => getDirtySections(snapshot, nonApplicableModules), [snapshot, nonApplicableModules]);
  const isDirty = useMemo(() => Object.values(dirtySections).some(Boolean), [dirtySections]);

  useEffect(() => {
    if (hydratedKey === identityKey && !isDirty) setRecoveredKey(null);
  }, [hydratedKey, identityKey, isDirty]);

  return { mediaRemovalSignal: { revision: editorState.mediaRevision, closed: editorState.mediaClosed }, localDraftRecovered: isDirty && recoveredKey === identityKey,objectId: snapshot.objectId, draft: snapshot.draft, baseline: snapshot.baseline, dirtySections, isDirty, recoveryConflicts, localDraftUnavailable: localDraftFailure === identityKey, patchModule, replaceModule, resetModule, commitModules, mergeSavedModule, adoptRestoredModules, keepRecoveredDraft, setSavedStatus, serverStatus: server.identityKey === identityKey ? server.status : readStatus, isHydrated: hydratedKey === identityKey };
}
