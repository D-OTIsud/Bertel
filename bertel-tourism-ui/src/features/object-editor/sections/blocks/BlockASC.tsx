import { useId, useRef, useState } from 'react';
import { ChipMultiSelect, Field, Fs, Input, ReferenceSelect, Toggle } from '../../primitives';
import type { SectionProps } from '../section-types';
import { ModuleUnavailableNotice, OwnedElsewhereNote } from './block-notes';
import { EDITOR_SECTION_REFERENCES } from '../../section-config';

export function BlockASC({ editor, folded }: SectionProps) {
  const equipmentToggle = useRef<HTMLButtonElement>(null);
  const activity = editor.draft.activity;
  const pricing = editor.draft.pricing;
  const relationships = editor.draft.relationships;
  const characteristics = editor.draft.characteristics;
  const formulaCount = pricing.prices.length;

  function patch(patchValue: Partial<typeof activity>) {
    editor.patchModule('activity', patchValue);
  }

  return (
    <Fs
      num="06"
      title="Fiche activité & encadrement"
      sub="Durée, participants, âge, niveau, encadrement et équipements de l'activité"
      folded={folded}
      pill={
        activity.unavailableReason
          ? { tone: 'warn', label: 'Non applicable' }
          : {
              tone: activity.guideRequired ? 'ok' : 'neutral',
              label: formulaCount > 0 ? `${formulaCount} formule(s)` : activity.guideRequired ? 'Encadrée' : 'Libre',
            }
      }
    >
      {activity.unavailableReason ? (
        <ModuleUnavailableNotice reason={activity.unavailableReason} />
      ) : (
        <>
          <div className="chip-group__label" style={{ marginTop: 0 }}>
            Caractéristiques métier
          </div>
          <div className="grid-4" style={{ marginBottom: 10 }}>
            <Field label="Durée minimale" hint="Durée minimale de la séance">
              <Input value={activity.durationMin} mono suffix="min" onChange={(durationMin) => patch({ durationMin })} />
            </Field>
            <Field label="Participants min.">
              <Input value={activity.minParticipants} mono suffix="pers." onChange={(minParticipants) => patch({ minParticipants })} />
            </Field>
            <Field label="Participants max.">
              <Input value={activity.maxParticipants} mono suffix="pers." onChange={(maxParticipants) => patch({ maxParticipants })} />
            </Field>
            <Field label="Âge minimum">
              <Input value={activity.minAge} mono suffix="ans" onChange={(minAge) => patch({ minAge })} />
            </Field>
          </div>
          <div className="grid-3" style={{ marginBottom: 14 }}>
            <Toggle
              label="Encadrement obligatoire"
              sub="Guide ou encadrant requis"
              on={activity.guideRequired}
              onChange={(guideRequired) => patch({ guideRequired })}
            />
            <Field label="Difficulté">
              <ReferenceSelect
                value={activity.difficultyLevel}
                options={activity.difficultyOptions}
                placeholder="Niveau 1 à 5"
                allowEmpty
                onChange={(difficultyLevel) => patch({ difficultyLevel })}
              />
            </Field>
            <Toggle
              buttonRef={equipmentToggle}
              label="Équipement fourni"
              sub="Matériel mis à disposition"
              on={activity.equipmentProvided}
              onChange={(equipmentProvided) => patch({ equipmentProvided })}
            />
          </div>
          {activity.equipmentProvidedDetails?.trim() && (
            <RecoveredEquipmentText
              key={editor.objectId}
              text={activity.equipmentProvidedDetails}
              clear={() => {
                equipmentToggle.current?.focus();
                patch({ equipmentProvidedDetails: '' });
              }}
            />
          )}
        </>
      )}

      <div className="chip-group__label" style={{ marginTop: 14 }}>
        Prestations & équipements
      </div>
      <ChipMultiSelect
        options={characteristics.amenityGroups.flatMap((group) => group.options)}
        selected={characteristics.selectedAmenityCodes}
        modalTitle="Choisir les prestations & équipements"
        searchPlaceholder="Rechercher un équipement…"
        onChange={(codes) =>
          editor.replaceModule('characteristics', { ...characteristics, selectedAmenityCodes: codes })
        }
      />

      {relationships.actors.length > 0 && (
        <>
          <div className="chip-group__label" style={{ marginTop: 14 }}>
            Opérateur & encadrants
          </div>
          <div className="repeater" style={{ marginBottom: 8 }}>
            {relationships.actors.map((actor) => (
              <div
                key={actor.id}
                className="rep-row"
                style={{ gridTemplateColumns: '14px 110px 1.4fr 1fr 90px auto', alignItems: 'center' }}
              >
                <span className="rep-row__handle" aria-hidden />
                <span className="pill-mini">{actor.roleLabel || actor.roleCode}</span>
                <Input aria-label="Nom de l’acteur" value={actor.displayName} readOnly onChange={() => undefined} />
                <Input aria-label="Identifiant de l’acteur" value={actor.id} mono readOnly onChange={() => undefined} />
                <span className="pill-mini">{actor.isPrimary ? 'Principal' : '—'}</span>
                <span className="pill-mini" style={{ color: 'var(--ink-4)' }}>
                  {EDITOR_SECTION_REFERENCES.provider.label}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      <OwnedElsewhereNote label="Tarifs & extras" summary={`${formulaCount} formule(s)`} />
    </Fs>
  );
}

function RecoveredEquipmentText({ text, clear }: { text: string; clear: () => void }) {
  const fieldId = useId();
  const helpId = useId();
  const questionId = useId();
  const clearButton = useRef<HTMLButtonElement>(null);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const confirming = pendingText === text;
  return (
    <div className="field">
      <label htmlFor={fieldId} className="field__label">Détail de l'équipement fourni</label>
      <textarea id={fieldId} aria-describedby={helpId} className="textarea" rows={3} readOnly value={text} />
      <p className="muted" id={helpId}>Copiez ce texte avant de l’effacer. Il ne peut pas être enregistré.</p>
      <div className="flex flex-wrap gap-2">
        <button ref={clearButton} type="button" className="btn" aria-expanded={confirming}
          onClick={() => setPendingText(text)}>Effacer le texte du brouillon</button>
        {confirming && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={questionId}>
            <span id={questionId}>Effacer ce texte du brouillon ?</span>
            <button type="button" autoFocus className="btn" onClick={() => {
              setPendingText(null);
              clearButton.current?.focus();
            }}>Annuler</button>
            <button type="button" className="btn" onClick={clear}>Confirmer l’effacement</button>
          </div>
        )}
      </div>
    </div>
  );
}
