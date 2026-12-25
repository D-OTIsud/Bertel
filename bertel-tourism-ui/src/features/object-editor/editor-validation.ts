import { INVALID_GPS_PAIR_MESSAGE, parseMainGpsPair } from '../../lib/location-gps';
import type { ArchetypeCode } from './archetypes';
import type { ObjectWorkspacePermissions } from '../../services/object-workspace';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import { readTranslatableField } from './sections/descriptions-field';
import { spokenCodeToDescKey } from './sections/spoken-languages';
import { hasText } from './editor-text';
import { isContactValueWellFormed } from './editor-contact-validation';
import { contactScope, PUBLIC_CONTACT_CONFLICT_MESSAGE } from './section-applicability';
import { countObjectPhotos } from './sections/media-items';

export type ValidationTone = 'req' | 'warn';

export type CorrectionField = 'name' | 'commune' | 'description' | 'chapo';

export interface Issue {
  /** Stable correction target for the publication blockers that map to one field. */
  field?: CorrectionField;
  /**
   * ⚠️ CHAMP SURCHARGÉ, et c'est délibéré : il porte un NUMÉRO de section pour les blocages de
   * publication et les alertes (regroupés par `groupIssuesBySection`), mais un LIBELLÉ DE MODULE
   * pour les erreurs d'enregistrement (un module couvre légitimement plusieurs sections).
   * Ne pas s'en servir pour naviguer — utiliser `nums`.
   */
  section: string;
  message: string;
  tone: ValidationTone;
  /**
   * Sections vers lesquelles sauter, dans l'ordre de pertinence (chantier 2026-08-28 n°4, lot C).
   *
   * C'est la SURCHARGE de `section` ci-dessus qui empêchait les erreurs d'enregistrement d'offrir
   * un bouton « Aller › » : leur `section` est un libellé, et `document.getElementById('section-'
   * + label)` ne désigne rien. Un champ séparé règle le problème sans toucher au regroupement
   * existant. Absent ⇒ pas de saut (une erreur qui ne se rattache à aucune section reste lisible,
   * elle n'offre simplement pas d'action).
   */
  nums?: string[];
}

type ValidationRule = (input: {
  draft: ObjectWorkspaceModules;
  permissions: ObjectWorkspacePermissions;
  archetype: ArchetypeCode;
  typeCode?: string;
}) => Issue | null;

function hasLongDescription(draft: ObjectWorkspaceModules): boolean {
  const field = draft.descriptions.object.description;
  const values = [field.baseValue, ...Object.values(field.values)];
  return values.some((value) => value.trim().length >= 120);
}

function canUsePublicationGate(permissions: ObjectWorkspacePermissions): boolean {
  const publication = permissions.publication;
  return publication.canDirectWrite || publication.canPrepareProposal || publication.canSubmitProposal;
}

export const COMMERCIAL_NAME_REQUIRED = 'Le nom commercial est obligatoire avant publication.';

/** A legacy name or a standalone INSEE code resolved by ref_commune is sufficient. */
export function hasPublicationCommune(main: ObjectWorkspaceModules['location']['main']): boolean {
  return hasText(main.city) || hasText(main.codeInsee);
}

