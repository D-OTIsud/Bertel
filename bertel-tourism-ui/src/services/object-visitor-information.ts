import { getApiClient } from '../lib/supabase';
import { isRecord } from '../lib/json-read';
import { useSessionStore } from '../store/session-store';

export type NaturalSiteAccess = 'unrestricted' | 'restricted' | 'closed_to_public';
export type VerifiedWheelchairAccess = 'accessible' | 'unavailable';

export interface VisitorInformationAnswers {
  visitNoOffer: true | null;
  sustainabilityNotApplicable: true | null;
  pnaAccess: NaturalSiteAccess | null;
  wheelchairAccess: VerifiedWheelchairAccess | null;
  publicContactNotApplicable: true | null;
}

export interface ObjectWorkspaceVisitorInformation extends VisitorInformationAnswers {
  ownVisitConflict: boolean;
  linkedVisitWarning: boolean;
  sustainabilityConflict: boolean;
  wheelchairConflict: boolean;
  publicContactConflict: boolean;
  hasPublicContact?: boolean;
  unavailableReason?: string | null;
}

export const EMPTY_VISITOR_INFORMATION: ObjectWorkspaceVisitorInformation = {
  visitNoOffer: null,
  sustainabilityNotApplicable: null,
  pnaAccess: null,
  wheelchairAccess: null,
  publicContactNotApplicable: null,
  ownVisitConflict: false,
  linkedVisitWarning: false,
  sustainabilityConflict: false,
  wheelchairConflict: false,
  publicContactConflict: false,
};

const ANSWER_KEYS = {
  visitNoOffer: 'visit_no_offer',
  sustainabilityNotApplicable: 'sustainability_not_applicable',
  pnaAccess: 'pna_access',
  wheelchairAccess: 'wheelchair_access',
  publicContactNotApplicable: 'no_public_contact',
} as const satisfies Record<keyof VisitorInformationAnswers, string>;

const answerKeys = Object.keys(ANSWER_KEYS) as (keyof VisitorInformationAnswers)[];
type AnswerPatch = Partial<Record<(typeof ANSWER_KEYS)[keyof typeof ANSWER_KEYS], true | string | null>>;

export interface VisitorInformationChanges {
  expected: AnswerPatch;
  patch: AnswerPatch;
}

/** Only explicit, recognised answers from an old draft or editor export are restored. */
export function readVisitorInformationAnswers(value: unknown): Partial<VisitorInformationAnswers> {
  if (!isRecord(value)) return {};
  const { visitNoOffer, sustainabilityNotApplicable, pnaAccess, wheelchairAccess, publicContactNotApplicable } = value;
  return {
    ...(visitNoOffer === true || visitNoOffer === null ? { visitNoOffer } : {}),
    ...(sustainabilityNotApplicable === true || sustainabilityNotApplicable === null ? { sustainabilityNotApplicable } : {}),
    ...(pnaAccess === null || pnaAccess === 'unrestricted' || pnaAccess === 'restricted' || pnaAccess === 'closed_to_public'
      ? { pnaAccess } : {}),
    ...(wheelchairAccess === null || wheelchairAccess === 'accessible' || wheelchairAccess === 'unavailable'
      ? { wheelchairAccess } : {}),
    ...(publicContactNotApplicable === true || publicContactNotApplicable === null
      ? { publicContactNotApplicable } : {}),
  };
}

/** Unchanged keys, missing legacy keys, and live evidence never enter the write payload. */
export function buildVisitorInformationChanges(
  before: VisitorInformationAnswers | undefined,
  after: VisitorInformationAnswers | undefined,
): VisitorInformationChanges {
  const expected: AnswerPatch = {};
  const patch: AnswerPatch = {};
  for (const key of answerKeys) {
    const previous = before?.[key] ?? null;
    const next = after?.[key];
    if (next === undefined || next === previous) continue;
    expected[ANSWER_KEYS[key]] = previous;
    patch[ANSWER_KEYS[key]] = next;
  }
  return { expected, patch };
}

