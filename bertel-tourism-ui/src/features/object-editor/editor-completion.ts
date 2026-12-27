import type { ObjectWorkspaceModules, WorkspaceTranslatableField } from '../../services/object-workspace-parser';
import type { ObjectWorkspacePermissions } from '../../services/object-workspace';
import type { ArchetypeCode } from './archetypes';
import type { SectionItem } from './section-config';
import { validateForPublication } from './editor-validation';
import { hasText } from './editor-text';
import { parseMainGpsPair } from '../../lib/location-gps';
import { contactScope, sustainabilityScope, visitScope } from './section-applicability';
import { countObjectPhotos } from './sections/media-items';
import { findLapsedDocument, hasExpiredRequiredDocument, hasExpiringRequiredDocument, readLegalScalar } from './sections/legal-edit';

export type SectionCompletionStatus = 'ok' | 'warn' | 'na' | 'quiet';

export interface SectionCompletion {
  num: string;
  label: string;
  pct: number | null;
  stat: SectionCompletionStatus;
}

type CompletionValue = unknown;
type CompletionSelector = (draft: ObjectWorkspaceModules) => CompletionValue;

interface CompletionRule {
  fields: CompletionSelector[];
}

function hasTranslatableText(field: WorkspaceTranslatableField): boolean {
  return hasText(field.baseValue) || Object.values(field.values).some(hasText);
}

const NATURAL_SITE_OPTIONAL_SECTIONS = new Set(['07', '08', '09', '13', '14']);

export function isQuietNaturalSiteSection(num: string, draft: ObjectWorkspaceModules, typeCode?: string): boolean {
  if (typeCode !== 'PNA') return false;
  switch (num) {
    case '03':
      return contactScope(draft, typeCode).excluded;
    case '07': {
      const { capacityItems, groupPolicy, petPolicy } = draft.capacityPolicies;
      return !capacityItems.some((item) => hasText(item.value))
        && !groupPolicy.groupOnly && !hasText(groupPolicy.minSize) && !hasText(groupPolicy.maxSize)
        && !hasText(groupPolicy.notes) && petPolicy.accepted == null && !hasText(petPolicy.conditions);
    }
    case '08':
      return !draft.distinctions.distinctionGroups.some((group) => group.items.length > 0)
        && draft.distinctions.accessibilityLabels.length === 0;
    case '09': {
      const { distinctions, characteristics, descriptions } = draft;
      const accessibility = characteristics.amenityGroups.find((group) => group.familyCode === 'accessibility');
      return !draft.visitorInformation?.wheelchairAccess
        && distinctions.accessibilityLabels.length === 0
        && distinctions.accessibilityAmenityCoverage.length === 0
        && !accessibility?.options.some((option) => characteristics.selectedAmenityCodes.includes(option.code))
        && !hasTranslatableText(descriptions.object.adaptedDescription);
    }
    case '13':
      return draft.pricing.prices.length === 0 && draft.pricing.discounts.length === 0;
    case '14':
      return draft.openings.periods.length === 0;
    default:
      return false;
  }
}

function allTaxonomyAssigned(draft: ObjectWorkspaceModules): boolean {
  return draft.taxonomy.domains.length === 0 || draft.taxonomy.domains.every((domain) => Boolean(domain.assignment));
}

