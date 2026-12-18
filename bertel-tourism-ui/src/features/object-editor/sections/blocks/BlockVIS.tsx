import { parsePnaSiteAccess, PNA_ACCESS_OPTIONS } from '../../../../lib/pna-site-access';
import { ChipMultiSelect, Field, Fs, Select, Toggle } from '../../primitives';
import { SectionApplicabilitySwitch } from '../../primitives/SectionApplicabilitySwitch';
import {
  canEditVisitorInformation,
  VISIT_MODE_CODES,
  visitAmenityCodes,
  visitScope,
} from '../../section-applicability';
import type { SectionProps } from '../section-types';
import { OwnedElsewhereNote } from './block-notes';

const visitModeLabels = {
  visite_libre: { label: 'Visite libre', sub: "Livret distribué à l'entrée" },
  visite_guidee: { label: 'Visite guidée', sub: 'Sur réservation' },
  audioguide: { label: 'Audioguide' },
};

export function BlockVIS({ editor, folded, permissions, typeCode, loiMeetingSummary }: SectionProps) {
  const { characteristics, openings, pricing, visitorInformation } = editor.draft;
  const codes = visitAmenityCodes(characteristics);
  const scope = visitScope(editor.draft);
  const canEdit = canEditVisitorInformation(permissions);
  const answerAvailable = visitorInformation && !visitorInformation.unavailableReason;
  const isNaturalSite = typeCode === 'PNA';
  const visitOptions = characteristics.amenityGroups.flatMap((group) => group.options);
  const additionalVisitOptions = visitOptions.filter((option) =>
    codes.has(option.code) && !VISIT_MODE_CODES.some((code) => code === option.code),
  );
  const siteOptions = characteristics.amenityGroups
    .filter((group) => group.familyCode !== 'accessibility')
    .flatMap((group) => group.options)
    .filter((option) => !codes.has(option.code));
  const hasOffer = characteristics.selectedAmenityCodes.some((code) => codes.has(code));

  function patchAmenities(changedCodes: Set<string>, nextCodes: string[]) {
    editor.replaceModule('characteristics', {
      ...characteristics,
      selectedAmenityCodes: [
        ...characteristics.selectedAmenityCodes.filter((code) => !changedCodes.has(code)),
        ...nextCodes,
      ],
    });
  }

  return (
    <Fs
      num="06"
      title="Visite & médiation"
      sub="Accès au site, modes de visite et équipements"
      folded={folded}
      headerAction={answerAvailable ? (
        <SectionApplicabilitySwitch
          label="Visite et médiation applicables"
          applicable={!scope.answer}
          disabled={!canEdit}
          onChange={(applicable) =>
            editor.replaceModule('visitorInformation', {
              ...visitorInformation,
              visitNoOffer: applicable ? null : true,
            })
          }
        />
      ) : undefined}
      pill={scope.conflict
        ? { tone: 'warn', label: 'À vérifier' }
        : scope.excluded
          ? { tone: 'neutral', label: 'Aucune visite organisée ni médiation' }
          : { tone: hasOffer ? 'ok' : 'warn', label: hasOffer ? 'Visite renseignée' : 'Visite à renseigner' }}
    >
      {isNaturalSite && answerAvailable && (
        <Field label="Accès au site" hint="Indiquez les conditions d’accès au lieu. Le prix se renseigne dans Tarifs.">
          <Select
            value={visitorInformation.pnaAccess ?? ''}
            disabled={!canEdit}
            options={[{ v: '', l: 'À renseigner' }, ...PNA_ACCESS_OPTIONS]}
            onChange={(value) => editor.replaceModule('visitorInformation', {
              ...visitorInformation,
              pnaAccess: parsePnaSiteAccess(value),
            })}
          />
        </Field>
      )}
      {scope.conflict && (
        <p className="section-applicability-note" role="status">
          Une offre de visite ou de médiation est renseignée. Réactivez le bloc ou corrigez l’offre avant d’enregistrer.
        </p>
      )}
      {scope.answer && visitorInformation?.linkedVisitWarning && (
        <p className="section-applicability-note" role="status">
          Une visite proposée par un tiers reste rattachée à ce site.
        </p>
      )}

      {!scope.excluded && (
        <>
          <div className="chip-group__label">Modes de visite proposés</div>
          <div className="grid-3" style={{ marginBottom: 10 }}>
            {VISIT_MODE_CODES.map((code) => (
              <Toggle
                key={code}
                {...visitModeLabels[code]}
                disabled={visitOptions.find((option) => option.code === code)?.disabled}
                on={characteristics.selectedAmenityCodes.includes(code)}
                onChange={(enabled) => patchAmenities(new Set([code]), enabled ? [code] : [])}
              />
            ))}
          </div>
          {additionalVisitOptions.length > 0 && (
            <>
              <div className="chip-group__label">Équipements de médiation</div>
              <ChipMultiSelect
                options={additionalVisitOptions}
                selected={characteristics.selectedAmenityCodes.filter((code) =>
                  additionalVisitOptions.some((option) => option.code === code),
                )}
                modalTitle="Choisir les équipements de médiation"
                onChange={(selected) =>
                  patchAmenities(new Set(additionalVisitOptions.map((option) => option.code)), selected)
                }
              />
            </>
          )}
        </>
      )}

      {siteOptions.length > 0 && (
        <>
          <div className="chip-group__label">Équipements du site</div>
          <ChipMultiSelect
            options={siteOptions}
            selected={characteristics.selectedAmenityCodes.filter((code) =>
              siteOptions.some((option) => option.code === code),
            )}
            modalTitle="Choisir les équipements du site"
            searchPlaceholder="Rechercher un équipement…"
            onChange={(selected) => patchAmenities(new Set(siteOptions.map((option) => option.code)), selected)}
          />
        </>
      )}

      {typeCode === 'LOI' && loiMeetingSummary}

      <OwnedElsewhereNote num="13" label="Tarifs & extras" summary={pricing.prices.length + ' ligne(s) tarifaire(s)'} />
      <OwnedElsewhereNote num="14" label="Périodes d'ouverture" summary={openings.periods.length + ' période(s)'} />
    </Fs>
  );
}
