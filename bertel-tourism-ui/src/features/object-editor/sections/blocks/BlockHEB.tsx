import { useState } from 'react';
import './heb-room-list.css';
import { Trash2 } from 'lucide-react';
import { Field, Fs, Input, Repeater, SortableList, StatCard, ChipMultiSelect } from '../../primitives';
import { RoomEditModal } from '../../widgets/RoomEditModal';
import { EDITOR_SECTION_REFERENCES } from '../../section-config';
import { MeetingRoomEditModal } from '../../widgets/MeetingRoomEditModal';
import type { SectionProps } from '../section-types';
import type {
  ObjectWorkspaceMeetingRoomItem,
  ObjectWorkspaceRoomTypeItem,
} from '../../../../services/object-workspace-parser';
import { ModuleUnavailableNotice } from './block-notes';
import { EnvironmentChips, GroupPolicyButton, PetPolicyInline, StayPolicyButton } from '../capacity-controls';
import {
  createRoomDraft,
  computeRoomsCapacitySum,
  computeUnitCount,
  roomPriceLabel,
  reindexRoomPositions,
  roomCouchages,
  syncCapacityWithRooms,
  syncDerivedUnitCount,
  syncMeetingRoomCount,
  unitCountMetricCode,
  upsertMaxCapacity,
} from './rooms-utils';
import {
  filterEstablishmentAmenityGroups,
  mergeEstablishmentAmenitySelection,
} from '../../../../services/object-workspace';

// Dernière piste = actions, en LARGEUR FIXE — un `auto` vaut 0px dans l'en-tête (vide) et
// ~90px dans les lignes (boutons), donc le `1.4fr` partagé se résout différemment et désaligne
// toutes les colonnes. Fixe = pistes identiques en-tête vs lignes (alignement exact).
const ROOM_COLS = '14px 1.4fr 70px 70px 70px 80px 120px';
// No handle column: meeting-room order is NOT persisted (object_meeting_room has no
// position column), so a drag affordance would lie.
const MICE_COLS = '1.4fr 70px 70px 70px 70px 96px';

function repHeader(columns: string, labels: string[]) {
  return (
    <div
      className="rep-table__head"
      style={{
        display: 'grid',
        gridTemplateColumns: columns,
        gap: 10,
        padding: '6px 12px',
        fontSize: 12,
        fontWeight: 700,
        color: 'var(--ink-4)',
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
      }}
    >
      {labels.map((label, index) => (
        <span key={label || `col-${index}`}>{label}</span>
      ))}
    </div>
  );
}

function createMeetingRoom(): ObjectWorkspaceMeetingRoomItem {
  return {
    recordId: null,
    uid: globalThis.crypto.randomUUID(),
    name: '',
    nameTranslations: {},
    areaM2: '',
    capacityTheatre: '',
    capacityU: '',
    capacityClassroom: '',
    capacityBoardroom: '',
    equipmentCodes: [],
  };
}

