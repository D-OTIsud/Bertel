'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Pencil, X } from 'lucide-react';
import { sessionQueryScopeKey } from '../../app/session-query-cache';
import { getObjectWorkspacePermissions } from '../../services/object-workspace';
import { getObjectResource } from '../../services/rpc';
import { useSessionStore } from '../../store/session-store';
import type { PendingChangeItem } from '../../types/domain';
import { getArchetypeMeta } from '../object-editor/archetypes';
import { MODULE_KEY_MAP } from '../object-editor/editor-state';
import { isPending, rubricLabel } from './moderation-queue';
import { rememberEditorOrigin } from '../object-editor/editor-origin';
import { moderationEditorHref, moderationReturnHref, suggestionModule } from './moderation-visit';

interface PreviewProps {
  item: PendingChangeItem;
  objectId: string;
  items: PendingChangeItem[];
  scoped: boolean;
  onDismiss: () => void;
}

export function ModerationPreview({ item, objectId, items, scoped, onDismiss }: PreviewProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const scope = useSessionStore(sessionQueryScopeKey);
  const canEdit = useSessionStore((session) => session.canEditObjects);
  const languages = useSessionStore((session) => session.langPrefs);
  const manual = isPending(item) && item.manualApply === true;
  const siblings = items.filter((other) => other.objectId === objectId);
  const read = useQuery({
    queryKey: ['moderation-preview', scope, objectId, languages],
    queryFn: () => getObjectResource(objectId, languages),
    retry: false,
    gcTime: 0,
  });
  const readable = read.isSuccess && read.data.id === objectId && Boolean(read.data.type);
  const checkWrite = readable && manual && canEdit && Boolean(getArchetypeMeta(read.data?.type));
  const access = useQuery({
    queryKey: ['moderation-editor-access', scope, objectId],
    queryFn: () => getObjectWorkspacePermissions(objectId),
    enabled: checkWrite,
    retry: false,
    gcTime: 0,
  });
  const moduleId = suggestionModule(item);
  const writable = checkWrite && access.isSuccess && access.data.generalInfo.canDirectWrite
    && (!moduleId || access.data[MODULE_KEY_MAP[moduleId]]?.canDirectWrite);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog ref={ref} className="mod-preview" aria-labelledby="mod-preview-title" onClose={onDismiss}>
      <header>
        <div>
          <span className="eyebrow">Aperçu de la fiche</span>
          <h1 id="mod-preview-title">{readable ? read.data?.name : item.objectName}</h1>
        </div>
        <button type="button" className="ghost-button" onClick={() => ref.current?.close()}>
          <X size={16} aria-hidden="true" /> Fermer
        </button>
      </header>
      <div className="mod-preview-body">
        {read.isPending ? (
          <p role="status">Chargement de la fiche…</p>
        ) : !readable ? (
          <p role="alert">Cette fiche est indisponible ou vous n’avez pas accès à son contenu.</p>
        ) : (
          <>
            <p>Ouvert depuis la suggestion sur {rubricLabel(item)} · {item.author} · {item.submittedAt}</p>
            <h2>Sur cette fiche</h2>
            <dl>
              {siblings.map((other) => (
                <div key={other.id} className={other.id === item.id ? 'mod-current' : undefined}>
                  <dt>
                    {rubricLabel(other)}
                    {other.id === item.id ? <span>Cette suggestion</span> : isPending(other) && <span>En attente</span>}
                  </dt>
                  <dd>{other.before || '—'}</dd>
                </div>
              ))}
            </dl>
            <p>
              Valeurs avant suggestion.{' '}
              {isPending(item) && (siblings.length > 1
                ? `${siblings.length} suggestions en attente sur cette fiche dans cette liste.`
                : '1 suggestion en attente sur cette fiche dans cette liste.')}
            </p>
            {isPending(item) && item.manualApply === undefined && (
              <>
                <p className="mod-warning">Report automatique non confirmé. Comparez la valeur proposée à la fiche dans « Explorer ». En cas de doute, laissez la suggestion en attente.</p>
                <p>Valeur proposée <ins>{item.after || '—'}</ins></p>
              </>
            )}
            {manual && (
              <>
                <p className="mod-warning">L’approbation seule ne modifie pas la fiche. Ne certifiez que les corrections que vous avez enregistrées dans l’éditeur.</p>
                <p>Valeur proposée <ins>{item.after || '—'}</ins></p>
                {checkWrite && access.isFetching ? (
                  <p role="status">Vérification des droits de modification…</p>
                ) : checkWrite && access.isError ? (
                  <>
                    <p role="alert">Impossible de vérifier les droits de modification.</p>
                    <button type="button" className="ghost-button" onClick={() => void access.refetch()}>Réessayer</button>
                  </>
                ) : writable ? (
                  <>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => {
                        const href = moderationEditorHref(objectId, item.id, scoped);
                        const target = moderationReturnHref(objectId, new URL(href, window.location.origin).searchParams);
                        // Preserve the suggestion on the original queue entry for
                        // both browser Back and the editor's visible return actions.
                        if (target && window.location.pathname === '/moderation') {
                          window.history.replaceState(null, '', target);
                          rememberEditorOrigin(objectId);
                        }
                        router.push(href);
                      }}
                    >
                      <Pencil size={16} aria-hidden="true" /> Ouvrir dans l’éditeur
                    </button>
                    <p>« Retour à la modération » vous ramène à cette suggestion avec le filtre En attente.</p>
                  </>
                ) : (
                  <p>L’accès direct à l’éditeur n’est pas disponible pour cette correction.</p>
                )}
              </>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