export function parseVisitorInformation(value: unknown): ObjectWorkspaceVisitorInformation | null {
  if (!isRecord(value)) return null;
  const {
    visit_no_offer, sustainability_not_applicable, pna_access, wheelchair_access,
    own_visit_conflict, linked_visit_warning, sustainability_conflict, wheelchair_conflict,
    no_public_contact, public_contact_conflict, has_public_contact,
  } = value;
  if (
    (visit_no_offer !== true && visit_no_offer !== null)
    || (sustainability_not_applicable !== true && sustainability_not_applicable !== null)
    || (pna_access !== 'unrestricted' && pna_access !== 'restricted' && pna_access !== 'closed_to_public' && pna_access !== null)
    || (wheelchair_access !== 'accessible' && wheelchair_access !== 'unavailable' && wheelchair_access !== null)
    || typeof own_visit_conflict !== 'boolean'
    || typeof linked_visit_warning !== 'boolean'
    || typeof sustainability_conflict !== 'boolean'
    || typeof wheelchair_conflict !== 'boolean'
  ) return null;
  const includesContact = 'no_public_contact' in value || 'public_contact_conflict' in value || 'has_public_contact' in value;
  if (includesContact && (
    (no_public_contact !== true && no_public_contact !== null)
    || typeof public_contact_conflict !== 'boolean'
    || typeof has_public_contact !== 'boolean'
  )) return null;
  return {
    visitNoOffer: visit_no_offer,
    sustainabilityNotApplicable: sustainability_not_applicable,
    pnaAccess: pna_access,
    wheelchairAccess: wheelchair_access,
    ownVisitConflict: own_visit_conflict,
    linkedVisitWarning: linked_visit_warning,
    sustainabilityConflict: sustainability_conflict,
    wheelchairConflict: wheelchair_conflict,
    publicContactNotApplicable: no_public_contact === true ? true : null,
    publicContactConflict: public_contact_conflict === true,
    ...(typeof has_public_contact === 'boolean' ? { hasPublicContact: has_public_contact } : {}),
  };
}

export async function getObjectWorkspaceVisitorInformation(objectId: string): Promise<ObjectWorkspaceVisitorInformation> {
  if (useSessionStore.getState().demoMode) return { ...EMPTY_VISITOR_INFORMATION, hasPublicContact: false };
  try {
    const client = getApiClient();
    if (client) {
      const { data, error } = await client.schema('api').rpc('get_object_visitor_information', { p_object_id: objectId });
      const parsed = error ? null : parseVisitorInformation(data);
      if (parsed) return parsed;
    }
  } catch {
    // Keep an unavailable read separate from a real empty answer set.
  }
  return { ...EMPTY_VISITOR_INFORMATION, unavailableReason: 'Les informations visiteur n’ont pas pu être chargées.' };
}

export async function saveObjectWorkspaceVisitorInformation(
  objectId: string,
  changes: VisitorInformationChanges,
): Promise<ObjectWorkspaceVisitorInformation | undefined> {
  if (useSessionStore.getState().demoMode || Object.keys(changes.patch).length === 0) return;
  const client = getApiClient();
  if (!client) throw new Error('Connexion indisponible pour enregistrer les informations visiteur.');
  const { data, error } = await client.schema('api').rpc('save_object_visitor_information', {
    p_object_id: objectId,
    p_expected: changes.expected,
    p_patch: changes.patch,
  });
  if (error) throw new Error(error.message);
  const parsed = parseVisitorInformation(data);
  if (!parsed || ('no_public_contact' in changes.patch
    && (parsed.hasPublicContact === undefined || parsed.publicContactNotApplicable !== changes.patch.no_public_contact))) {
    throw new Error('Le serveur n’a pas confirmé les informations visiteur enregistrées.');
  }
  return parsed;
}
