import { parseMainGpsPair } from '../../lib/location-gps';
import { isUuid } from '../../services/object-workspace-payloads/input';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import { parseItineraryTrackGeojson } from '../object-drawer/utils';
import { getArchetypeMeta } from './archetypes';
import { hasText } from './editor-text';
import { contactScope } from './section-applicability';
import { isQuoteLine, kindImpliesFree } from './sections/pricing-presets';

export type EssentialCriterionCode =
  | 'identity' | 'location' | 'contact' | 'description' | 'public_media' | 'capacity' | 'event_date' | 'itinerary';

export type EssentialCriterionStatus = 'complete' | 'missing' | 'not_applicable' | 'unavailable';

export interface EssentialCriterion {
  code: EssentialCriterionCode;
  label: string;
  section: string;
  status: EssentialCriterionStatus;
}

export interface EssentialCompletion {
  score: number | null;
  criteria: EssentialCriterion[];
  applicable: number;
  complete: number;
  enrichments: string[];
}

interface EssentialCompletionOptions {
  /** Reporting date supplied by Bertel, in Indian/Reunion. */
  asOf?: string | null;
}

const CRITERIA = {
  identity: { label: 'Identité et catégorie', section: '01' },
  location: { label: 'GPS et commune', section: '02' },
  contact: { label: 'Contact public', section: '03' },
  description: { label: 'Accroche et descriptif', section: '04' },
  public_media: { label: 'Photo ou vidéo publiable', section: '05' },
  capacity: { label: 'Capacité d’accueil', section: '06' },
  event_date: { label: 'Date ou occurrence', section: '06' },
  itinerary: { label: 'Tracé de l’itinéraire', section: '06' },
} as const satisfies Record<EssentialCriterionCode, Pick<EssentialCriterion, 'label' | 'section'>>;

