import {
  computeCompletionStatus,
  computeNavHint,
  computeOverallCompletion,
  computeSectionCompletion,
  computeSectionCompletions,
} from './editor-completion';
import { allowAll, fullModulesFixture } from './sections/section-fixture.test-utils';
import type { ArchetypeCode } from './archetypes';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';

/** Clone the fixture's lone photo `count` times (only the first is the cover). */
function withPhotos(draft: ObjectWorkspaceModules, count: number): ObjectWorkspaceModules {
  const base = draft.media.objectItems[0];
  draft.media.objectItems = Array.from({ length: count }, (_, index) => ({
    ...base,
    id: `m${index}`,
    isMain: index === 0,
  }));
  return draft;
}

describe('editor completion — per-section scoring (nav rows)', () => {
  it('scores itinerary geometry and departure without requiring lodging, labels or admission prices', () => {
    const draft = fullModulesFixture();
    draft.rooms.items = [];
    draft.capacityPolicies.capacityItems = [];
    draft.location.main.address1 = '';
    draft.location.main.postcode = '';
    draft.itinerary.geometrySummary = '';
    expect(computeSectionCompletion('02', draft, 'ITI')).toBe(100);
    expect(computeSectionCompletion('06', draft, 'ITI')).toBe(100);
    draft.itinerary.trackGeojson = null;
    expect(computeSectionCompletion('06', draft, 'ITI')).toBe(0);
    expect(computeSectionCompletion('08', draft, 'ITI')).toBe(100);
    expect(computeSectionCompletion('13', draft, 'ITI')).toBe(100);
  });
  it('scores an empty descriptions module low', () => {
    const draft = fullModulesFixture();
    draft.descriptions.object.chapo = { baseValue: '', values: {} };
    draft.descriptions.object.description = { baseValue: '', values: {} };

    expect(computeSectionCompletion('04', draft)).toBe(0);
  });

  it('scores a fully filled descriptions module at 100', () => {
    const draft = fullModulesFixture();

    expect(computeSectionCompletion('04', draft)).toBe(100);
  });

  it('scores §06 incomplete when a HEB object has neither rooms nor a max capacity, complete when gated', () => {
    const draft = fullModulesFixture();
    draft.rooms.items = [];
    draft.capacityPolicies.capacityItems = [];
    expect(computeSectionCompletion('06', draft)).toBeLessThan(100);

    draft.rooms.unavailableReason = 'Module non applicable au type RES.';
    expect(computeSectionCompletion('06', draft)).toBe(100);
  });

  it('§06 counts a roomless HEB as complete when max_capacity has a value (§64)', () => {
    const draft = fullModulesFixture();
    draft.rooms.items = [];
    draft.rooms.unavailableReason = null;
    draft.capacityPolicies.capacityItems = [
      { recordId: 'r1', metricId: 'm', metricCode: 'max_capacity', metricLabel: 'Capacité max.', unit: 'pax', value: '8', effectiveFrom: '', effectiveTo: '' },
    ];
    expect(computeSectionCompletion('06', draft)).toBe(100);
  });

  it('§07 — a metric row with an EMPTY value does not count as complete (rail = pill)', () => {
    const draft = fullModulesFixture();
    draft.capacityPolicies.capacityItems[0].value = '';
    draft.capacityPolicies.groupPolicy = { minSize: '', maxSize: '', groupOnly: false, notes: '' };

    expect(computeSectionCompletion('07', draft)).toBe(0);
  });

  it('computeNavHint surfaces missing language codes for section 04', () => {
    const draft = fullModulesFixture();
    draft.descriptions.object.chapo.values = { fr: 'Accroche' };
    draft.descriptions.object.description.values = { fr: 'Desc' };

    expect(computeNavHint('04', draft, 50)).toMatch(/EN/);
  });
});

