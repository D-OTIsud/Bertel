import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  invalidateObjectWorkspaceCaches,
  saveWorkspaceModule,
  type SaveWorkspaceModuleInput,
} from '../../hooks/useExplorerQueries';
import type { ObjectWorkspacePermissions, WorkspaceModuleId } from '../../services/object-workspace';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import { submitPendingChange } from '../../services/moderation';
import { pingNotifyDrain } from '../../services/notification-delivery';
import { workspaceSaveBlockedReason } from '../../services/object-workspace-safety';
import { buildVisitorInformationChanges, type VisitorInformationChanges } from '../../services/object-visitor-information';
import { MODULE_KEY_MAP } from './editor-state';
import { buildContributorSubmission } from './contributor-proposal';
import { readWriteCompatibility, type WriteCompatibility } from '../../services/write-compatibility';
import { useSessionStore } from '../../store/session-store';

export interface SaveBatchPlan {
  /** Modules written directly via the per-module save-RPC (canonical writer). */
  writable: WorkspaceModuleId[];
  /** P1.3 — modules routed to the moderation proposal flow (contributor, no direct canonical write). */
  proposals: WorkspaceModuleId[];
  blocked: { module: WorkspaceModuleId; reason: string }[];
}

/**
 * Pure: split the dirty modules into direct writes, moderation proposals, and blocked.
 *
 * Registry-inapplicable modules are excluded from the batch. An applicable module that is
 * missing or degraded is blocked before either write path, including moderation.
 * When `canWriteCanonicalDirect` is false, every remaining dirty module is routed to a proposal
 * (the backend `user_can_write_object_canonical` gate is the real security on apply). When
 * the caller IS a canonical writer, identity edits require explicit direct access. Otherwise the
 * historical split permits either direct write or proposal preparation.
 */
export function planSaveBatch(
  dirtyModules: WorkspaceModuleId[],
  permissions: ObjectWorkspacePermissions,
  canWriteCanonicalDirect = true,
  draft?: ObjectWorkspaceModules,
  baseline?: ObjectWorkspaceModules,
  nonApplicableModules: readonly WorkspaceModuleId[] = [],
): SaveBatchPlan {
  const writable: WorkspaceModuleId[] = [];
  const proposals: WorkspaceModuleId[] = [];
  const blocked: { module: WorkspaceModuleId; reason: string }[] = [];

  for (const module of dirtyModules) {
    // This list comes from the workspace's type/facet registry, not from read errors
    // or permission denials. Inapplicable sections must never be written or proposed.
    if (nonApplicableModules.includes(module)) continue;
    const key = MODULE_KEY_MAP[module];
    const unavailable = workspaceSaveBlockedReason(module, draft?.[key])
      ?? (baseline ? workspaceSaveBlockedReason(module, baseline[key]) : null);
    if (unavailable) {
      blocked.push({ module, reason: unavailable });
      continue;
    }
    if (!canWriteCanonicalDirect) {
      // Contributor: only safely loaded edits become proposals, regardless of permission flags.
      proposals.push(module);
      continue;
    }
    const access = permissions[MODULE_KEY_MAP[module]];
    const identity = module === 'general-info' || module === 'publication';
    if (access?.canDirectWrite || (!identity && access?.canPrepareProposal)) {
      writable.push(module);
    } else {
      blocked.push({ module, reason: access?.disabledReason ?? 'Lecture seule' });
    }
  }
  return { writable, proposals, blocked };
}

export interface EditorSaveResult {
  canonicalModules?: import('../../services/workspace-save-result').WorkspaceSaveResult;
  /** Modules persisted directly (canonical writer). */
  saved: WorkspaceModuleId[];
  /** P1.3 — modules submitted to the moderation queue as pending changes (contributor). */
  submitted: WorkspaceModuleId[];
  failed: { module: WorkspaceModuleId; message: string; nums?: string[] }[];
  blocked: { module: WorkspaceModuleId; reason: string }[];
}

export interface EditorSaveOptions {
  nonApplicableModules?: readonly WorkspaceModuleId[];
  /** False ⇒ contributor: route every dirty module to the moderation proposal flow. Default true. */
  canWriteCanonicalDirect?: boolean;
  /** Saved snapshot used to build the before/after diff stored on each proposal. Defaults to draft. */
  baseline?: ObjectWorkspaceModules;
  /** A local editor baseline alone may include a submitted proposal. */
  loadedEvent?: ObjectWorkspaceModules['event'];
}

