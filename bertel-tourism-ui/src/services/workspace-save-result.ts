import type { ObjectWorkspaceModules } from './object-workspace-parser';

/** Canonical snapshots returned by module writers that acknowledge persisted values. */
export type WorkspaceSaveResult = Partial<Pick<ObjectWorkspaceModules, 'media' | 'visitorInformation'>>;