export const SECTION_COMPLETION_RULES: Record<string, CompletionRule> = {
  '01': {
    fields: [
      (draft) => draft.generalInfo.name,
      (draft) => draft.generalInfo.status,
      allTaxonomyAssigned,
    ],
  },
  '03': {
    fields: [
      (draft) => draft.contacts.objectItems.some((item) => hasText(item.value)),
    ],
  },
  '04': {
    fields: [
      (draft) => hasTranslatableText(draft.descriptions.object.chapo),
      (draft) => hasTranslatableText(draft.descriptions.object.description),
    ],
  },
  // Renumbered 2026-06-11: '05' = Médias (computeSectionCompletion : cible par type), '06' = the type block.
  '06': {
    fields: [
      // §46-gated (RES menus, etc.) → complet ; sinon chambres présentes ; sinon (HEB roomless,
      // §64) crédité par une capacité max renseignée — la capacité d'accueil vit en §06 pour HEB.
      (draft) =>
        Boolean(draft.rooms?.unavailableReason) ||
        (draft.rooms?.items.length ?? 0) > 0 ||
        draft.capacityPolicies.capacityItems.some((item) => item.metricCode === 'max_capacity' && hasText(item.value)),
    ],
  },
  '07': {
    fields: [
      // Aligned with the section pill: a metric row with an EMPTY value is not progress.
      // La politique de groupe reste facultative.
      (draft) => draft.capacityPolicies.capacityItems.some((item) => hasText(item.value)),
    ],
  },
  '08': {
    fields: [
      (draft) => draft.distinctions.distinctionGroups.some((group) => group.items.length > 0),
    ],
  },
  // Renumbered 2026-06-15 (user): Accessibilité is §09.
  '09': {
    fields: [
      (draft) => draft.distinctions.accessibilityLabels.length > 0 || draft.distinctions.accessibilityAmenityCoverage.length > 0,
    ],
  },
  '11': {
    fields: [
      (draft) => draft.tags.displayed.length > 0,
    ],
  },
  '12': {
    fields: [
      (draft) => draft.characteristics.selectedPaymentCodes.length > 0,
      (draft) => draft.characteristics.selectedLanguages.length > 0,
    ],
  },
  '13': {
    fields: [
      (draft) => draft.pricing.prices.length > 0,
    ],
  },
  '14': {
    fields: [
      (draft) => draft.openings.periods.length > 0,
    ],
  },
  '15': {
    fields: [
      (draft) => draft.relationships.relatedObjects.length > 0,
    ],
  },
  // Les adhésions restent facultatives ; il faut une organisation éditrice (un partenaire ne suffit pas).
  '17': {
    fields: [
      (draft) => draft.relationships.organizationLinks.some((link) => link.roleCode === 'publisher'),
    ],
  },
  '19': {
    fields: [
      (draft) => draft.relationships.actors.length > 0,
    ],
  },
  '21': {
    fields: [
      (draft) => draft.generalInfo.commercialVisibility,
      (draft) => draft.publication.status || draft.generalInfo.status,
    ],
  },
  '22': {
    fields: [
      (draft) => draft.syncIdentifiers.externalIdentifiers.length > 0 || draft.syncIdentifiers.origins.length > 0,
    ],
  },
};

function isFilled(value: CompletionValue): boolean {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    return hasText(value);
  }

  if (typeof value === 'number') {
    return Number.isFinite(value);
  }

  if (Array.isArray(value)) {
    return value.length > 0;
  }

  if (value && typeof value === 'object' && 'baseValue' in value && 'values' in value) {
    return hasTranslatableText(value as WorkspaceTranslatableField);
  }

  return value != null;
}

export function computeSectionCompletion(
  num: string,
  draft: ObjectWorkspaceModules,
  archetype?: ArchetypeCode,
  typeCode?: string,
): number | null {
  if (num === '02') {
    const { main } = draft.location;
    const checks = [hasMainGps(draft), hasCommune(draft)];
    if (archetype !== 'ITI' && !main.noStreetAddress) {
      checks.push(hasText(main.address1), hasText(main.postcode));
    }
    return Math.round(100 * checks.filter(Boolean).length / checks.length);
  }
  if (num === '06' && archetype === 'VIS') {
    return typeBlockApplicable(draft, archetype, typeCode)
      ? 100 * measureTypeBlock(draft, archetype, typeCode)
      : null;
  }
  // Le §06 suit la donnée porteuse de son archétype ; la règle HEB reste le repli.
  if (num === '06' && archetype && archetype !== 'HEB') {
    return measureTypeBlock(draft, archetype, typeCode) * 100;
  }
  if (num === '05' && typeCode !== 'PNA') {
    const checks = [
      countObjectPhotos(draft.media) >= photoTargetFor(archetype, typeCode),
      draft.media.objectItems.some((item) => item.isMain),
    ];
    return Math.round((100 * checks.filter(Boolean).length) / checks.length);
  }
  if (num === '09' && draft.visitorInformation?.wheelchairAccess) {
    return draft.visitorInformation.wheelchairConflict ? 0 : 100;
  }
  if (typeCode === 'PNA') {
    if (isQuietNaturalSiteSection(num, draft, typeCode)) return null;
    if (num === '03') return contactScope(draft, typeCode).hasContact ? 100 : 0;
    if (num === '05') return clamp01(countObjectPhotos(draft.media) / photoTargetFor(archetype, typeCode)) * 100;
    if (NATURAL_SITE_OPTIONAL_SECTIONS.has(num)) return 100;
  }
  if (num === '10') {
    const scope = sustainabilityScope(draft);
    return scope.excluded ? null : scope.conflict ? 0 : 100;
  }
  if (archetype === 'ITI') {
    // Labels and admission charges are optional for a public trail.
    if (num === '08' || num === '13') return 100;
  }
  const rule = SECTION_COMPLETION_RULES[num];
  if (!rule || rule.fields.length === 0) {
    return 100;
  }

  const filled = rule.fields.filter((field) => isFilled(field(draft))).length;
  return Math.round((filled / rule.fields.length) * 100);
}

