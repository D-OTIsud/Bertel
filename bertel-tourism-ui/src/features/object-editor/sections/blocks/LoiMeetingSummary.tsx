import { useSyncExternalStore } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { counterScope, hasCurrentMeetingRead } from '../../../../hooks/counter-read';
import type { ObjectWorkspaceResource } from '../../../../services/object-workspace';
import { useSessionStore } from '../../../../store/session-store';
import type { ObjectEditorState } from '../../useObjectEditorState';
import { ModuleUnavailableNotice } from './block-notes';
import './loi-meeting-summary.css';

interface Props {
  resource: ObjectWorkspaceResource;
  objectId: string;
  workspaceKey: QueryKey;
  editor: ObjectEditorState;
}

export function LoiMeetingSummary({ resource, objectId, workspaceKey, editor }: Props) {
  const client = useQueryClient();
  const scope = useSessionStore(counterScope);
  const active = useSyncExternalStore(
    notify => client.getQueryCache().subscribe(notify),
    () => hasCurrentMeetingRead(client, workspaceKey, resource, scope),
    () => false,
  );
  if (!active || resource.id !== objectId || editor.objectId !== objectId
    || resource.nonApplicableModules?.includes('meeting-rooms')) return null;
  const rooms = resource.modules.meetingRooms;
  if (rooms?.unavailableReason) return <ModuleUnavailableNotice reason={rooms.unavailableReason} />;
  if (!rooms || !rooms.items.length || rooms.items.some(room => typeof room.recordId !== 'string' || !room.recordId.trim())
    || new Set(rooms.items.map(room => room.recordId)).size !== rooms.items.length
    || rooms.knownRoomIds?.length !== rooms.items.length
    || !rooms.items.every((room, i) => rooms.knownRoomIds?.[i] === room.recordId)) return null;
  const received = JSON.stringify(rooms.items);
  if (editor.baseline.meetingRooms.unavailableReason || editor.draft.meetingRooms.unavailableReason
    || received !== JSON.stringify(editor.baseline.meetingRooms.items)
    || received !== JSON.stringify(editor.draft.meetingRooms.items)) return null;

  return (
    <div className="loi-meeting-summary">
      <div className="chip-group__label" style={{ marginTop: 20 }}>Salles séminaire &amp; événementiel</div>
      <div className="loi-meeting-summary__head" aria-hidden="true">
        <span>Salle</span><span>Surface m²</span><span>Théâtre</span><span>Classe</span><span>Conseil</span>
      </div>
      <div className="repeater">
        {rooms.items.map(room => (
          <div className="rep-row" key={room.recordId}>
            <strong>{room.name || '—'}</strong>
            <span><span className="loi-meeting-summary__label">Surface </span>{room.areaM2 ? `${room.areaM2} m²` : '—'}</span>
            <span><span className="loi-meeting-summary__label">Théâtre </span>{room.capacityTheatre || '—'}</span>
            <span><span className="loi-meeting-summary__label">Classe </span>{room.capacityClassroom || '—'}</span>
            <span><span className="loi-meeting-summary__label">Conseil · </span>{room.capacityBoardroom || '—'}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
