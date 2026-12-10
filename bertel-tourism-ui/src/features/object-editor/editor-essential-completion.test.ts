import { parseMainLocation, parseObjectWorkspace, type ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import type { ObjectDetail } from '../../types/domain';
import { TYPE_ARCHETYPES } from './archetypes';
import { evaluateEssentialCompletion, type EssentialCriterionCode } from './editor-essential-completion';
import { fullModulesFixture } from './sections/section-fixture.test-utils';

const asOf = '2026-12-10';
const taxonId = '9c8523ce-2dba-4c1f-8bf5-ef6b318da675';

function fixture(type = 'PNA') {
  const draft = fullModulesFixture();
  draft.location.main.codeInsee = '97422';
  draft.taxonomy.completionCategory = { status: 'configured', assignableNodeIds: [taxonId] };
  draft.taxonomy.domains = [{
    domain: `taxonomy_${type.toLowerCase()}`,
    objectType: type,
    description: '',
    label: 'Nature',
    nodes: [{
      id: taxonId, code: 'nature', label: 'Nature', description: '', parentId: null,
      parentCode: null, depth: 0, isAssignable: true, position: 0,
    }],
    assignment: {
      recordId: null, nodeId: taxonId, code: 'nature', label: 'Nature', description: '',
      depth: 0, path: [], updatedAt: '', source: '',
    },
  }];
  return draft;
}

function status(draft: ObjectWorkspaceModules, code: EssentialCriterionCode, type = 'PNA') {
  return evaluateEssentialCompletion(draft, type, { asOf }).criteria.find((criterion) => criterion.code === code)?.status;
}

describe('essential completion v4', () => {
  it('uses the five shared criteria and only the applicable type-specific criteria', () => {
    const shared = ['identity', 'location', 'contact', 'description', 'public_media'];
    const extra: Record<string, string> = { HEB: 'capacity', ITI: 'itinerary', FMA: 'event_date' };
    for (const [type, meta] of Object.entries(TYPE_ARCHETYPES)) {
      const expected = extra[meta.archetype] ? [...shared, extra[meta.archetype]] : shared;
      expect(evaluateEssentialCompletion(fixture(type), type, { asOf }).criteria.map(({ code }) => code)).toEqual(expected);
    }
    expect(evaluateEssentialCompletion(fixture(), 'ORG', { asOf })).toEqual({
      score: null, applicable: 0, complete: 0, criteria: [], enrichments: [],
    });
  });

  it('verifies the primary taxonomy and confirmed GPS commune without a street', () => {
    const draft = fixture();
    draft.location.main.address1 = '';
    draft.location.main.postcode = '';
    expect(evaluateEssentialCompletion(draft, 'PNA', { asOf }).score).toBe(100);
    const domain = draft.taxonomy.domains[0];
    draft.taxonomy.domains.push({ ...domain, domain: 'taxonomy_pcu' });
    domain.assignment = null;
    expect(status(draft, 'identity')).toBe('missing');
    draft.taxonomy.unavailableReason = 'Unavailable';
    expect(status(draft, 'identity')).toBe('unavailable');
    draft.location.main.codeInsee = '';
    expect(status(draft, 'location')).toBe('missing');
    draft.location.main.codeInsee = '97499';
    expect(status(draft, 'location')).toBe('missing');
    draft.location.main.codeInsee = '97422';
    draft.location.main.latitude = '0';
    draft.location.main.longitude = '0';
    expect(status(draft, 'location')).toBe('missing');
    expect(parseMainLocation({ address: { code_insee: '97422' } })).toMatchObject({
      codeInsee: '97422', authoritativeCommuneCode: '97422',
    });
  });

  it('credits the name alone only when the loaded registry confirms there is no configured category', () => {
    const draft = fixture();
    draft.taxonomy.completionCategory = { status: 'configured', assignableNodeIds: [] };
    expect(status(draft, 'identity')).toBe('missing');
    draft.taxonomy.domains = [];
    draft.taxonomy.completionCategory = { status: 'not_configured' };
    expect(status(draft, 'identity')).toBe('complete');
    draft.taxonomy.completionCategory = { status: 'unavailable' };
    expect(status(draft, 'identity')).toBe('unavailable');
    draft.taxonomy.completionCategory = undefined;
    expect(status(draft, 'identity')).toBe('unavailable');
  });

  it('scores one publishable visual and rejects inputs which are only visible privately or out of date', () => {
    const draft = fixture();
    const root = draft.media.objectItems[0];
    draft.media.objectItems = [{ ...root, typeCode: 'video', visibility: '', rawVisibility: null, rightsExpiresAt: asOf }];
    expect(status(draft, 'public_media')).toBe('complete');
    for (const patch of [
      { visibility: 'partners' }, { visibility: 'mystery' }, { isPublished: false }, { url: ' \u00a0 ' },
      { rightsExpiresAt: '2026-12-09' }, { typeCode: 'brochure_pdf' }, { placeId: 'site-2' },
      { portalUploadId: 'pending-approval' }, { rawVisibility: '' },
      { url: '/photo.jpg' }, { url: 'photo.jpg' }, { url: 'https:///photo.jpg' },
      { url: 'https://redacted@cdn.example/photo.jpg' }, { url: 'https://cdn.example:70000/photo.jpg' },
      { url: 'https://cdn.example/photo name.jpg' }, { url: 'https://cdn.example\\photo.jpg' },
    ]) {
      draft.media.objectItems = [{ ...root, visibility: '', rawVisibility: null, ...patch }];
      expect(status(draft, 'public_media')).toBe('missing');
    }
    draft.media.objectItems = [{ ...root, url: ' HTTPS://cdn.example:8443/photo%20nom.jpg?version=1#visuel ' }];
    expect(status(draft, 'public_media')).toBe('complete');
    draft.media.objectItems = [{ ...root, visibility: '', rawVisibility: undefined }];
    expect(status(draft, 'public_media')).toBe('unavailable');
    expect(evaluateEssentialCompletion(draft, 'PNA', { asOf }).score).toBeNull();
    draft.media.objectItems = [{ ...root, rightsExpiresAt: asOf }];
    expect(evaluateEssentialCompletion(draft, 'PNA').score).toBeNull();
  });

  it('requires a canonical description and a complete language pair', () => {
    const draft = fixture();
    draft.descriptions.object.chapo = { baseValue: '', values: { en: 'Introduction' } };
    draft.descriptions.object.description = { baseValue: '', values: { fr: 'Texte' } };
    expect(status(draft, 'description')).toBe('missing');
    draft.descriptions.object.description.values.en = 'Description';
    expect(status(draft, 'description')).toBe('complete');
    draft.descriptions.object.visibility = 'private';
    expect(status(draft, 'description')).toBe('missing');
    draft.descriptions.canonicalTextEvidence = 'unavailable';
    expect(status(draft, 'description')).toBe('unavailable');
    const fromApi = parseObjectWorkspace({
      id: 'PNARUN0000000001', name: 'Site', type: 'PNA',
      raw: { canonical_description: null, description: 'Organisation', description_chapo: 'Accueil' },
    } as ObjectDetail, ['fr']);
    expect(fromApi.descriptions.object.description.baseValue).toBe('Organisation');
    expect(status(fromApi, 'description')).toBe('missing');
    const malformedTranslation = parseObjectWorkspace({
      id: 'PNARUN0000000001', name: 'Site', type: 'PNA',
      raw: { canonical_description: { description_i18n: { en: 7 }, description_chapo_i18n: { en: 'Introduction' } } },
    } as ObjectDetail, ['fr']);
    expect(status(malformedTranslation, 'description')).toBe('missing');
  });

  it('only removes the public contact criterion for a confirmed PNA declaration', () => {
    const draft = fixture();
    draft.contacts.objectItems[0].isPublic = false;
    draft.visitorInformation.publicContactNotApplicable = true;
    expect(status(draft, 'contact')).toBe('unavailable');
    draft.visitorInformation.hasPublicContact = false;
    expect(evaluateEssentialCompletion(draft, 'PNA', { asOf })).toMatchObject({
      score: 100, applicable: 4, complete: 4,
    });
    expect(status(draft, 'contact', 'PCU')).toBe('missing');
    draft.contacts.objectItems[0].isPublic = true;
    expect(status(draft, 'contact')).toBe('complete');
    draft.contacts.publicContactReadUnavailable = true;
    draft.visitorInformation.hasPublicContact = undefined;
    expect(status(draft, 'contact')).toBe('unavailable');
    draft.visitorInformation.hasPublicContact = true;
    expect(status(draft, 'contact')).toBe('complete');
  });

  it('uses a current positive capacity or a complete quantified accommodation inventory', () => {
    const draft = fixture('HOT');
    const room = draft.rooms.items[0];
    draft.capacityPolicies.capacityItems[0].effectiveTo = '2026-12-09';
    expect(status(draft, 'capacity', 'HOT')).toBe('complete');
    draft.rooms.items = [room, { ...room, recordId: 'r2', quantity: '' }];
    expect(status(draft, 'capacity', 'HOT')).toBe('missing');
    draft.rooms.items[1].published = false;
    expect(status(draft, 'capacity', 'HOT')).toBe('complete');
    draft.rooms.items = [];
    draft.capacityPolicies.capacityItems[0].effectiveTo = asOf;
    expect(status(draft, 'capacity', 'HOT')).toBe('complete');
    draft.capacityPolicies.capacityItems[0].metricCode = 'pitches';
    expect(status(draft, 'capacity', 'HOT')).toBe('missing');
    expect(status(draft, 'capacity', 'CAMP')).toBe('complete');
  });

  it('requires a usable event date or route geometry rather than a placeholder', () => {
    const draft = fixture('FMA');
    draft.event.startDate = '2026-02-31';
    draft.event.occurrences = [{ recordId: null, startAt: '', endAt: '2026-12-10T09:00:00+04:00', state: 'scheduled' }];
    expect(status(draft, 'event_date', 'FMA')).toBe('missing');
    draft.event.occurrences[0].startAt = '2026-12-10T10:00:00+04:00';
    expect(status(draft, 'event_date', 'FMA')).toBe('missing');
    draft.event.occurrences[0].endAt = '2026-12-10T07:00:00Z';
    expect(status(draft, 'event_date', 'FMA')).toBe('complete');
    draft.event.occurrences = [];
    draft.event.startDate = '2026-12-11';
    draft.event.endDate = '2026-12-10';
    expect(status(draft, 'event_date', 'FMA')).toBe('missing');
    draft.itinerary.geometrySummary = 'none';
    draft.itinerary.trackGeojson = { type: 'LineString', coordinates: [] };
    expect(status(draft, 'itinerary', 'ITI')).toBe('missing');
    draft.itinerary.trackGeojson.coordinates = [[55.3, -21.2], [55.3, -21.2]];
    expect(status(draft, 'itinerary', 'ITI')).toBe('missing');
    draft.itinerary.trackGeojson.coordinates = [[55.3, -21.2], [55.4, -21.3]];
    expect(status(draft, 'itinerary', 'ITI')).toBe('complete');
  });

  it('keeps enrichment evidence out of the denominator', () => {
    const draft = fixture();
    const completed = evaluateEssentialCompletion(draft, 'PNA', { asOf });
    expect(completed.enrichments).toContain('Tags');
    draft.tags.displayed = [];
    draft.pricing.prices[0].amount = '';
    const current = evaluateEssentialCompletion(draft, 'PNA', { asOf });
    expect(current).toMatchObject({ score: completed.score, applicable: completed.applicable, complete: completed.complete });
    expect(current.enrichments).not.toContain('Tags');
    expect(current.enrichments).not.toContain('Tarifs');
  });
});