export function BlockHEB({ editor, folded, typeCode, essentialCompletionV4 }: SectionProps) {
  const rooms = editor.draft.rooms;
  const meetingRooms = editor.draft.meetingRooms;
  const capacity = editor.draft.capacityPolicies;
  const characteristics = editor.draft.characteristics;
  const type = typeCode ?? '';
  const totalUnits = rooms.items.reduce((sum, item) => sum + (Number.parseInt(item.quantity, 10) || 0), 0);
  // When the rooms module is §46-gated, "0 type(s)" would read as missing data — say why instead.
  const pill = rooms.unavailableReason
    ? { tone: 'warn' as const, label: 'Non applicable' }
    : {
        tone: rooms.items.length > 0 ? ('ok' as const) : ('warn' as const),
        label:
          totalUnits > 0
            ? `${rooms.items.length} type(s) · ${totalUnits} unité(s)`
            : `${rooms.items.length} type(s)`,
      };

  // Index of the room currently open in the per-room edit modal (null = closed)
  const [editingRoom, setEditingRoom] = useState<number | null>(null);

  // Index of the meeting room currently open in the per-meeting-room edit modal (null = closed)
  const [editingMeeting, setEditingMeeting] = useState<number | null>(null);

  // Add-flow drafts: "Ajouter" opens the edit modal on a draft NOT yet in the list —
  // Enregistrer appends it, Annuler leaves no ghost row.
  const [creatingRoom, setCreatingRoom] = useState<ObjectWorkspaceRoomTypeItem | null>(null);
  const [creatingMeeting, setCreatingMeeting] = useState<ObjectWorkspaceMeetingRoomItem | null>(null);

  // Each inventory owns its count. A change to a name or price does not reconcile other metrics.
  function setRoomItems(nextItems: ObjectWorkspaceRoomTypeItem[]) {
    editor.replaceModule('rooms', { ...rooms, items: nextItems });
    const synced = syncCapacityWithRooms(capacity, rooms.items, nextItems) ?? capacity;
    const next = computeUnitCount(nextItems) === computeUnitCount(rooms.items)
      ? synced
      : syncDerivedUnitCount(synced, nextItems, type);
    if (next !== capacity) editor.replaceModule('capacityPolicies', next);
  }

  function setMeetingItems(nextItems: ObjectWorkspaceMeetingRoomItem[]) {
    editor.replaceModule('meetingRooms', { ...meetingRooms, items: nextItems });
    if (nextItems.length === meetingRooms.items.length) return;
    const next = syncMeetingRoomCount(capacity, nextItems.length);
    if (next !== capacity) editor.replaceModule('capacityPolicies', next);
  }

  /** Capacité max éditable : crée la ligne si absente (objet vide), sinon mute en place. */
  function setMaxCapacity(value: string) {
    editor.replaceModule('capacityPolicies', upsertMaxCapacity(capacity, value));
  }

  function updateRoom(index: number, patch: Partial<ObjectWorkspaceRoomTypeItem>) {
    setRoomItems(rooms.items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
  }

  function updateMeetingRoom(index: number, patch: Partial<ObjectWorkspaceMeetingRoomItem>) {
    editor.replaceModule('meetingRooms', {
      ...meetingRooms,
      items: meetingRooms.items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    });
  }

  const accessibleRoomsCount = rooms.items.filter((item) => item.accessible).length;
  const maxCapValue = capacity.capacityItems.find((item) => item.metricCode === 'max_capacity')?.value ?? '';
  const unitCount = computeUnitCount(rooms.items);
  const unitLabel = unitCountMetricCode(type) === 'pitches' ? 'Emplacements' : 'Chambres';
  const roomsCapacitySum = computeRoomsCapacitySum(rooms.items);
  const hasRooms = rooms.items.length > 0;
  const establishmentGroups = filterEstablishmentAmenityGroups(characteristics.amenityGroups);
  const establishmentOptionCodes = new Set(
    establishmentGroups.flatMap((group) => group.options.map((option) => option.code)),
  );
  const establishmentSelected = characteristics.selectedAmenityCodes.filter((code) => establishmentOptionCodes.has(code));

  return (
    <Fs
      num="06"
      title="Chambres, capacité & séminaire"
      sub="Capacité d'accueil, groupes et animaux — et inventaire détaillé des chambres et salles MICE. Alimente les filtres Explorer et la fiche publique."
      folded={folded}
      pill={pill}
    >
      {/* Capacité d'accueil — la SEULE valeur chiffrée éditable. Le détail des chambres s'ajoute
          via un bouton dédié (à côté), découplé des salles de séminaire (§66). */}
      <div className="chip-group__label" style={{ marginTop: 0 }}>Capacité d'accueil</div>
      <div style={{ display: 'flex', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12, marginBottom: 8 }}>
        <Field label="Capacité max.">
          <Input value={maxCapValue} type="number" mono aria-label="Capacité max." onChange={setMaxCapacity} />
        </Field>
        {!rooms.unavailableReason && (
          <button
            type="button"
            className="rep-add"
            style={{ alignSelf: 'flex-end', marginTop: 0 }}
            onClick={() => setCreatingRoom(createRoomDraft(rooms.items))}
          >
            + Ajouter un descriptif de chambre
          </button>
        )}
      </div>
      <div className="chip-group__label" style={{ marginTop: 14 }}>
        Services et équipements de l'établissement
      </div>
      <ChipMultiSelect
        options={establishmentGroups.flatMap((group) => group.options)}
        selected={establishmentSelected}
        modalTitle="Prestations de l'établissement"
        searchPlaceholder="Rechercher un service…"
        onChange={(visibleCodes) =>
          editor.replaceModule('characteristics', {
            ...characteristics,
            selectedAmenityCodes: mergeEstablishmentAmenitySelection(
              characteristics.selectedAmenityCodes,
              visibleCodes,
              establishmentOptionCodes,
            ),
          })
        }
      />
      {(hasRooms || meetingRooms.items.length > 0) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 6 }}>
          {hasRooms && <StatCard label="Capacité totale calculée" value={String(roomsCapacitySum)} suffix="couchages" />}
          {hasRooms && <StatCard label={unitLabel} value={String(unitCount)} />}
          {meetingRooms.items.length > 0 && <StatCard label="Salles de réunion" value={String(meetingRooms.items.length)} />}
        </div>
      )}
      <p className="muted" style={{ margin: '0 0 14px', fontSize: 12 }}>
        {essentialCompletionV4
          ? 'Renseignez le nombre maximal de personnes ou détaillez le nombre d’unités et leur capacité.'
          : "Capacité d'accueil totale. Détaillez les chambres pour la calculer automatiquement (ajustez au besoin — lit d'appoint)."}
      </p>

      {/* §46 type-gated rooms module — notice INSTEAD of controls when gated */}
      {rooms.unavailableReason ? (
        <ModuleUnavailableNotice reason={rooms.unavailableReason} />
      ) : (
        <>
          {hasRooms && (
          <div className="heb-room-list">
          <div className="chip-group__label" style={{ marginTop: 0 }}>
            Chambres / unités locatives
          </div>
          <div className="heb-room-list__head">
            {repHeader(ROOM_COLS, ['', 'Type · vue', 'Couchages', 'Surface', 'Unités', 'Tarif', ''])}
          </div>
          <SortableList
            items={rooms.items}
            getId={(item) => item.recordId ?? item.code}
            columns={ROOM_COLS}
            onReorder={(next) => setRoomItems(reindexRoomPositions(next))}
            renderItem={(item, index) => (
              <>
                {/* Compact summary — full editing is done inside RoomEditModal */}
                <div className="heb-room-list__name">
                  <span style={{ fontWeight: 600 }}>{item.name || '—'}</span>
                  {(item.roomTypeLabel || item.viewTypeLabel) && (
                    <span style={{ color: 'var(--ink-4)', marginLeft: 6, fontSize: 12 }}>
                      {[item.roomTypeLabel, item.viewTypeLabel].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
                <span data-room-label="Couchages">{roomCouchages(item) || '—'}</span>
                <span data-room-label="Surface">{item.sizeSqm ? `${item.sizeSqm} m²` : '—'}</span>
                <span data-room-label="Unités">{item.quantity || '—'}</span>
                <span data-room-label="Tarif">{roomPriceLabel(item.basePrice, item.currency)}</span>
                <div className="rep-row__act">
                  {item.accessible && (
                    <span style={{ fontSize: 12, color: 'var(--ink-3)' }} title="Chambre PMR">PMR</span>
                  )}
                  <button
                    type="button"
                    aria-label={`Modifier la chambre ${item.name || index + 1}`}
                    onClick={() => setEditingRoom(index)}
                    style={{ fontSize: 12, padding: '2px 8px', cursor: 'pointer' }}
                  >
                    Modifier
                  </button>
                  <button
                    type="button"
                    className="del"
                    aria-label="Supprimer"
                    onClick={() =>
                      setRoomItems(reindexRoomPositions(rooms.items.filter((_, itemIndex) => itemIndex !== index)))
                    }
                  >
                    <Trash2 size={15} aria-hidden />
                  </button>
                </div>
              </>
            )}
          />
          <button
            type="button"
            className="rep-add"
            onClick={() => setCreatingRoom(createRoomDraft(rooms.items))}
          >
            + Ajouter une chambre
          </button>
          {accessibleRoomsCount > 0 && (
            <p className="muted" style={{ marginTop: 4, fontSize: 12 }}>
              ♿ {accessibleRoomsCount} chambre(s) PMR — équipements dans {EDITOR_SECTION_REFERENCES.accessibility.label}.
            </p>
          )}
          </div>
          )}

          {/* Per-room edit modal — opens when editingRoom is set. Amenities are edited here,
              not in the compact row, so every room (not just rooms.items[0]) can have its own amenities. */}
          {editingRoom !== null && rooms.items[editingRoom] && (
            <RoomEditModal
              open
              room={rooms.items[editingRoom]}
              module={rooms}
              onClose={() => setEditingRoom(null)}
              onSave={(updated) => {
                updateRoom(editingRoom, updated);
                setEditingRoom(null);
              }}
            />
          )}

          {/* Add-flow: the modal edits a draft NOT yet in the list — cancel leaves no ghost row. */}
          {creatingRoom && (
            <RoomEditModal
              open
              room={creatingRoom}
              module={rooms}
              onClose={() => setCreatingRoom(null)}
              onSave={(created) => {
                setRoomItems([...rooms.items, created]);
                setCreatingRoom(null);
              }}
            />
          )}
        </>
      )}

      {/* §46 type-gated meetingRooms module — notice INSTEAD of controls when gated (independent of rooms) */}
      {meetingRooms.unavailableReason ? (
        <ModuleUnavailableNotice reason={meetingRooms.unavailableReason} />
      ) : (
        <>
          <div className="chip-group__label" style={{ marginTop: 20 }}>
            Salles séminaire & événementiel
          </div>
          {/* cap_boardroom = salle de CONSEIL (boardroom), pas banquet — le drawer dit « Conseil ». */}
          <div className="rep-table">
          {meetingRooms.items.length > 0 && repHeader(MICE_COLS, ['Salle', 'Surface m²', 'Théâtre', 'Classe', 'Conseil', ''])}
          <Repeater
            items={meetingRooms.items}
            getKey={(item, index) => item.recordId ?? `meeting-${index}`}
            columns={MICE_COLS}
            addLabel="Ajouter une salle"
            onAdd={() => setCreatingMeeting(createMeetingRoom())}
            renderRow={(item, index) => (
              <>
                {/* Compact summary — full editing is done inside MeetingRoomEditModal */}
                <span style={{ fontWeight: 600 }}>{item.name || '—'}</span>
                <span data-cell-label="Surface">{item.areaM2 ? `${item.areaM2} m²` : '—'}</span>
                <span data-cell-label="Théâtre">{item.capacityTheatre || '—'}</span>
                <span data-cell-label="Classe">{item.capacityClassroom || '—'}</span>
                <span data-cell-label="Conseil">{item.capacityBoardroom || '—'}</span>
                <div className="rep-row__act">
                  <button
                    type="button"
                    aria-label={`Modifier la salle ${item.name || index + 1}`}
                    onClick={() => setEditingMeeting(index)}
                    style={{ fontSize: 12, padding: '2px 8px', cursor: 'pointer' }}
                  >
                    Modifier
                  </button>
                  <button
                    type="button"
                    className="del"
                    aria-label="Supprimer"
                    onClick={() => setMeetingItems(meetingRooms.items.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    <Trash2 size={15} aria-hidden />
                  </button>
                </div>
              </>
            )}
          />
          </div>

          {/* Per-meeting-room edit modal — opens when editingMeeting is set. Equipment is edited here,
              not in the compact row, so every meeting room can have its own equipment set. */}
          {editingMeeting !== null && meetingRooms.items[editingMeeting] && (
            <MeetingRoomEditModal
              open
              room={meetingRooms.items[editingMeeting]}
              equipmentOptions={meetingRooms.equipmentOptions}
              onClose={() => setEditingMeeting(null)}
              onSave={(updated) => {
                updateMeetingRoom(editingMeeting, updated);
                setEditingMeeting(null);
              }}
            />
          )}

          {/* Add-flow: draft salle, appended only on save. */}
          {creatingMeeting && (
            <MeetingRoomEditModal
              open
              room={creatingMeeting}
              equipmentOptions={meetingRooms.equipmentOptions}
              onClose={() => setCreatingMeeting(null)}
              onSave={(created) => {
                setMeetingItems([...meetingRooms.items, created]);
                setCreatingMeeting(null);
              }}
            />
          )}
        </>
      )}

      <EnvironmentChips characteristics={characteristics} onChange={(next) => editor.replaceModule('characteristics', next)} />
      <StayPolicyButton capacity={capacity} onChange={(next) => editor.replaceModule('capacityPolicies', next)} />
      <GroupPolicyButton capacity={capacity} onChange={(next) => editor.replaceModule('capacityPolicies', next)} />
      <PetPolicyInline capacity={capacity} onChange={(next) => editor.replaceModule('capacityPolicies', next)} />
    </Fs>
  );
}
