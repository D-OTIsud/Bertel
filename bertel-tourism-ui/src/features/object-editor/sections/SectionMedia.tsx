import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { PhotoVariantImage } from '@/components/common/PhotoVariantImage';
import { MoreHorizontal, Pencil, Star, Trash2 } from 'lucide-react';
import { Fs, SortableGrid } from '../primitives';
import type { SectionProps } from './section-types';
import type { ObjectWorkspaceMediaItem } from '../../../services/object-workspace-parser';
import {
  AUTHORABLE_MEDIA_TYPE_CODES,
  appendObjectMediaItem,
  countObjectPhotos,
  createObjectMediaItem,
  findCoverId,
  isCoverEligible,
  patchObjectMediaItem,
  removeObjectMediaItem,
  reorderObjectMediaItems,
} from './media-items';
import { MediaEditModal } from '../widgets/MediaEditModal';
import { ModuleUnavailableNotice } from './blocks/block-notes';
import { usePrinting } from '../primitives/usePrinting';
import { photoTargetFor } from '../editor-completion';
import { normalizePlaceVisibility } from '../visibility-vocab';

function isVisualMedia(item: ObjectWorkspaceMediaItem) {
  const text = `${item.typeCode} ${item.typeLabel} ${item.kind}`.toLowerCase();
  return ['image', 'photo', 'visuel', 'cover'].some((token) => text.includes(token));
}

/** Unpublished or non-public media stay on screen and off paper. */
function isInternalMedia(item: ObjectWorkspaceMediaItem) {
  return !item.isPublished || normalizePlaceVisibility(item.visibility) !== 'public';
}

function mediaBadge(item: ObjectWorkspaceMediaItem) {
  const code = (item.typeCode || item.kind || 'DOC').toUpperCase();
  return code.slice(0, 3);
}

function titleFallback(item: ObjectWorkspaceMediaItem) {
  if (item.title) return item.title;
  return fileName(item.url) || 'sans titre';
}

