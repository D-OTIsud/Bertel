import type { QueryClient } from '@tanstack/react-query';
import type { WorkspaceModuleId } from '../../services/object-workspace';
import type { PendingChangeItem } from '../../types/domain';
import { MODULE_TARGET_TABLE } from '../object-editor/contributor-proposal';
import { MODULE_LABEL } from '../object-editor/save-issues';
import { buildQueue, isPending } from './moderation-queue';

/** Navigation only. Never infer the writer, mode of approval or value to save from a label. */
export function suggestionModule(item: PendingChangeItem): WorkspaceModuleId | undefined {
  if (item.field === 'lieu_dit') return 'location';
  if (item.field === 'description') return 'descriptions';
  const modules = Object.keys(MODULE_LABEL) as WorkspaceModuleId[];
  const targets = modules.filter((key) => MODULE_TARGET_TABLE[key] === item.targetTable);
  if (targets.length === 1) return targets[0];
  return modules.find((key) => MODULE_LABEL[key] === item.field);
}

export function moderationEditorHref(objectId: string, suggestionId: string, scoped: boolean): string {
  const params = new URLSearchParams({ fromModeration: suggestionId });
  if (scoped) params.set('scope', 'object');
  return `/objects/${encodeURIComponent(objectId)}/edit?${params}`;
}

/** Fixed local destination. The URL carries IDs only, no field values or arbitrary redirect. */
export function moderationReturnHref(objectId: string, params: URLSearchParams): string | null {
  const suggestion = params.get('fromModeration');
  if (!suggestion) return null;
  const query = new URLSearchParams();
  if (params.get('scope') === 'object') query.set('object', objectId);
  query.set('suggestion', suggestion);
  return `/moderation?${query}`;
}

export function moderationVisit(client: QueryClient, objectId: string, params: URLSearchParams) {
  const href = moderationReturnHref(objectId, params);
  if (!href) return null;
  const scope = params.get('scope') === 'object' ? objectId : null;
  const items = client.getQueryData<PendingChangeItem[]>(['pending-changes', 'pending', scope]);
  const order = buildQueue(items ?? []).flatMap((entry) => entry.kind === 'item' ? [entry.item] : entry.group.items);
  const index = order.findIndex((item) => item.id === params.get('fromModeration') && item.objectId === objectId
    && item.manualApply === true && isPending(item));
  const item = order[index];
  // A reload can lose the session cache. Keep the return path without reconstructing a suggestion.
  return { href, item, position: index + 1, total: order.length, module: item && suggestionModule(item) };
}