function measured(complete: boolean): EssentialCriterionStatus {
  return complete ? 'complete' : 'missing';
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function occurrenceTime(value: string): number | null {
  const text = value.trim();
  if (!isCalendarDate(text.slice(0, 10))
    || !/^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(text.slice(10))) return null;
  const zoned = /(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? text : `${text}+04:00`;
  const parsed = Date.parse(zoned);
  return Number.isFinite(parsed) ? parsed : null;
}

function isPublicAudience(visibility: string, rawVisibility?: string | null): boolean {
  return visibility === 'public' || (visibility === '' && rawVisibility === null);
}

function identityStatus(draft: ObjectWorkspaceModules, type: string): EssentialCriterionStatus {
  if (!hasText(draft.generalInfo.name)) return 'missing';
  const { completionCategory, domains, unavailableReason } = draft.taxonomy;
  if (unavailableReason || !completionCategory || completionCategory.status === 'unavailable') return 'unavailable';
  if (completionCategory.status === 'not_configured') return 'complete';
  const domain = domains.find((candidate) =>
    candidate.domain === `taxonomy_${type.toLowerCase()}` && (!candidate.objectType || candidate.objectType === type));
  if (!domain) return 'unavailable';
  const assignment = domain.assignment;
  if (!assignment || !isUuid(assignment.nodeId)) return 'missing';
  return measured(completionCategory.assignableNodeIds.includes(assignment.nodeId));
}

function locationStatus(draft: ObjectWorkspaceModules): EssentialCriterionStatus {
  const { main, zoneOptions } = draft.location;
  if (parseMainGpsPair(main.latitude, main.longitude).status !== 'valid') return 'missing';
  const code = main.codeInsee;
  if (!/^(?:[0-9]{5}|2[AB][0-9]{3})$/.test(code)) return 'missing';
  if (code === main.authoritativeCommuneCode) return 'complete';
  if (!zoneOptions.length) return 'unavailable';
  return measured(zoneOptions.some((entry) => entry.code === code));
}

function contactStatus(draft: ObjectWorkspaceModules, type: string): EssentialCriterionStatus {
  const scope = contactScope(draft, type);
  const { hasPublicContact, publicContactConflict } = draft.visitorInformation;
  const hasContact = draft.contacts.publicContactReadUnavailable
    ? (type === 'PNA' ? hasPublicContact ?? (publicContactConflict || undefined) : undefined)
    : scope.hasContact;
  if (hasContact === undefined) return 'unavailable';
  if (hasContact) return 'complete';
  if (type === 'PNA' && draft.visitorInformation.unavailableReason) return 'unavailable';
  if (scope.answer && typeof hasPublicContact !== 'boolean') return 'unavailable';
  return scope.excluded ? 'not_applicable' : 'missing';
}

function descriptionStatus(draft: ObjectWorkspaceModules): EssentialCriterionStatus {
  const { canonicalTextEvidence, object } = draft.descriptions;
  if (canonicalTextEvidence === 'unavailable') return 'unavailable';
  if (canonicalTextEvidence === 'absent_with_fallback') return 'missing';
  const { chapo, description } = object;
  const pair = (hasText(chapo.baseValue) && hasText(description.baseValue))
    || Object.entries(chapo.values).some(([lang, value]) =>
      typeof value === 'string' && typeof description.values[lang] === 'string'
        && hasText(value) && hasText(description.values[lang]));
  if (!pair) return 'missing';
  // The canonical writer publishes newly created descriptions by default.
  if (object.visibility === '' && object.recordId === null && object.rawVisibility === undefined) return 'complete';
  if (object.visibility === '' && object.rawVisibility === undefined) return 'unavailable';
  return measured(isPublicAudience(object.visibility, object.rawVisibility));
}

/** Same absolute HTTP(S) shape as the SQL score. No request or URL rewriting. */
function hasPublicMediaUrl(value: string): boolean {
  const url = value.trim();
  if ([...url].some((char) => char === '\\' || char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)) return false;
  const match = url.match(/^https?:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(?:[/?#][\s\S]*)?$/i);
  return match !== null && (match[2] === undefined || Number(match[2]) <= 65535);
}

function mediaStatus(draft: ObjectWorkspaceModules, asOf: string | null): EssentialCriterionStatus {
  if (draft.media.unavailableReason) return 'unavailable';
  let evidenceUnavailable = false;
  for (const media of draft.media.objectItems) {
    if (media.scope !== 'object' || media.placeId !== null || media.portalUploadId
      || !media.isPublished || !hasPublicMediaUrl(media.url)) continue;
    if (media.typeCode && media.typeCode !== 'photo' && media.typeCode !== 'video') continue;
    if (media.rightsExpiresAt && (!isCalendarDate(media.rightsExpiresAt)
      || (asOf && media.rightsExpiresAt < asOf))) continue;
    if (media.visibility === '' && media.rawVisibility === undefined) {
      evidenceUnavailable = true;
      continue;
    }
    if (!isPublicAudience(media.visibility, media.rawVisibility)) continue;
    if (!media.typeCode) {
      evidenceUnavailable = true;
      continue;
    }
    if (!media.rightsExpiresAt) return 'complete';
    if (asOf) return 'complete';
    evidenceUnavailable = true;
  }
  return evidenceUnavailable ? 'unavailable' : 'missing';
}

function nonnegativeInt(value: string): number | null {
  const text = value.trim();
  const number = Number(text);
  return /^\+?\d+$/.test(text) && Number.isSafeInteger(number) && number <= 2147483647 ? number : null;
}

function positiveInt(value: string): boolean {
  return (nonnegativeInt(value) ?? 0) > 0;
}

function validRoomCapacity(room: ObjectWorkspaceModules['rooms']['items'][number]): boolean {
  if (!positiveInt(room.quantity)) return false;
  if (positiveInt(room.capacityTotal)) return true;
  const adults = hasText(room.capacityAdults) ? nonnegativeInt(room.capacityAdults) : 0;
  const children = hasText(room.capacityChildren) ? nonnegativeInt(room.capacityChildren) : 0;
  return adults !== null && children !== null && adults + children > 0;
}

function capacityStatus(draft: ObjectWorkspaceModules, type: string, asOf: string | null): EssentialCriterionStatus {
  const { capacityPolicies, rooms } = draft;
  const publishedRooms = rooms.items.filter((room) => room.published && room.rawPublished !== null);
  if (!rooms.unavailableReason && publishedRooms.length > 0 && publishedRooms.every(validRoomCapacity)) return 'complete';
  let dateUnavailable = false;
  if (!capacityPolicies.unavailableReason) {
    for (const item of capacityPolicies.capacityItems) {
      if (!positiveInt(item.value)
        || (item.metricCode !== 'max_capacity'
          && !(item.metricCode === 'pitches' && (type === 'HPA' || type === 'CAMP')))) continue;
      const { effectiveFrom, effectiveTo } = item;
      if (!effectiveFrom && !effectiveTo) return 'complete';
      if ((effectiveFrom && !isCalendarDate(effectiveFrom)) || (effectiveTo && !isCalendarDate(effectiveTo))) continue;
      if (!asOf) dateUnavailable = true;
      else if ((!effectiveFrom || effectiveFrom <= asOf) && (!effectiveTo || effectiveTo >= asOf)) return 'complete';
    }
  }
  return dateUnavailable || capacityPolicies.unavailableReason || rooms.unavailableReason ? 'unavailable' : 'missing';
}

function eventDateStatus(draft: ObjectWorkspaceModules): EssentialCriterionStatus {
  const { event } = draft;
  if (event.unavailableReason) return 'unavailable';
  const startDate = event.startDate.trim();
  const endDate = event.endDate.trim();
  const hasDateRange = isCalendarDate(startDate)
    && (!endDate || (isCalendarDate(endDate) && endDate >= startDate));
  return measured(hasDateRange || event.occurrences.some((occurrence) => {
    const start = occurrenceTime(occurrence.startAt);
    if (start === null) return false;
    if (!hasText(occurrence.endAt)) return true;
    const end = occurrenceTime(occurrence.endAt);
    return end !== null && end >= start;
  }));
}

function itineraryStatus(draft: ObjectWorkspaceModules): EssentialCriterionStatus {
  if (draft.itinerary.unavailableReason) return 'unavailable';
  const track = parseItineraryTrackGeojson(draft.itinerary.trackGeojson);
  if (!track) return 'missing';
  const [longitude, latitude] = track.coordinates[0];
  return measured(track.coordinates.some(([lon, lat]) => lon !== longitude || lat !== latitude));
}

function enrichments(draft: ObjectWorkspaceModules, type: string): string[] {
  const { tags, pricing, openings, characteristics, distinctions, sustainability, capacityPolicies, visitorInformation } = draft;
  const accessibilityCodes = new Set(characteristics.amenityGroups
    .filter((group) => group.familyCode === 'accessibility').flatMap((group) => group.options.map(({ code }) => code)));
  const labels = distinctions.distinctionGroups.some((group) => group.items.some((item) => hasText(item.valueId)));
  const items = [
    { label: 'Conditions d’accès', filled: (type === 'PNA' && Boolean(visitorInformation.pnaAccess))
      || (type === 'ITI' && (hasText(draft.itinerary.access) || hasText(draft.itinerary.statusNote))) },
    { label: 'Tarifs', filled: !pricing.unavailableReason && pricing.prices.some((price) =>
      /^\d+(?:[.,]\d+)?$/.test(price.amount.trim()) || kindImpliesFree(price.kindCode) || isQuoteLine(price)) },
    { label: 'Horaires', filled: !openings.unavailableReason && openings.periods.some((period) =>
      period.weekdays.some((weekday) => weekday.slots.some(({ start, end }) => hasText(start) && hasText(end)))
      || (period.isClosure && (isCalendarDate(period.startDate) || period.closedDays.length > 0))) },
    { label: 'Accessibilité', filled: Boolean(visitorInformation.wheelchairAccess && !visitorInformation.wheelchairConflict)
      || distinctions.accessibilityLabels.length > 0
      || characteristics.selectedAmenityCodes.some((code) => accessibilityCodes.has(code)) },
    { label: 'Équipements et services', filled: !characteristics.unavailableReason
      && characteristics.selectedAmenityCodes.some((code) => !accessibilityCodes.has(code)) },
    { label: 'Accueil des groupes et des animaux', filled: !capacityPolicies.unavailableReason
      && (capacityPolicies.petPolicy.accepted !== null || capacityPolicies.groupPolicy.groupOnly
        || positiveInt(capacityPolicies.groupPolicy.minSize) || positiveInt(capacityPolicies.groupPolicy.maxSize)) },
    { label: 'Labels', filled: !distinctions.unavailableReason && labels },
    { label: 'Démarche durable', filled: !sustainability.unavailableReason
      && sustainability.categories.some((category) => category.actions.some((action) => action.selected)) },
    { label: 'Tags', filled: tags.displayed.some((tag) => hasText(tag.tagId) && hasText(tag.label)) },
  ];
  return items.filter(({ filled }) => filled).map(({ label }) => label);
}

export function evaluateEssentialCompletion(
  draft: ObjectWorkspaceModules,
  typeCode: string,
  options: EssentialCompletionOptions = {},
): EssentialCompletion {
  const type = typeCode.toUpperCase();
  const archetype = getArchetypeMeta(type)?.archetype;
  if (!archetype) return { score: null, criteria: [], applicable: 0, complete: 0, enrichments: [] };
  const asOf = options.asOf && isCalendarDate(options.asOf) ? options.asOf : null;
  const criteria: EssentialCriterion[] = [];
  function add(code: EssentialCriterionCode, status: EssentialCriterionStatus) {
    criteria.push({ code, ...CRITERIA[code], status });
  }
  add('identity', identityStatus(draft, type));
  add('location', locationStatus(draft));
  add('contact', contactStatus(draft, type));
  add('description', descriptionStatus(draft));
  add('public_media', mediaStatus(draft, asOf));
  if (archetype === 'HEB') add('capacity', capacityStatus(draft, type, asOf));
  if (archetype === 'FMA') add('event_date', eventDateStatus(draft));
  if (archetype === 'ITI') add('itinerary', itineraryStatus(draft));

  const applicable = criteria.filter(({ status }) => status !== 'not_applicable').length;
  const complete = criteria.filter(({ status }) => status === 'complete').length;
  const score = asOf && !criteria.some(({ status }) => status === 'unavailable')
    ? Math.round((100 * complete) / applicable)
    : null;
  return { score, criteria, applicable, complete, enrichments: enrichments(draft, type) };
}