export function completionStatusFor(pct: number | null): SectionCompletionStatus {
  return pct === null ? 'na' : pct >= 80 ? 'ok' : 'warn';
}

// Keep the expected essential and complementary weights in the 80:15 ratio.
// Exclude inapplicable checks. Labels and other enrichment are shown in their own sections.

export type CompletionStatus = 'red' | 'orange' | 'green';

/**
 * Cible de photos pour le plein crédit de l'essentiel « photos » (richesse min(n/cible, 1)).
 * Défaut 4 (« 4 photos = 100 % », décision PO 2026-06-18). Cibles réduites par archétype où peu de
 * visuels suffisent (décision PO 2026-06-18) : FMA = 1 (une affiche suffit pour un événement) ;
 * SRV = 2 (OT / commerce / service public), PNA = 1. Davantage de photos
 * reste un plus mais l'absence au-delà de la cible ne pénalise jamais ces types.
 */
const PHOTO_TARGET = 4;
const PHOTO_TARGET_BY_ARCHETYPE: Partial<Record<ArchetypeCode, number>> = {
  FMA: 1,
  SRV: 2,
};
export function photoTargetFor(archetype?: ArchetypeCode, typeCode?: string): number {
  if (typeCode === 'PNA') return 1;
  return (archetype && PHOTO_TARGET_BY_ARCHETYPE[archetype]) || PHOTO_TARGET;
}