describe('une règle par section : complet, à compléter, facultatif', () => {
  const row = (num: string, draft: ObjectWorkspaceModules, archetype: ArchetypeCode = 'HEB', typeCode = 'HOT') =>
    computeSectionCompletions(draft, [{ num, label: num }], archetype, typeCode)[0];

  it('§05 attend le nombre de photos visé', () => {
    const draft = fullModulesFixture();
    expect(row('05', draft)).toMatchObject({ pct: 50, stat: 'warn' });
    expect(computeNavHint('05', draft, 50, 'HEB', 'HOT')).toBe('1/4');
    expect(row('05', withPhotos(draft, 4)).stat).toBe('ok');
  });

  it('§06 d’un restaurant sans couverts ni menu est à compléter', () => {
    const draft = fullModulesFixture();
    draft.capacityPolicies.capacityItems = [];
    draft.menus.items = [];
    expect(row('06', draft, 'RES', 'RES').stat).toBe('warn');
  });

  it('§06 d’un événement demande une date : une occurrence vide ne compte pas', () => {
    const draft = fullModulesFixture();
    draft.event.startDate = '';
    draft.event.occurrences = [{ recordId: null, startAt: '', endAt: '', state: 'scheduled' }];
    expect(row('06', draft, 'FMA', 'FMA')).toMatchObject({ pct: 0, stat: 'warn' });
    draft.event.occurrences = [{ recordId: null, startAt: '', endAt: '2026-07-01T18:00', state: 'scheduled' }];
    expect(row('06', draft, 'FMA', 'FMA').stat).toBe('ok');
  });

  it('§17 demande le rôle éditeur : un partenaire seul ne suffit pas', () => {
    const draft = fullModulesFixture();
    draft.relationships.organizationLinks = [{ ...draft.relationships.organizationLinks[0], roleId: 'contributor', roleCode: 'contributor' }];
    expect(row('17', draft).stat).toBe('warn');
  });

  it('§07, §11, §17 et §19 suivent ce que la section demande', () => {
    const draft = fullModulesFixture();
    draft.capacityPolicies.groupPolicy = { minSize: '', maxSize: '', groupOnly: false, notes: '' };
    draft.memberships.items = [];
    draft.providerFollowUp.notes = [];
    expect(row('07', draft).stat).toBe('ok');
    expect(row('17', draft).stat).toBe('ok');
    expect(row('19', draft).stat).toBe('ok');
    draft.tags.displayed = [];
    expect(row('11', draft).stat).toBe('warn');
  });

  it('§18 reste à compléter sans SIRET ou avec un justificatif obligatoire expiré', () => {
    const draft = fullModulesFixture();
    expect(row('18', draft).stat).toBe('warn');
    expect(computeNavHint('18', draft, 100, 'HEB', 'HOT')).toBe('Sans SIRET');
    expect(row('18', draft, 'ITI', 'ITI').stat).toBe('ok');
    draft.legal.records = [{
      recordId: 'ass', typeId: 't', typeCode: 'insurance', typeLabel: 'Assurance', category: 'assurance',
      isPublic: false, isRequired: true, valueJson: '{}', documentId: '', documentUrl: '', documentTitle: '',
      validFrom: '2020-01-01', validTo: '2020-12-31', validityMode: 'fixed', status: 'valid',
      documentRequestedAt: '', documentDeliveredAt: '', note: '', daysUntilExpiry: '',
    }];
    expect(row('18', draft, 'ITI', 'ITI').stat).toBe('warn');
    expect(computeNavHint('18', draft, 100, 'ITI', 'ITI')).toBe('Expiré');
    // Une pièce facultative périmée se signale aussi : aucun type n'est plus obligatoire.
    draft.legal.records = [{ ...draft.legal.records[0], isRequired: false }];
    expect(row('18', draft, 'ITI', 'ITI').stat).toBe('warn');
    expect(computeNavHint('18', draft, 100, 'ITI', 'ITI')).toBe('Expiré');
  });

  it('une section facultative encore vide n’est ni complète ni à compléter', () => {
    const draft = fullModulesFixture();
    draft.places.items = [];
    draft.location.zoneCodes = [];
    draft.syncIdentifiers.externalIdentifiers = [];
    draft.syncIdentifiers.origins = [];
    draft.pricing.prices = [];
    draft.pricing.discounts = [];
    for (const num of ['16', '22']) {
      expect(row(num, draft)).toMatchObject({ stat: 'quiet' });
      expect(computeNavHint(num, draft, 100, 'HEB', 'HOT')).toBe('Facultatif');
    }
    expect(row('13', draft, 'SRV', 'COM').stat).toBe('quiet');
    expect(row('13', draft).stat).toBe('warn');
  });
});

