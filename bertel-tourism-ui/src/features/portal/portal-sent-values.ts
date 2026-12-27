/**
 * Les valeurs envoyées qui ne sont pas encore en ligne.
 *
 * Après un rechargement, l'éditeur repart de la fiche PUBLIÉE. Une rubrique envoyée — en
 * vérification, ou acceptée mais pas encore recopiée — y retrouve sa valeur envoyée, base ET
 * brouillon (rien ne devient « à envoyer »), seulement si elle a été gardée telle quelle à
 * l'envoi, que ce même envoi fait toujours foi, et que la fiche en ligne n'a pas bougé
 * depuis. Sinon l'écran montre la version en ligne et le dit ; rien n'est deviné.
 */
import { MODULE_KEY_MAP } from '../object-editor/editor-state';
import { restoreCatalogOptions, stripCatalogOptions } from '../object-editor/io/object-io-serialize';
import type { MySubmission, PortalVisibility } from '../../services/portal';
import type { ArchetypeCode } from '../object-editor/archetypes';
import type { WorkspaceModuleId } from '../../services/object-workspace';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import type { PortalSentEntry, PortalSentSnapshot } from './portal-storage';
import { PORTAL_RUBRICS } from './portal-rubrics';
import { isModuleSubmittable } from './portal-visibility';

/** Le statut d'une rubrique qui attend encore l'office, ou la recopie par l'office. */
const AWAITING = new Set(['pending', 'approved']);

export interface LatestChange {
  submissionId: string;
  status: string;
  submittedAt: string;
}

/** Pour chaque module, le dernier envoi qui le porte : c'est lui qui fait foi. */
export function latestByModule(submissions: MySubmission[]): Map<string, LatestChange> {
  const latest = new Map<string, LatestChange>();
  const newestFirst = [...submissions].sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
  for (const submission of newestFirst) {
    for (const change of submission.changes) {
      if (!change.section || latest.has(change.section)) continue;
      latest.set(change.section, { submissionId: submission.id, status: change.status, submittedAt: submission.submittedAt });
    }
  }
  return latest;
}

/** Un autre appareil a pu envoyer une nouvelle valeur. Ne pas attribuer à cet envoi
 * les lignes d'un ancien instantané, même en attendant le nettoyage du stockage. */
export function matchingSentValues(
  sent: PortalSentSnapshot | null,
  latest: Map<string, LatestChange>,
  justSentId?: string,
): PortalSentSnapshot {
  const matches: PortalSentSnapshot = {};
  for (const [module, entry] of Object.entries(sent ?? {})) {
    if (!entry) continue;
    const change = latest.get(module);
    if (entry.submissionId && entry.submissionId === justSentId && entry.submissionId !== change?.submissionId) {
      matches[module] = entry;
    } else if (change && AWAITING.has(change.status) && (entry.submissionId
      ? entry.submissionId === change.submissionId
      : Date.parse(entry.submittedAt) === Date.parse(change.submittedAt))) {
      matches[module] = entry;
    }
  }
  return matches;
}

/** La tranche d'un module telle qu'on la garde et la compare : sans les catalogues. Les
 *  photos sont exclues : elles ont leurs propres écritures et leur contrôle de version. */
export function sliceOf(modules: ObjectWorkspaceModules, module: string): unknown {
  const key = MODULE_KEY_MAP[module as WorkspaceModuleId];
  if (!key || module === 'media') return undefined;
  const stripped = stripCatalogOptions({ [key]: modules[key] } as unknown as ObjectWorkspaceModules);
  return (stripped as unknown as Record<string, unknown>)[key];
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Les champs portent bien la valeur envoyée (reposée, ou envoyée à l'instant). */
export function holdsSentValue(modules: ObjectWorkspaceModules, module: string, entry: PortalSentEntry | undefined): boolean {
  return entry?.value !== undefined && same(sliceOf(modules, module), entry.value);
}

export function withSentValues(
  server: ObjectWorkspaceModules,
  sent: PortalSentSnapshot | null,
  latest: Map<string, LatestChange>,
  archetype: ArchetypeCode,
  visibility: PortalVisibility,
): ObjectWorkspaceModules {
  let result = server;
  for (const [module, entry] of Object.entries(sent ?? {})) {
    const state = latest.get(module);
    if (!entry?.value || !state || state.submissionId !== entry.submissionId) continue;
    const rubric = PORTAL_RUBRICS.find((item) => item.module === module && item.archetypes.includes(archetype));
    if (!rubric || module === 'media' || !isModuleSubmittable(rubric.module, visibility.maskedModules, visibility.floorModules)
      || rubric.readUnavailableReason(server) || rubric.readStructuralReadOnly?.(server)) continue;
    const published = sliceOf(server, module);
    if (!AWAITING.has(state.status) || !published || !same(published, entry.published)) continue;
    // Un stockage partiel ou d'une autre version ne doit pas rendre le formulaire inutilisable.
    const value = entry.value;
    if (typeof value !== 'object' || Array.isArray(value) || Object.entries(published).some(([field, initial]) => {
      const current = (value as Record<string, unknown>)[field];
      if (Array.isArray(initial)) return !Array.isArray(current) || current.some((item) => item == null);
      return initial !== null && typeof initial === 'object' && (!current || typeof current !== 'object' || Array.isArray(current));
    })) continue;
    const key = MODULE_KEY_MAP[rubric.module];
    result = { ...result, [key]: restoreCatalogOptions(value, server[key], key) };
  }
  return result;
}

/** Les rubriques de l'instantané qui n'ont plus rien à montrer : refusées, reportées sur la
 *  fiche, ou remplacées par un envoi plus récent. Un envoi pas encore relu est gardé. */
export function settledSentModules(sent: PortalSentSnapshot, submissions: MySubmission[], settledAt?: string | null): string[] {
  const latest = latestByModule(submissions);
  return Object.entries(sent).flatMap(([module, entry]) => {
    const state = latest.get(module);
    if (!entry) return [];
    if (!state) return !entry.submissionId && settledAt && Date.parse(settledAt) > Date.parse(entry.submittedAt) ? [module] : [];
    if (entry.submissionId) {
      if (!submissions.some((submission) => submission.id === entry.submissionId)) return [];
      return state.submissionId !== entry.submissionId || !AWAITING.has(state.status) ? [module] : [];
    }
    // Ancien instantané sans identifiant d'envoi : seules les dates le situent.
    return !AWAITING.has(state.status) && Date.parse(state.submittedAt) >= Date.parse(entry.submittedAt) ? [module] : [];
  });
}