interface VisitorDimension {
  id: string;
  measure: (draft: ObjectWorkspaceModules, archetype: ArchetypeCode, typeCode?: string) => number;
  applicable?: (draft: ObjectWorkspaceModules, archetype: ArchetypeCode, typeCode?: string) => boolean;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function bool01(value: boolean): number {
  return value ? 1 : 0;
}

/** Équipements sélectionnés hors famille « accessibility » (évite le double-emploi §06/§09). */
function nonAccessibilityAmenityCount(draft: ObjectWorkspaceModules): number {
  const accessibilityCodes = new Set(
    draft.characteristics.amenityGroups
      .filter((group) => group.familyCode === 'accessibility')
      .flatMap((group) => group.options.map((option) => option.code)),
  );
  return draft.characteristics.selectedAmenityCodes.filter((code) => !accessibilityCodes.has(code)).length;
}

function hasMainGps(draft: ObjectWorkspaceModules): boolean {
  const { latitude, longitude } = draft.location.main;
  return parseMainGpsPair(latitude, longitude).status === 'valid';
}

function hasCommune(draft: ObjectWorkspaceModules): boolean {
  return hasText(draft.location.main.codeInsee) || hasText(draft.location.main.city);
}

function typeBlockApplicable(draft: ObjectWorkspaceModules, archetype: ArchetypeCode, typeCode?: string): boolean {
  if (archetype !== 'VIS' || typeCode === 'PNA') return true;
  return !visitScope(draft).excluded || nonAccessibilityAmenityCount(draft) > 0;
}

/** Slot 7 « équipements ou équivalent » — la donnée porteuse du §06, par archétype. */
function measureTypeBlock(draft: ObjectWorkspaceModules, archetype: ArchetypeCode, typeCode?: string): number {
  const { capacityPolicies, rooms, menus, activity, itinerary, event, characteristics } = draft;
  switch (archetype) {
    case 'HEB':
      return bool01(
        capacityPolicies.capacityItems.some((item) => item.metricCode === 'max_capacity' && hasText(item.value)) ||
          rooms.items.length > 0 ||
          Boolean(rooms.unavailableReason),
      );
    case 'RES':
      return bool01(
        capacityPolicies.capacityItems.some((item) => item.metricCode === 'seats' && hasText(item.value)) ||
          menus.items.length > 0,
      );
    case 'ASC':
      return bool01(
        hasText(activity.durationMin) ||
          hasText(activity.minParticipants) ||
          hasText(activity.maxParticipants) ||
          hasText(activity.minAge) ||
          hasText(activity.difficultyLevel),
      );
    case 'ITI':
      return bool01(Boolean(itinerary.trackGeojson) || hasText(itinerary.geometrySummary));
    case 'VIS':
      if (typeCode === 'PNA') return bool01(Boolean(draft.visitorInformation?.pnaAccess));
      if (visitScope(draft).conflict) return 0;
      return bool01(nonAccessibilityAmenityCount(draft) > 0);
    case 'SRV':
      // N-A pour SPU (toilettes/eau, pas de §06) nécessiterait le type DB brut, pas seulement
      // l'archétype SRV — raffinement différé (spec décision PO #5).
      return bool01(characteristics.selectedAmenityCodes.length > 0);
    case 'FMA':
      // Une date renseignée, comme validateForPublication : une ligne d’occurrence vide ne compte pas.
      return bool01(hasText(event.startDate)
        || event.occurrences.some((occurrence) => hasText(occurrence.startAt) || hasText(occurrence.endAt)));
    default:
      return 1;
  }
}

const ESSENTIAL_DIMENSIONS: VisitorDimension[] = [
  { id: 'name', measure: (d) => bool01(hasText(d.generalInfo.name)) },
  {
    id: 'subcategory',
    // Aucun domaine de taxonomie pour ce type ⇒ N-A ; sinon ≥1 domaine assigné.
    measure: (d) => bool01(d.taxonomy.domains.some((domain) => Boolean(domain.assignment))),
    applicable: (d) => d.taxonomy.domains.length > 0,
  },
  { id: 'location', measure: (d) => bool01(hasMainGps(d) && hasCommune(d)) },
  {
    id: 'contact',
    measure: (d, _a, type) => bool01(contactScope(d, type).hasContact === true),
    applicable: (d, _a, type) => !contactScope(d, type).excluded,
  },
  {
    id: 'description',
    measure: (d) =>
      bool01(hasTranslatableText(d.descriptions.object.chapo) && hasTranslatableText(d.descriptions.object.description)),
  },
  { id: 'photos', measure: (d, a, type) => clamp01(countObjectPhotos(d.media) / photoTargetFor(a, type)) },
  { id: 'typeBlock', measure: measureTypeBlock, applicable: typeBlockApplicable },
  { id: 'tags', measure: (d) => bool01(d.tags.displayed.length > 0) },
];

const COMPLEMENTARY_DIMENSIONS: VisitorDimension[] = [
  {
    id: 'pricing',
    measure: (d) => bool01(d.pricing.prices.length > 0),
    applicable: (d, a, type) => a !== 'SRV' && ((a !== 'ITI' && type !== 'PNA') || d.pricing.prices.length > 0),
  },
  {
    id: 'opening',
    measure: (d) => bool01(d.openings.periods.length > 0),
    applicable: (d, a, type) => a !== 'ITI' && (type !== 'PNA' || d.openings.periods.length > 0),
  },
  { id: 'trailStatus', measure: (d) => bool01(hasText(d.itinerary.openStatus) || hasText(d.itinerary.statusNote)), applicable: (_d, a) => a === 'ITI' },
  { id: 'links', measure: (d) => bool01(d.relationships.relatedObjects.length > 0) },
  {
    id: 'attachments',
    measure: (d) => bool01(d.relationships.organizationLinks.length > 0 || d.memberships.items.length > 0),
  },
  { id: 'legal', measure: (d) => bool01(d.legal.records.length > 0), applicable: (d, a) => a !== 'ITI' || d.legal.records.length > 0 },
  {
    id: 'externalIds',
    measure: (d) => bool01(d.syncIdentifiers.externalIdentifiers.length > 0 || d.syncIdentifiers.origins.length > 0),
  },
  {
    id: 'subPlaces',
    measure: (d) => bool01(d.location.places.length > 0),
    applicable: (_d, a) => a === 'ITI' || a === 'VIS',
  },
];

function applicableDimensions(
  dimensions: VisitorDimension[],
  draft: ObjectWorkspaceModules,
  archetype: ArchetypeCode,
  typeCode?: string,
): VisitorDimension[] {
  return dimensions.filter((dimension) => dimension.applicable?.(draft, archetype, typeCode) ?? true);
}

function weightedMeasures(
  dimensions: VisitorDimension[],
  groupWeight: number,
  draft: ObjectWorkspaceModules,
  archetype: ArchetypeCode,
  typeCode?: string,
  omitCounter = false,
) {
  const weight = groupWeight / dimensions.length;
  const applicable = applicableDimensions(dimensions, draft, archetype, typeCode);
  return (omitCounter ? applicable.filter(dimension => dimension.id !== 'typeBlock') : applicable).map((dimension) => ({
    weight,
    value: clamp01(dimension.measure(draft, archetype, typeCode)),
  }));
}

export function computeOverallCompletion(
  draft: ObjectWorkspaceModules,
  archetype: ArchetypeCode,
  typeCode?: string,
): number {
  return completionPercentage(draft, archetype, typeCode, false);
}

/** Legacy editor ring only, after the current SPU assignment was verified. */
export function computeUnstaffedCounterDisplay(draft: ObjectWorkspaceModules): number {
  return completionPercentage(draft, 'SRV', 'SPU', true);
}

function completionPercentage(
  draft: ObjectWorkspaceModules, archetype: ArchetypeCode, typeCode: string | undefined, omitCounter: boolean,
): number {
  const checks = [
    ...weightedMeasures(ESSENTIAL_DIMENSIONS, 80, draft, archetype, typeCode, omitCounter),
    ...weightedMeasures(COMPLEMENTARY_DIMENSIONS, 15, draft, archetype, typeCode),
  ];
  if (!checks.length) return 0;
  if (checks.every(({ value }) => value === 1)) return 100;
  const earned = checks.reduce((sum, { value, weight }) => sum + value * weight, 0);
  const expected = checks.reduce((sum, { weight }) => sum + weight, 0);
  return Math.min(99, Math.round(100 * earned / expected));
}

/**
 * Statut tricolore « perçu visiteur », découplé du %.
 *   🔴 rouge  : au moins un bloquant de publication (droits §21 inclus) — via validateForPublication.
 *   🟢 vert   : aucun bloquant ET tous les essentiels applicables présents.
 *   🟠 orange : aucun bloquant mais un essentiel manque.
 */
export function computeCompletionStatus(
  draft: ObjectWorkspaceModules,
  permissions: ObjectWorkspacePermissions,
  archetype: ArchetypeCode,
  typeCode?: string,
): CompletionStatus {
  if (validateForPublication(draft, permissions, archetype, typeCode).blockers.length > 0) {
    return 'red';
  }
  const essentials = applicableDimensions(ESSENTIAL_DIMENSIONS, draft, archetype, typeCode);
  const allPresent = essentials.every((dim) => dim.measure(draft, archetype, typeCode) >= 1);
  return allPresent ? 'green' : 'orange';
}

/** Sections sans exigence tant qu’elles sont vides : ni « complètes » ni « à compléter ». */
function isOptionalAndEmpty(num: string, draft: ObjectWorkspaceModules, archetype?: ArchetypeCode): boolean {
  switch (num) {
    case '08':
      return archetype === 'ITI' && !draft.distinctions.distinctionGroups.some((group) => group.items.length > 0);
    case '10': {
      const scope = sustainabilityScope(draft);
      return !scope.excluded && !scope.conflict
        && !draft.sustainability.categories.some(({ actions }) => actions.some(({ selected }) => selected));
    }
    case '13':
      return (archetype === 'ITI' || archetype === 'SRV')
        && draft.pricing.prices.length === 0 && draft.pricing.discounts.length === 0;
    case '16':
      return draft.places.items.length === 0 && draft.location.zoneCodes.length === 0;
    case '22':
      return draft.syncIdentifiers.externalIdentifiers.length === 0 && draft.syncIdentifiers.origins.length === 0;
    default:
      return false;
  }
}

/** §18 : ce qui reste à traiter, dit en un mot dans le menu. */
function legalGap(draft: ObjectWorkspaceModules, archetype?: ArchetypeCode, typeCode?: string): string | null {
  if (draft.legal.unavailableReason) return 'Indisponible';
  const today = new Date().toISOString().slice(0, 10);
  if (hasExpiredRequiredDocument(draft.legal.records, today)) return 'Expiré';
  const lapsed = findLapsedDocument(draft.legal.records, today);
  if (lapsed) return lapsed.label;
  if (hasExpiringRequiredDocument(draft.legal.records, today)) return 'À renouveler';
  // Un sentier ou un site naturel n’a pas de SIRET à fournir.
  if (archetype !== 'ITI' && typeCode !== 'PNA' && !readLegalScalar(draft.legal.records, 'siret')) return 'Sans SIRET';
  return null;
}

export function computeSectionCompletions(
  draft: ObjectWorkspaceModules,
  items: SectionItem[],
  archetype?: ArchetypeCode,
  typeCode?: string,
): SectionCompletion[] {
  return items.map((item) => {
    const pct = computeSectionCompletion(item.num, draft, archetype, typeCode);
    const visitConflict = item.num === '06' && archetype === 'VIS' && visitScope(draft).conflict;
    const contactConflict = item.num === '03' && contactScope(draft, typeCode).conflict;
    const legalAlert = item.num === '18' && legalGap(draft, archetype, typeCode) !== null;
    const stat = visitConflict || contactConflict || legalAlert ? 'warn'
      : isQuietNaturalSiteSection(item.num, draft, typeCode) || isOptionalAndEmpty(item.num, draft, archetype)
        ? 'quiet'
        : completionStatusFor(pct);
    return {
      num: item.num,
      label: item.label,
      pct,
      stat,
    };
  });
}

/** Short nav hint (design ref: EN/CRE, 4/6) — falls back to percent. */
export function computeNavHint(
  num: string,
  draft: ObjectWorkspaceModules,
  pct: number | null,
  archetype?: ArchetypeCode,
  typeCode?: string,
): string {
  if (isQuietNaturalSiteSection(num, draft, typeCode)) return '';
  if (num === '03' && contactScope(draft, typeCode).conflict) return 'À vérifier';
  if (pct === null) return 'Non applicable';
  if (isOptionalAndEmpty(num, draft, archetype)) return 'Facultatif';
  if (num === '06' && archetype === 'VIS' && visitScope(draft).conflict) return 'Visite à vérifier';
  if (num === '10' && sustainabilityScope(draft).conflict) return 'À vérifier';
  if (num === '06' && typeCode === 'PNA' && !draft.visitorInformation?.pnaAccess) return 'Accès à renseigner';
  if (archetype === 'ITI' && num === '06') {
    return draft.itinerary.trackGeojson || hasText(draft.itinerary.geometrySummary) ? 'Tracé' : 'Sans tracé';
  }
  if (num === '04') {
    const langs = draft.descriptions.availableLanguages;
    const object = draft.descriptions.object;
    const missing = langs.filter(
      (code) => !object.chapo.values[code] && !object.description.values[code],
    );
    if (missing.length > 0 && missing.length < langs.length) {
      return missing.map((c) => c.slice(0, 2).toUpperCase()).join('/');
    }
    if (missing.length === langs.length && langs.length > 1) {
      return `${langs.length - 1} lang.`;
    }
  }
  if (num === '05') {
    const target = photoTargetFor(archetype, typeCode);
    const photos = countObjectPhotos(draft.media);
    if (photos > 0 && photos < target) {
      return `${photos}/${target}`;
    }
  }
  if (num === '08') {
    const expired = draft.distinctions.distinctionGroups.flatMap((g) => g.items).filter(
      (item) => item.validUntil && new Date(item.validUntil) < new Date(),
    );
    if (expired.length > 0) {
      return `${expired.length} expir.`;
    }
  }
  if (num === '19' && draft.providerFollowUp.notes.length > 0) {
    return `${draft.providerFollowUp.notes.length} note(s)`;
  }
  if (num === '18') {
    const gap = legalGap(draft, archetype, typeCode);
    if (gap) return gap;
  }
  if (pct >= 100) {
    return '';
  }
  return `${pct}%`;
}
