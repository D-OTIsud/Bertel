import type { ObjectWorkspaceTaxonomyModule as Taxonomy } from './object-workspace-parser';
import type { ReferenceCatalogs } from './reference-catalogs';

const domain = 'taxonomy_spu';
const unstaffed = new Set(['drinking_water', 'public_toilets']);
type Row = Record<string, unknown>;
export type CounterEvidence = {
  objectId: string;
  generation: string;
  recordId: string;
  nodeId: string;
  choices: ReadonlyMap<string, string>;
  catalog: WeakSet<ReferenceCatalogs>;
};

function one<T>(rows: readonly T[], test: (row: T) => boolean): T | undefined {
  if (!Array.isArray(rows)) return;
  const values = rows.filter(row => row != null && test(row));
  return values.length === 1 ? values[0] : undefined;
}

function exact(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.trim() === value;
}

// Inspect the original rows before projecting them into a single row per domain.
export function captureCounterEvidence(
  objectId: string, type: string, catalogs: ReferenceCatalogs, links: readonly Row[] | null, nodes: readonly Row[],
): CounterEvidence | undefined {
  if (type !== 'SPU' || !exact(objectId) || !Array.isArray(links) || !Array.isArray(nodes)) return;
  const generation = String(catalogs.vocabularyRelease);
  if (!/^\d+$/.test(generation) || catalogs.failedTables?.some(name =>
    name === 'ref_code' || name === 'ref_code_domain_registry')) return;
  const registry = one(catalogs.tables.ref_code_domain_registry ?? [], row => row.domain === domain);
  if (registry?.object_type !== 'SPU' || registry.is_active !== true || registry.is_taxonomy !== true) return;
  const link = one(links, row => row.domain === domain);
  if (!link || !exact(link.id) || !exact(link.ref_code_id)
    || (Object.hasOwn(link, 'object_id') && link.object_id !== objectId)) return;
  const choices = new Map<string, string>();
  let validSource = false;
  for (const node of nodes) {
    if (node.domain !== domain || !exact(node.id) || !exact(node.code)
      || (node.id !== link.ref_code_id && !unstaffed.has(node.code))) continue;
    if (node.is_active !== true || node.is_assignable !== true
      || (Object.hasOwn(node, 'thesaurus_assignable') && node.thesaurus_assignable !== true)
      || (Object.hasOwn(node, 'thesaurus_lifecycle') && node.thesaurus_lifecycle !== 'active')
      || !one(nodes, other => other.id === node.id || (other.domain === domain && other.code === node.code))) continue;
    if (node.id === link.ref_code_id) validSource = true;
    if (unstaffed.has(node.code)) choices.set(node.id, node.code);
  }
  if (!validSource || !choices.size) return;
  return { objectId, generation, recordId: link.id, nodeId: link.ref_code_id, choices, catalog: new WeakSet([catalogs]) };
}

function assignment(taxonomy: Taxonomy, proof: CounterEvidence) {
  if (taxonomy.unavailableReason || taxonomy.completionCategory?.status !== 'configured') return;
  const group = one(taxonomy.domains, entry => entry.domain === domain);
  const a = group?.assignment;
  if (!a || group?.objectType !== 'SPU' || a.recordId !== proof.recordId) return;
  const option = one(group.nodes, node => node.id === a.nodeId || node.code === a.code);
  if (option?.id !== a.nodeId || option.code !== a.code || !option.isActive || !option.isAssignable) return;
  if (one(taxonomy.completionCategory.assignableNodeIds, id => id === a.nodeId)) return a;
}

export function matchesAssignment(taxonomy: Taxonomy, proof: CounterEvidence): boolean {
  return assignment(taxonomy, proof)?.nodeId === proof.nodeId;
}

export function isUnstaffedCounter(taxonomy: Taxonomy, proof: CounterEvidence): boolean {
  const current = assignment(taxonomy, proof);
  return !!current && proof.choices.get(current.nodeId) === current.code
    && (current.nodeId === proof.nodeId || current.source === 'workspace_taxonomy');
}