/** Builds the discriminated save-mutation argument for one module. */
function buildSaveArg(
  module: WorkspaceModuleId,
  draft: ObjectWorkspaceModules,
  permissions: ObjectWorkspacePermissions,
  baseline: ObjectWorkspaceModules,
  writable: readonly WorkspaceModuleId[],
  loadedEvent?: ObjectWorkspaceModules['event'],
): SaveWorkspaceModuleInput {
  switch (module) {
    case 'descriptions':
      return {
        moduleId: 'descriptions',
        value: draft.descriptions,
        canEditCanonical: permissions.descriptions.canEditCanonical,
        canEditOrgEnrichment: permissions.descriptions.canEditOrgEnrichment,
      };
    case 'media':
      return {
        moduleId: 'media',
        value: draft.media,
        canEditPlaceMedia: permissions.media.canEditPlaceMedia,
      };
    case 'general-info':
    case 'publication':
      return {
        moduleId: 'general-info', value: draft.generalInfo,
        expected: {
          ...(writable.includes('general-info') ? { name: baseline.generalInfo.name } : {}),
          ...(writable.includes('publication') ? { commercialVisibility: baseline.generalInfo.commercialVisibility } : {}),
        },
      };
    case 'event':
      return {
        moduleId: 'event', value: draft.event,
        ...(loadedEvent && baseline !== draft ? { baseline: baseline.event, loadedEvent } : {}),
      };
    case 'visitor-information':
      return { moduleId: module, value: draft.visitorInformation, baseline: baseline.visitorInformation };
    default:
      return { moduleId: module, value: draft[MODULE_KEY_MAP[module]] } as unknown as SaveWorkspaceModuleInput;
  }
}

function visitorInformationDependencies(patch: VisitorInformationChanges['patch']): WorkspaceModuleId[] {
  const dependencies: WorkspaceModuleId[] = [];
  if ('visit_no_offer' in patch) dependencies.push('characteristics');
  if ('sustainability_not_applicable' in patch) dependencies.push('sustainability');
  if ('wheelchair_access' in patch) dependencies.push('distinctions');
  if (patch.no_public_contact === true) dependencies.push('contacts');
  return dependencies;
}

/**
 * Batched global save: persists every dirty, writable module via the existing per-module RPC, and
 * (P1.3) submits every contributor proposal via `api.submit_pending_change`. Partial success is
 * supported — a failed module keeps its error and stays dirty while the others commit/submit.
 *
 * Independent modules of a batch save in parallel: each module writes its own tables (the only shared
 * RPC, `save_object_commercial`, receives disjoint payload keys from §07 and §13), so the batch
 * costs one round-trip of wall-clock instead of N sequential ones. The caches refresh ONCE at
 * the end, fire-and-forget — the old per-module await of the full workspace refetch was the
 * main save latency, and the editor snapshot (init-once) never consumes that refetch.
 */