/** File name only: never the query (signature), fragment, host or inline data. */
function fileName(url: string) {
  if (!url || /^(data|blob):/i.test(url)) return '';
  const last = url.split(/[?#]/)[0].replace(/^([a-z][a-z\d+.-]*:)?\/\/[^/]*/i, '').split('/').pop() ?? '';
  try {
    return decodeURIComponent(last).split(/[?#]/)[0];
  } catch {
    return last;
  }
}

/** A removal from the draft that can still be undone. */
interface PendingRemoval {
  /** `commitModules` is stable for one object + account: it identifies the editor session. */
  scope: SectionProps['editor']['commitModules'];
  /** Draft media the item was removed from. */
  source: SectionProps['editor']['draft']['media'];
  /** Whether the last save knows the item. */
  persisted: boolean;
  /** Media revision displayed just before the removal. */
  revision: number;
  item: ObjectWorkspaceMediaItem;
  /** Ids in display order, including the items already pending removal. */
  order: string[];
  wasMain: boolean;
  /** Main media right after the removal: if it changed since, the newer choice wins. */
  mainAfter: string | undefined;
}

/** Puts `id` back into `ids` next to its former neighbours. */
function insertAt(ids: string[], id: string, order: string[]) {
  const rank = order.indexOf(id);
  const before = order.slice(0, rank).reverse().find((other) => ids.includes(other));
  const after = order.slice(rank + 1).find((other) => ids.includes(other));
  const index = before !== undefined ? ids.indexOf(before) + 1 : after !== undefined ? ids.indexOf(after) : ids.length;
  return [...ids.slice(0, index), id, ...ids.slice(index)];
}

function MediaTileActions({ id, name, onEdit, children }: {
  id: string;
  name: string;
  onEdit: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const moreRef = useRef<HTMLButtonElement>(null);

  return (
    <div
      className="media-tile__act"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        moreRef.current?.focus();
      }}
    >
      <button type="button" className="media-tile__edit" aria-label={`Modifier le média ${name}`} onClick={onEdit}>
        <Pencil size={16} aria-hidden="true" />
        Modifier
      </button>
      <button
        ref={moreRef}
        type="button"
        className="media-tile__more"
        data-focus={`more:${id}`}
        aria-label={`Plus d’options pour ${name}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
        Plus
      </button>
      {open && (
        <div id={panelId} className="media-tile__options" role="group" aria-label={`Options pour ${name}`}>
          <span className="media-tile__options-name">{name}</span>
          {children}
        </div>
      )}
    </div>
  );
}

export function SectionMedia({ editor, permissions: _permissions, objectId, archetype, folded, typeCode }: SectionProps) {
  const media = editor.draft.media;
  const [editing, setEditing] = useState<string | null>(null);
  // In-memory draft for the "+ Ajouter un média" flow. The new item lives here
  // until the user saves, so a Cancel leaves the editor's media module
  // untouched (no phantom tile in the grid). Existing-item edits still go
  // through patchObjectMediaItem against the live module.
  const [draftNewItem, setDraftNewItem] = useState<ObjectWorkspaceMediaItem | null>(null);
  const [removals, setRemovals] = useState<PendingRemoval[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  // Control to focus once it exists (the focused one is about to disappear).
  const focusTarget = useRef<string | null>(null);

  useEffect(() => {
    if (!focusTarget.current || !rootRef.current) return;
    const target = Array.from(rootRef.current.querySelectorAll<HTMLElement>('[data-focus]')).find(
      (element) => element.dataset.focus === focusTarget.current,
    );
    if (!target) return;
    target.focus();
    focusTarget.current = null;
  });

  // Drop, during render, removals that were saved, discarded or belong to another session.
  const baselineMedia = editor.baseline.media;
  const baselineIds = new Set(baselineMedia.objectItems.map((m) => m.id));
  const synced = removals.flatMap((removal) => {
    if (removal.scope !== editor.commitModules) return [];
    // A save gives new media their final id.
    const rename = (id: string) => {
      const created = removal.source.galleryWriteBaseline?.createdIds?.[id];
      return created && baselineIds.has(created) ? created : id;
    };
    const id = rename(removal.item.id);
    if (media !== removal.source && media.objectItems.some((m) => m.id === id)) return [];
    // Still in the acknowledgement: the save left before this removal.
    const persisted = baselineIds.has(id);
    // A never-sent addition closes only on a later save or a media reset.
    if (!persisted && (removal.persisted || (editor.mediaRemovalSignal?.closed ?? 0) > removal.revision)) return [];
    const order = removal.order.map(rename);
    const mainAfter = removal.mainAfter && rename(removal.mainAfter);
    const unchanged = persisted === removal.persisted && mainAfter === removal.mainAfter
      && order.every((other, index) => other === removal.order[index]);
    return [unchanged ? removal : { ...removal, item: { ...removal.item, id }, order, mainAfter, persisted }];
  });
  if (synced.length !== removals.length || synced.some((removal, index) => removal !== removals[index])) {
    setRemovals(synced);
  }
  const pendingRemovals = synced.filter((removal) => !media.objectItems.some((m) => m.id === removal.item.id));
  const currentMain = findCoverId(media.objectItems);
  // A main photo changed since a removal supersedes what that removal could restore.
  const coverAware = pendingRemovals.map((r) => (r.wasMain && r.mainAfter !== currentMain ? { ...r, wasMain: false } : r));

  const naturalSite = typeCode === 'PNA';
  // Sur papier, la pastille d'en-tête ne compte que les médias publics.
  const printing = usePrinting();
  const counted = printing ? { ...media, objectItems: media.objectItems.filter((item) => !isInternalMedia(item)) } : media;
  const photoCount = naturalSite ? countObjectPhotos(counted) : counted.objectItems.filter(isVisualMedia).length;
  const authorableTypeOptions = media.typeOptions.filter((option) =>
    AUTHORABLE_MEDIA_TYPE_CODES.includes(option.code),
  );
  const recommended = photoTargetFor(archetype, typeCode);
  const unavailable = Boolean(media.unavailableReason);
  const pillTone = unavailable || photoCount < recommended ? 'warn' : 'ok';
  const pillLabel = unavailable
    ? 'Indisponible'
    : photoCount >= recommended
      ? `${photoCount} photo(s)`
      : `${photoCount} / ${recommended}`;

  function handleAdd() {
    const item = createObjectMediaItem(media);
    setDraftNewItem(item);
    setEditing(item.id);
  }

  // Draft only: no file is ever deleted here.
  function handleDelete(item: ObjectWorkspaceMediaItem) {
    const next = removeObjectMediaItem(media, item.id);
    const mainAfter = findCoverId(next.objectItems);
    // A cover inherited from an earlier pending removal still belongs to that one.
    const inherited = coverAware.some((r) => r.wasMain && r.mainAfter === item.id);
    const order = pendingRemovals.reduceRight(
      (ids, r) => (ids.includes(r.item.id) ? ids : insertAt(ids, r.item.id, r.order)),
      media.objectItems.map((m) => m.id),
    );
    setRemovals([
      ...coverAware.map((r) => (r.wasMain && r.mainAfter === item.id ? { ...r, mainAfter } : r)),
      {
        scope: editor.commitModules,
        source: media,
        persisted: baselineIds.has(item.id),
        revision: editor.mediaRemovalSignal?.revision ?? 0,
        item,
        order,
        wasMain: item.isMain && isCoverEligible(item) && !inherited,
        mainAfter,
      },
    ]);
    focusTarget.current = `undo:${item.id}`;
    editor.replaceModule('media', next);
  }

  // Re-inserts into the CURRENT draft, so later edits are kept.
  function handleUndo(removal: PendingRemoval) {
    const { id } = removal.item;
    // A gallery with a restored photo gets a main photo again.
    const restoreMain = isCoverEligible(removal.item)
      && (!currentMain || (removal.wasMain && currentMain === removal.mainAfter));
    const restored = { ...removal.item, isMain: false };
    const items = insertAt(media.objectItems.map((m) => m.id), id, removal.order).map(
      (itemId) => media.objectItems.find((m) => m.id === itemId) ?? restored,
    );
    const next = reorderObjectMediaItems({ ...media, objectItems: items }, items);
    setRemovals(
      coverAware
        .filter((r) => r.item.id !== id)
        // The original main photo can still take over from this stand-in.
        .map((r) => (restoreMain && !currentMain && r.wasMain ? { ...r, mainAfter: id } : r)),
    );
    focusTarget.current = `more:${id}`;
    editor.replaceModule('media', restoreMain ? patchObjectMediaItem(next, id, { isMain: true }) : next);
  }

  function handleSetCover(id: string) {
    // An explicit choice must survive a later undo.
    setRemovals(pendingRemovals.map((r) => ({ ...r, wasMain: false })));
    focusTarget.current = `more:${id}`;
    editor.replaceModule('media', patchObjectMediaItem(media, id, { isMain: true }));
  }

  // Resolve the item the modal is editing: an existing saved item, or — if the
  // user just clicked "+ Ajouter un média" — the in-memory draft that has not
  // yet been appended to the module.
  const editingItem = editing
    ? media.objectItems.find((m) => m.id === editing) ?? draftNewItem
    : null;

  return (
    <Fs
      num="05"
      title={archetype === 'ITI' ? 'Photos & vidéos' : 'Médias'}
      sub={naturalSite ? 'Photos et vidéos du site' : archetype === 'ITI' ? 'Paysages, accès et points d’intérêt du parcours — les photos des étapes se rattachent depuis la rubrique « Tracé, étapes & praticabilité »' : "Photos (≥ 4 recommandées) et vidéos — les documents (menus, certificats…) s'ajoutent depuis leurs sections"}
      folded={folded}
      pill={{ tone: pillTone, label: pillLabel }}
    >
      {/* R1 no-clobber: a failed load renders the notice INSTEAD of an empty grid —
          editing an empty grid born from a failure would delete every media row on
          save (the saver also throws on this reason, defense-in-depth). */}
      {unavailable && <ModuleUnavailableNotice reason={media.unavailableReason as string} />}

      {!unavailable && (
      <div ref={rootRef}>
      {pendingRemovals.map((removal) => (
        // Commande en cours, avec le titre ou le nom de fichier d'un média peut-être interne : écran seulement.
        <div key={removal.item.id} className="media-removal" data-print-hide>
          <span role="status">« {titleFallback(removal.item)} » sera retiré à l’enregistrement.</span>
          <button type="button" data-focus={`undo:${removal.item.id}`} onClick={() => handleUndo(removal)}>
            Annuler le retrait
          </button>
        </div>
      ))}
      <SortableGrid
        items={media.objectItems}
        getId={(item) => item.id}
        className="media-grid"
        isInternal={isInternalMedia}
        onReorder={(next) => editor.replaceModule('media', reorderObjectMediaItems(media, next))}
        renderItem={(item, index, handle) => (
          <article className="media-tile">
            <div className="media-tile__preview">
              {isVisualMedia(item) && item.url ? (
                <PhotoVariantImage size="small" loading="lazy" decoding="async" src={item.url} alt={item.description || item.title || 'Média'} />
              ) : (
                <div className="media-tile__badge">{mediaBadge(item)}</div>
              )}
              <div className="media-tile__handle" data-print-hide>{handle}</div>
            </div>
            <div className="media-tile__meta">
              {item.isMain && <span className="media-tile__cover">Photo principale</span>}
              {/* Le rang compte aussi les médias internes : aide au tri, écran seulement. */}
              <span className="media-tile__position" data-print-hide>{index + 1} sur {media.objectItems.length}</span>
            </div>
            <div className="media-tile__info">
              <span className="media-tile__type">{item.typeLabel}</span>
              <span className="media-tile__name">{titleFallback(item)}</span>
            </div>
            <MediaTileActions id={item.id} name={titleFallback(item)} onEdit={() => setEditing(item.id)}>
              <button
                type="button"
                className={`cover-btn${item.isMain ? ' is-on' : ''}`}
                aria-label={item.isMain ? 'Photo de couverture actuelle' : 'Définir comme photo de couverture'}
                aria-pressed={item.isMain}
                // The cover feeds object.cached_main_image_url (the card image):
                // a video can never be the cover (the cache pick is photo-shaped).
                disabled={item.isMain || !isCoverEligible(item)}
                title={!isCoverEligible(item) ? 'La photo de couverture doit être une photo' : undefined}
                onClick={() => handleSetCover(item.id)}
              >
                <Star size={16} fill={item.isMain ? 'currentColor' : 'none'} aria-hidden="true" />
                {item.isMain ? 'Photo de couverture actuelle' : 'Définir comme photo de couverture'}
              </button>
              <button
                type="button"
                className="media-tile__remove"
                aria-label={`Retirer le média ${titleFallback(item)}`}
                onClick={() => handleDelete(item)}
              >
                <Trash2 size={16} aria-hidden="true" />
                Retirer le média
              </button>
            </MediaTileActions>
          </article>
        )}
      />
      </div>
      )}

      {!unavailable && (
      <button type="button" className="rep-add" onClick={handleAdd}>
        + Ajouter un média
      </button>
      )}

      {editing && editingItem && objectId && (
        <MediaEditModal
          open
          media={editingItem}
          // Only authorable types are offered (documents are created from their owning
          // sections); an existing document item renders its type read-only in the modal.
          typeOptions={authorableTypeOptions}
          languages={editor.draft.descriptions.availableLanguages}
          objectId={objectId}
          onClose={() => {
            setEditing(null);
            setDraftNewItem(null);
          }}
          onSave={(updated) => {
            if (draftNewItem && draftNewItem.id === updated.id) {
              // First save for a freshly created draft: append it now.
              // A default cover (not an explicit choice) is only a stand-in for a removed one.
              if (draftNewItem.isMain && updated.isMain && !currentMain) {
                setRemovals(coverAware.map((r) => (r.wasMain ? { ...r, mainAfter: updated.id } : r)));
              }
              editor.replaceModule('media', appendObjectMediaItem(media, updated));
            } else {
              // Editing an existing saved item: patch in place.
              // Checking the cover here is an explicit choice, like the grid button.
              const previous = media.objectItems.find((m) => m.id === updated.id);
              if (previous && !previous.isMain && updated.isMain && isCoverEligible(updated)) {
                setRemovals(pendingRemovals.map((r) => ({ ...r, wasMain: false })));
              }
              editor.replaceModule('media', patchObjectMediaItem(media, updated.id, updated));
            }
            setEditing(null);
            setDraftNewItem(null);
          }}
        />
      )}
    </Fs>
  );
}
