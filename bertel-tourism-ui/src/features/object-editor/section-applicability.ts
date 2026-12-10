import type { ObjectWorkspacePermissions } from '../../services/object-workspace';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import { hasText } from './editor-text';

export const VISIT_MODE_CODES = ['visite_libre', 'visite_guidee', 'audioguide'] as const;
export const PUBLIC_CONTACT_CONFLICT_MESSAGE =
  'Un contact public est renseigné. Désactivez « Aucun contact public dédié » ou modifiez le contact.';

export function contactScope(draft: ObjectWorkspaceModules, typeCode?: string) {
  const isNaturalSite = typeCode === 'PNA';
  const visitor = draft.visitorInformation;
  const hasPublicContact = draft.contacts.objectItems.some((item) => item.isPublic && hasText(item.value));
  const hasContact = isNaturalSite && draft.contacts.publicContactReadUnavailable
    ? visitor?.hasPublicContact ?? (visitor?.publicContactConflict || hasPublicContact || undefined)
    : hasPublicContact;
  const answer = isNaturalSite && visitor?.publicContactNotApplicable === true;
  return { answer, hasContact, conflict: answer && hasContact === true, excluded: answer && hasContact === false };
}

export function visitAmenityCodes(characteristics: ObjectWorkspaceModules['characteristics']): Set<string> {
  const codes = new Set<string>(VISIT_MODE_CODES);
  for (const group of characteristics.amenityGroups) {
    if (group.familyCode === 'visit_mediation') {
      for (const option of group.options) codes.add(option.code);
    }
  }
  return codes;
}

export function visitScope(draft: ObjectWorkspaceModules) {
  const answer = draft.visitorInformation?.visitNoOffer === true;
  const { characteristics } = draft;
  const codes = visitAmenityCodes(characteristics);
  const hasOffer = characteristics.unavailableReason
    ? draft.visitorInformation?.ownVisitConflict === true
    : characteristics.selectedAmenityCodes.some((code) => codes.has(code));
  return { answer, conflict: answer && hasOffer, excluded: answer && !hasOffer };
}

export function sustainabilityScope(draft: ObjectWorkspaceModules) {
  const answer = draft.visitorInformation?.sustainabilityNotApplicable === true;
  const hasActions = draft.sustainability.categories.some((category) =>
    category.actions.some((action) => action.selected),
  );
  const conflict = answer && (draft.sustainability.unavailableReason
    ? draft.visitorInformation?.sustainabilityConflict === true
    : hasActions);
  return { answer, conflict, excluded: answer && !conflict };
}

export function canEditVisitorInformation(permissions: ObjectWorkspacePermissions): boolean {
  const grant = permissions.visitorInformation;
  return Boolean(grant?.canDirectWrite || grant?.canPrepareProposal || grant?.canSubmitProposal);
}