describe('editor completion — applicable visitor information', () => {
  it('scores the visitor bundle and returns nav-ready rows', () => {
    const draft = fullModulesFixture();
    const rows = computeSectionCompletions(draft, [{ num: '01', label: 'Identité' }]);

    expect(computeOverallCompletion(draft, 'HEB')).toBeGreaterThan(80);
    expect(rows).toEqual([{ num: '01', label: 'Identité', pct: 100, stat: 'ok' }]);
  });

  it('scores photos as richness min(n/4, 1) — more photos, higher score', () => {
    const two = withPhotos(fullModulesFixture(), 2);
    const four = withPhotos(fullModulesFixture(), 4);

    expect(computeOverallCompletion(four, 'HEB')).toBeGreaterThan(computeOverallCompletion(two, 'HEB'));
  });

  it('is green only when every essential is present (incl. 4 photos), orange otherwise', () => {
    const complete = withPhotos(fullModulesFixture(), 4);
    expect(computeCompletionStatus(complete, allowAll, 'HEB')).toBe('green');

    const thin = withPhotos(fullModulesFixture(), 2);
    expect(computeCompletionStatus(thin, allowAll, 'HEB')).toBe('orange');
  });

  it('is red when a publication blocker exists (missing name) regardless of richness', () => {
    const draft = withPhotos(fullModulesFixture(), 4);
    draft.generalInfo.name = '';

    expect(computeCompletionStatus(draft, allowAll, 'HEB')).toBe('red');
  });

  it('reaches 100% with all expected details and no labels, and gives labels no score weight', () => {
    const draft = withPhotos(fullModulesFixture(), 4);
    draft.legal.records = [{
      recordId: 'legal1', typeId: 'type1', typeCode: 'registration', typeLabel: 'Immatriculation',
      category: 'administratif', isPublic: false, isRequired: false, valueJson: '{}',
      documentId: '', documentUrl: '', documentTitle: '', validFrom: '', validTo: '',
      validityMode: '', status: 'valid', documentRequestedAt: '', documentDeliveredAt: '',
      note: '', daysUntilExpiry: '',
    }];
    expect(computeOverallCompletion(draft, 'HEB')).toBe(100);
    draft.distinctions.distinctionGroups = [];
    draft.distinctions.accessibilityLabels = [];
    draft.sustainability.categories = [];
    expect(computeOverallCompletion(draft, 'HEB')).toBe(100);
    draft.media.objectItems[0].typeCode = 'brochure_pdf';
    expect(computeOverallCompletion(draft, 'HEB')).toBeLessThan(100);
  });

  it('counts valid GPS and commune for a remote site with an explicit no street address', () => {
    const draft = fullModulesFixture();
    draft.location.main.address1 = '';
    draft.location.main.postcode = '';
    draft.location.main.noStreetAddress = true;
    expect(computeSectionCompletion('02', draft, 'VIS', 'PNA')).toBe(100);

    draft.location.main.longitude = '55.4 texte';
    expect(computeSectionCompletion('02', draft, 'VIS', 'PNA')).toBe(50);
    draft.location.main.longitude = '55,4';
    draft.location.main.noStreetAddress = false;
    expect(computeSectionCompletion('02', draft, 'VIS', 'PNA')).toBe(50);
  });

  it('keeps the PNA access criterion independent of the visits switch', () => {
    const draft = fullModulesFixture();
    draft.visitorInformation.visitNoOffer = true;
    expect(computeSectionCompletion('06', draft, 'VIS', 'PNA')).toBe(0);
    draft.visitorInformation.pnaAccess = 'closed_to_public';
    expect(computeSectionCompletion('06', draft, 'VIS', 'PNA')).toBe(100);
  });

  it('excludes an empty VIS visit block, then reopens it when a conflicting offer appears', () => {
    const draft = fullModulesFixture();
    draft.characteristics.selectedAmenityCodes = [];
    const items = [{ num: '06', label: 'Visite & médiation' }];
    draft.visitorInformation.visitNoOffer = true;
    expect(computeSectionCompletions(draft, items, 'VIS', 'PCU')).toEqual([
      { num: '06', label: 'Visite & médiation', pct: null, stat: 'na' },
    ]);
    const scoreWithoutOffer = computeOverallCompletion(draft, 'VIS', 'PCU');
    draft.characteristics.selectedAmenityCodes = ['visite_guidee'];
    const scoreWithConflict = computeOverallCompletion(draft, 'VIS', 'PCU');
    expect(scoreWithConflict).toBeLessThan(scoreWithoutOffer);
    expect(computeSectionCompletion('06', draft, 'VIS', 'PCU')).toBe(0);
    draft.visitorInformation.visitNoOffer = null;
    expect(computeSectionCompletion('06', draft, 'VIS', 'PCU')).toBe(100);
  });

  it('treats a verified wheelchair limitation as a documented answer', () => {
    const draft = fullModulesFixture();
    expect(computeSectionCompletion('09', draft, 'VIS', 'PNA')).toBe(100);
    draft.distinctions.accessibilityLabels = [];
    draft.distinctions.accessibilityAmenityCoverage = [];
    draft.descriptions.object.adaptedDescription = {
      ...draft.descriptions.object.adaptedDescription, baseValue: '', values: {},
    };
    expect(computeSectionCompletion('09', draft, 'VIS', 'PNA')).toBeNull();
    draft.visitorInformation.wheelchairAccess = 'unavailable';
    expect(computeSectionCompletion('09', draft, 'VIS', 'PNA')).toBe(100);
    draft.visitorInformation.wheelchairConflict = true;
    expect(computeSectionCompletion('09', draft, 'VIS', 'PNA')).toBe(0);
  });

  it('only exempts a PNA public contact explicitly declared absent and keeps real contacts counted', () => {
    const draft = withPhotos(fullModulesFixture(), 1);
    const [publicContact] = draft.contacts.objectItems;
    draft.contacts.objectItems = [{ ...publicContact, isPublic: false }];
    draft.visitorInformation.pnaAccess = 'unrestricted';
    const unanswered = computeOverallCompletion(draft, 'VIS', 'PNA');
    expect(computeSectionCompletion('03', draft, 'VIS', 'PNA')).toBe(0);
    expect(computeCompletionStatus(draft, allowAll, 'VIS', 'PNA')).toBe('orange');

    draft.visitorInformation.publicContactNotApplicable = true;
    const item = { num: '03', label: 'Contacts' };
    expect(computeSectionCompletions(draft, [item], 'VIS', 'PNA')).toEqual([{ ...item, pct: null, stat: 'quiet' }]);
    expect(computeNavHint('03', draft, null, 'VIS', 'PNA')).toBe('');
    expect(computeOverallCompletion(draft, 'VIS', 'PNA')).toBeGreaterThan(unanswered);
    expect(computeCompletionStatus(draft, allowAll, 'VIS', 'PNA')).toBe('green');
    expect(computeCompletionStatus(draft, allowAll, 'VIS', 'PCU')).toBe('orange');

    draft.contacts.objectItems = [publicContact];
    expect(computeSectionCompletions(draft, [item], 'VIS', 'PNA')).toEqual([{ ...item, pct: 100, stat: 'warn' }]);
    const withContact = computeOverallCompletion(draft, 'VIS', 'PNA');
    draft.visitorInformation.publicContactNotApplicable = null;
    expect(computeOverallCompletion(draft, 'VIS', 'PNA')).toBe(withContact);
  });

  it('leaves blank PNA capacity, labels, rates and periods quiet and needs one photo', () => {
    const draft = withPhotos(fullModulesFixture(), 1);
    draft.capacityPolicies.capacityItems = [];
    draft.capacityPolicies.groupPolicy = { groupOnly: false, minSize: '', maxSize: '', notes: '' };
    draft.capacityPolicies.petPolicy = { accepted: null, conditions: '' };
    draft.distinctions.distinctionGroups = [];
    draft.distinctions.accessibilityLabels = [];
    draft.openings.periods = [];
    draft.pricing.prices = [];
    draft.pricing.discounts = [];
    for (const num of ['07', '08', '13', '14']) {
      expect(computeSectionCompletions(draft, [{ num, label: num }], 'VIS', 'PNA'))
        .toEqual([{ num, label: num, pct: null, stat: 'quiet' }]);
      expect(computeNavHint(num, draft, null, 'VIS', 'PNA')).toBe('');
    }

    draft.visitorInformation.pnaAccess = 'unrestricted';
    expect(computeSectionCompletion('05', draft, 'VIS', 'PNA')).toBe(100);
    expect(computeNavHint('05', draft, 100, 'VIS', 'PNA')).toBe('');
    expect(computeCompletionStatus(draft, allowAll, 'VIS', 'PNA')).toBe('green');
    const withEnrichment = fullModulesFixture();
    withEnrichment.visitorInformation.pnaAccess = 'unrestricted';
    expect(computeOverallCompletion(withEnrichment, 'VIS', 'PNA')).toBeGreaterThanOrEqual(
      computeOverallCompletion(draft, 'VIS', 'PNA'),
    );

    draft.media.objectItems[0].typeCode = 'video';
    expect(computeSectionCompletion('05', draft, 'VIS', 'PNA')).toBe(0);
    expect(computeCompletionStatus(draft, allowAll, 'VIS', 'PNA')).toBe('orange');
  });

  it('excludes non-applicable dimensions from the denominator (pricing is N-A for SRV)', () => {
    const withPrice = fullModulesFixture();
    const withoutPrice = fullModulesFixture();
    withoutPrice.pricing.prices = [];

    // SRV: pricing is N-A — removing it changes nothing.
    expect(computeOverallCompletion(withoutPrice, 'SRV')).toBe(computeOverallCompletion(withPrice, 'SRV'));
    // HEB: pricing is applicable — removing it lowers the score.
    expect(computeOverallCompletion(withoutPrice, 'HEB')).toBeLessThan(computeOverallCompletion(withPrice, 'HEB'));
  });

  it('measures the archetype-specific killer field in the type block (FMA needs dates)', () => {
    const noDates = withPhotos(fullModulesFixture(), 4); // fixture event is empty
    expect(computeCompletionStatus(noDates, allowAll, 'FMA')).not.toBe('green');

    const withDates = withPhotos(fullModulesFixture(), 4);
    withDates.event = { ...withDates.event, startDate: '2026-07-01' };
    expect(computeCompletionStatus(withDates, allowAll, 'FMA')).toBe('green');
  });

  it('FMA needs only 1 photo (a poster) for the photo essential — HEB still needs 4', () => {
    // FMA : une affiche (1 photo) + une date ⇒ complet (cible k=1, pas de pénalité au-delà).
    const poster = withPhotos(fullModulesFixture(), 1);
    poster.event = { ...poster.event, startDate: '2026-07-01' };
    expect(computeCompletionStatus(poster, allowAll, 'FMA')).toBe('green');

    // FMA sans aucune photo ⇒ orange (l'essentiel photos manque).
    const noPhoto = withPhotos(fullModulesFixture(), 0);
    noPhoto.event = { ...noPhoto.event, startDate: '2026-07-01' };
    expect(computeCompletionStatus(noPhoto, allowAll, 'FMA')).toBe('orange');

    // HEB avec une seule photo n'est PAS complet — la cible reste 4.
    const heb = withPhotos(fullModulesFixture(), 1);
    expect(computeCompletionStatus(heb, allowAll, 'HEB')).toBe('orange');
  });

  it('SRV needs only 2 photos (OT / commerce / service public)', () => {
    const ok = withPhotos(fullModulesFixture(), 2);
    expect(computeCompletionStatus(ok, allowAll, 'SRV')).toBe('green');

    const thin = withPhotos(fullModulesFixture(), 1);
    expect(computeCompletionStatus(thin, allowAll, 'SRV')).toBe('orange');
  });
});