export function useEditorSave(objectId: string) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);

  const save = useCallback(
    async (
      dirtyModules: WorkspaceModuleId[],
      permissions: ObjectWorkspacePermissions,
      draft: ObjectWorkspaceModules,
      options: EditorSaveOptions = {},
    ): Promise<EditorSaveResult> => {
      const canWriteCanonicalDirect = options.canWriteCanonicalDirect ?? true;
      const baseline = options.baseline ?? draft;
      const plan = planSaveBatch(dirtyModules, permissions, canWriteCanonicalDirect, draft, baseline, options.nonApplicableModules);
      const saved: WorkspaceModuleId[] = [];
      const canonicalModules: import('../../services/workspace-save-result').WorkspaceSaveResult = {};
      const submitted: WorkspaceModuleId[] = [];
      const failed: EditorSaveResult['failed'] = [];
      setSaving(true);
      try {
        let compatibility: WriteCompatibility | undefined;
        if (!useSessionStore.getState().demoMode && (plan.writable.length > 0 || plan.proposals.length > 0)) {
          compatibility = await readWriteCompatibility();
          if (!compatibility.compatible) {
            const reason = compatibility.reason ?? 'Écriture bloquée : vérification de compatibilité impossible.';
            return {
              saved,
              submitted,
              failed: [...plan.writable, ...plan.proposals].map((module) => ({ module, message: reason })),
              blocked: plan.blocked,
            };
          }
        }
        const visitorModule = 'visitor-information';
        const { patch } = buildVisitorInformationChanges(baseline.visitorInformation, draft.visitorInformation);
        const dependencies = visitorInformationDependencies(patch);
        const visitorFailureSections = 'no_public_contact' in patch && Object.keys(patch).length === 1
          ? { nums: ['03'] }
          : {};
        const blockedDependency = (completed: readonly WorkspaceModuleId[]) =>
          dependencies.some((module) => dirtyModules.includes(module) && !completed.includes(module));
        // Both logical sections share one conditional update and one receipt.
        let identityWrite: ReturnType<typeof saveWorkspaceModule> | undefined;
        const saveModule = (module: WorkspaceModuleId) => {
          const identity = module === 'general-info' || module === 'publication';
          if (identity && identityWrite) return identityWrite;
          const input = buildSaveArg(module, draft, permissions, baseline, plan.writable, options.loadedEvent);
          const write = saveWorkspaceModule(objectId, input, compatibility);
          if (identity) identityWrite = write;
          return write;
        };
        const independentWrites = plan.writable.filter((module) => module !== visitorModule);
        const writes = await Promise.allSettled(
          independentWrites.map(saveModule),
        );
        writes.forEach((result, index) => {
          const module = independentWrites[index];
          if (result.status === 'fulfilled') {
            saved.push(module);
            if (result.value) Object.assign(canonicalModules, result.value);
          } else {
            failed.push({
              module,
              message: result.reason instanceof Error ? result.reason.message : 'Échec de sauvegarde.',
            });
          }
        });
        if (plan.writable.includes(visitorModule)) {
          // A negative answer is checked against the current persisted facts.
          // Apply same-batch changes to those facts first, or keep the answer dirty.
          try {
            if (blockedDependency(saved)) {
              throw new Error('Enregistrez d’abord les modifications des rubriques associées à ces réponses.');
            }
            const result = await saveModule(visitorModule);
            saved.push(visitorModule);
            if (result) Object.assign(canonicalModules, result);
          } catch (reason) {
            failed.push({
              module: visitorModule,
              message: reason instanceof Error ? reason.message : 'Échec de sauvegarde.',
              ...visitorFailureSections,
            });
          }
        }

        const submitModule = (module: WorkspaceModuleId) =>
          submitPendingChange(buildContributorSubmission(objectId, module, baseline, draft));
        const independentProposals = plan.proposals.filter((module) => module !== visitorModule);
        const submissions = await Promise.allSettled(
          independentProposals.map(submitModule),
        );
        submissions.forEach((result, index) => {
          const module = independentProposals[index];
          if (result.status === 'fulfilled') {
            submitted.push(module);
          } else {
            failed.push({
              module,
              message: result.reason instanceof Error ? result.reason.message : 'Échec de la soumission.',
            });
          }
        });
        if (plan.proposals.includes(visitorModule)) {
          try {
            if (blockedDependency(submitted)) {
              throw new Error('Soumettez d’abord les modifications des rubriques associées à ces réponses.');
            }
            await submitModule(visitorModule);
            submitted.push(visitorModule);
          } catch (reason) {
            failed.push({
              module: visitorModule,
              message: reason instanceof Error ? reason.message : 'Échec de la soumission.',
              ...visitorFailureSections,
            });
          }
        }
      } finally {
        setSaving(false);
      }
      // Proposals don't touch the object's rows — only direct writes need the cache refresh.
      if (saved.length > 0) {
        invalidateObjectWorkspaceCaches(queryClient, objectId);
      }
      if (submitted.length > 0) {
        void queryClient.invalidateQueries({ queryKey: ['pending-changes'] });
        // Preserve the deployed one-shot notification for a settled proposal batch.
        void pingNotifyDrain();
      }
      return { saved, submitted, failed, blocked: plan.blocked, ...(Object.keys(canonicalModules).length ? { canonicalModules } : {}) };
    },
    [queryClient, objectId],
  );

  return { save, saving };
}
