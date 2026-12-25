import type {
  ObjectWorkspaceMediaItem,
  ObjectWorkspaceMediaModule,
} from '../../../services/object-workspace-parser';

/**
 * Types a user can CREATE from §05 Médias (priority order — new items default to
 * the first available). Documents (brochure_pdf, plan, press_kit…) are uploaded
 * from their owning sections (menu → menus, certificats → labels…) and only
 * remain visible/metadata-editable here.
 */
export const AUTHORABLE_MEDIA_TYPE_CODES: readonly string[] = ['photo', 'video'];

/** Only a photo can be the cover: never a video or a document. */
export function isCoverEligible(item: Pick<ObjectWorkspaceMediaItem, 'typeCode'>): boolean {
  return item.typeCode.toLowerCase() === 'photo';
}

export function findCoverId(items: ObjectWorkspaceMediaItem[]): string | undefined {
  return items.find((item) => item.isMain && isCoverEligible(item))?.id;
}

export function countObjectPhotos(media: ObjectWorkspaceMediaModule): number {
  return media.objectItems.filter(isCoverEligible).length;
}

function draftId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Rewrite `position` from the array order — the saver persists it verbatim. */
function reindexPositions(items: ObjectWorkspaceMediaItem[]): ObjectWorkspaceMediaItem[] {
  return items.map((item, index) => (
    item.position === String(index) ? item : { ...item, position: String(index) }
  ));
}

export function createObjectMediaItem(media: ObjectWorkspaceMediaModule): ObjectWorkspaceMediaItem {
  // Default by AUTHORABLE priority (photo first), not by catalog position.
  const firstType =
    AUTHORABLE_MEDIA_TYPE_CODES
      .map((code) => media.typeOptions.find((option) => option.code === code))
      .find(Boolean) ?? media.typeOptions[0];
  return {
    id: draftId('draft-media'),
    scope: 'object',
    placeId: null,
    scopeLabel: 'Objet',
    typeId: firstType?.id ?? '',
    typeCode: firstType?.code ?? 'photo',
    typeLabel: firstType?.label ?? 'Photo',
    title: '',
    titleTranslations: {},
    description: '',
    descriptionTranslations: {},
    url: '',
    credit: '',
    visibility: 'public',
    position: String(media.objectItems.length),
    width: '',
    height: '',
    rightsExpiresAt: '',
    kind: '',
    isMain: isCoverEligible({ typeCode: firstType?.code ?? 'photo' }) && !media.objectItems.some(isCoverEligible),
    isPublished: true,
    tags: [],
  };
}

export function addObjectMediaItem(media: ObjectWorkspaceMediaModule): ObjectWorkspaceMediaModule {
  return appendObjectMediaItem(media, createObjectMediaItem(media));
}

/** Append a new item; if it is an eligible cover, it becomes the only one. */
export function appendObjectMediaItem(
  media: ObjectWorkspaceMediaModule,
  item: ObjectWorkspaceMediaItem,
): ObjectWorkspaceMediaModule {
  const appended = { ...media, objectItems: [...media.objectItems, { ...item, isMain: false }] };
  return item.isMain ? patchObjectMediaItem(appended, item.id, { isMain: true }) : appended;
}

export function patchObjectMediaItem(
  media: ObjectWorkspaceMediaModule,
  id: string,
  patch: Partial<ObjectWorkspaceMediaItem>,
): ObjectWorkspaceMediaModule {
  const selectedType = patch.typeCode
    ? media.typeOptions.find((option) => option.code === patch.typeCode)
    : null;
  const target = media.objectItems.find((item) => item.id === id);
  // An ineligible target must not uncheck the current cover.
  const takesCover = Boolean(
    patch.isMain && target && isCoverEligible({ typeCode: patch.typeCode ?? target.typeCode }),
  );
  const nextItems = media.objectItems.map((item) => {
    if (item.id !== id) {
      return takesCover ? { ...item, isMain: false } : item;
    }
    const patched = {
      ...item,
      ...patch,
      typeId: selectedType?.id ?? patch.typeId ?? item.typeId,
      typeLabel: selectedType?.label ?? patch.typeLabel ?? item.typeLabel,
    };
    return patched.isMain && !isCoverEligible(patched) ? { ...patched, isMain: false } : patched;
  });
  return { ...media, objectItems: nextItems };
}

export function removeObjectMediaItem(media: ObjectWorkspaceMediaModule, id: string): ObjectWorkspaceMediaModule {
  let nextItems = media.objectItems.filter((item) => item.id !== id);
  if (!findCoverId(nextItems)) {
    const promoted = nextItems.findIndex(isCoverEligible);
    nextItems = nextItems.map((item, index) => {
      const isMain = index === promoted;
      return item.isMain === isMain ? item : { ...item, isMain };
    });
  }
  return { ...media, objectItems: reindexPositions(nextItems) };
}

/** Apply a drag reorder: the new array order becomes the persisted `position`. */
export function reorderObjectMediaItems(
  media: ObjectWorkspaceMediaModule,
  nextItems: ObjectWorkspaceMediaItem[],
): ObjectWorkspaceMediaModule {
  return { ...media, objectItems: reindexPositions(nextItems) };
}