const VALIDATION_RULES: ValidationRule[] = [
  ({ draft, archetype }) =>
    hasText(draft.generalInfo.name)
      ? null
      : { section: '01', field: 'name', message: archetype === 'ITI' ? 'Le nom de l’itinéraire est obligatoire avant publication.' : COMMERCIAL_NAME_REQUIRED, tone: 'req' },
  ({ permissions }) =>
    canUsePublicationGate(permissions)
      ? null
      : { section: '21', message: 'Vos droits ne permettent pas de demander ou publier cette fiche.', tone: 'req' },
  ({ draft }) =>
    hasPublicationCommune(draft.location.main)
      ? null
      : { section: '02', field: 'commune', message: 'La commune de localisation est obligatoire avant publication.', tone: 'req' },
  ({ draft }) => {
    const { main, legacyMissingGpsAllowed } = draft.location;
    const gps = parseMainGpsPair(main.latitude, main.longitude);
    if (gps.status === 'valid') {
      return null;
    }
    if (gps.status === 'invalid') {
      return { section: '02', message: INVALID_GPS_PAIR_MESSAGE, tone: 'req' };
    }
    if (legacyMissingGpsAllowed) {
      return { section: '02', message: 'Ajoutez un repère GPS pour situer cette fiche sur la carte.', tone: 'warn' };
    }
    return { section: '02', message: 'Les coordonnées GPS sont obligatoires avant publication.', tone: 'req' };
  },
  ({ draft }) => {
    // §04 marks the canonical descriptif as required — back the star with a real gate.
    const description = draft.descriptions.object.description;
    return [description.baseValue, ...Object.values(description.values)].some(hasText)
      ? null
      : { section: '04', field: 'description', message: 'Le descriptif principal est obligatoire avant publication.', tone: 'req' };
  },
  ({ draft }) => {
    // Same contract for the accroche: the public card/drawer leads with it.
    const chapo = draft.descriptions.object.chapo;
    return [chapo.baseValue, ...Object.values(chapo.values)].some(hasText)
      ? null
      : { section: '04', field: 'chapo', message: "L'accroche est obligatoire avant publication.", tone: 'req' };
  },
  ({ draft, archetype }) => {
    // Each spoken language should have a complete translation (accroche + descriptif).
    // Non-blocking: missing translations can be drafted with AI in the descriptions section.
    const characteristics = draft.characteristics;
    if (archetype === 'ITI' || characteristics.unavailableReason) {
      return null;
    }
    const object = draft.descriptions.object;
    const local = 'fr'; // Canonical base text, independent of the account's language preference.
    const missing = characteristics.selectedLanguages
      .filter((lang) => {
        const key = spokenCodeToDescKey(lang.code);
        const hasChapo = hasText(readTranslatableField(object.chapo, key, local));
        const hasDescription = hasText(readTranslatableField(object.description, key, local));
        return !hasChapo || !hasDescription;
      })
      .map((lang) => lang.label);
    return missing.length === 0
      ? null
      : {
          section: '04',
          message: `Langues parlées sans traduction complète : ${missing.join(', ')} (accroche + descriptif attendus).`,
          tone: 'warn',
        };
  },
  ({ archetype, draft }) =>
    archetype === 'ITI' && !draft.itinerary.trackGeojson && !hasText(draft.itinerary.geometrySummary)
      ? { section: '06', message: 'Un itinéraire doit disposer d’une trace ou d’un résumé de tracé.', tone: 'req' }
      : null,
  ({ archetype, draft }) =>
    // §48 — mirror the saver: it drops occurrence rows with neither startAt nor endAt,
    // so an all-empty repeater must still block publication.
    archetype === 'FMA' && !hasText(draft.event.startDate) &&
    !draft.event.occurrences.some((occurrence) => hasText(occurrence.startAt) || hasText(occurrence.endAt))
      ? { section: '06', message: 'Un événement doit avoir une date de début ou au moins une occurrence.', tone: 'req' }
      : null,
  // §64 — plus de warn « ajoutez un type de chambre » : les chambres sont un détail OPTIONNEL
  // (485/497 HEB sont des locatifs entiers sans découpage par chambre). La capacité d'accueil
  // (capacité max en §06) est la donnée porteuse, pas l'inventaire des chambres.
  ({ draft, archetype }) => {
    // A PMR room declared in §05 should be reflected in the §10 accessibility equipment
    // (the Explorer accessibility facet reads the amenity codes, not the room flag).
    if (archetype !== 'HEB' || draft.rooms.unavailableReason || !draft.rooms.items.some((item) => item.accessible)) {
      return null;
    }
    const accessibilityCodes = new Set(
      draft.characteristics.amenityGroups
        .filter((group) => group.familyCode === 'accessibility')
        .flatMap((group) => group.options.map((option) => option.code)),
    );
    const hasAccessibilityEquipment = draft.characteristics.selectedAmenityCodes
      .some((code) => accessibilityCodes.has(code));
    return hasAccessibilityEquipment
      ? null
      : {
          section: '09',
          message: 'Une chambre PMR est déclarée (§06) — sélectionnez les équipements d’accessibilité correspondants.',
          tone: 'warn',
        };
  },
  ({ draft }) =>
    hasLongDescription(draft)
      ? null
      : { section: '04', message: 'Le descriptif est court; ajoutez un texte éditorial plus complet.', tone: 'warn' },
  ({ draft, typeCode }) =>
    (typeCode === 'PNA' ? countObjectPhotos(draft.media) : draft.media.objectItems.length) > 0
      ? null
      : {
          section: '05',
          message: typeCode === 'PNA' ? 'Ajoutez une photo pour améliorer la fiche.' : 'Ajoutez au moins un média publié pour améliorer la fiche.',
          tone: 'warn',
        },
  ({ draft, typeCode }) => {
    const scope = contactScope(draft, typeCode);
    if (scope.conflict) return { section: '03', message: PUBLIC_CONTACT_CONFLICT_MESSAGE, tone: 'warn' };
    if (scope.hasContact === true || scope.excluded) return null;
    return { section: '03', message: 'Ajoutez au moins un contact public (les canaux internes ne sont pas publiés).', tone: 'warn' };
  },
  ({ draft }) => {
    const malformed = draft.contacts.objectItems.filter(
      (item) => !isContactValueWellFormed(item.kindCode, item.value),
    );
    return malformed.length === 0
      ? null
      : {
          section: '03',
          message: `${malformed.length} contact(s) au format invalide — vérifiez e-mail, téléphone ou URL.`,
          tone: 'warn',
        };
  },
  ({ draft, archetype, typeCode }) =>
    archetype === 'ITI' || typeCode === 'PNA' || draft.openings.periods.length > 0
      ? null
      : { section: '14', message: 'Renseignez une période d’ouverture ou une règle de disponibilité.', tone: 'warn' },
];

export function validateForPublication(
  draft: ObjectWorkspaceModules,
  permissions: ObjectWorkspacePermissions,
  archetype: ArchetypeCode,
  typeCode?: string,
): { blockers: Issue[]; warnings: Issue[] } {
  const issues = VALIDATION_RULES
    .map((rule) => rule({ draft, permissions, archetype, typeCode }))
    .filter((issue): issue is Issue => issue !== null);

  return {
    blockers: issues.filter((issue) => issue.tone === 'req'),
    warnings: issues.filter((issue) => issue.tone === 'warn'),
  };
}
