import type { ObjectSearchResult } from '../useObjectSearch';
import { StrictMode, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockRouter = { push: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter, usePathname: () => '/explorer' }));
jest.mock('../../../services/palette-search', () => ({ PALETTE_SEARCH_MIN_CHARS: 2, searchPaletteObjects: jest.fn() }));

jest.mock('../../../services/rpc', () => ({ createObject: jest.fn(), assignObjectTaxonomy: jest.fn() }));
const mockListCreationCommunes = jest.fn();
jest.mock('../../../services/commune-reference', () => ({ listCreationCommunes: () => mockListCreationCommunes() }));

const mockListTaxonomyReferences = jest.fn();
const mockListAccommodationFamilies = jest.fn();
jest.mock('../../../services/explorer-reference', () => ({
  listTaxonomyReferences: () => mockListTaxonomyReferences(),
  listAccommodationFamilies: () => mockListAccommodationFamilies(),
}));

type SearchReturn = { results: ObjectSearchResult[]; loading: boolean };
const mockUseObjectSearch = jest.fn((): SearchReturn => ({ results: [], loading: false }));
jest.mock('../useObjectSearch', () => ({ useObjectSearch: () => mockUseObjectSearch() }));

import { act, render, renderHook, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { useSessionStore } from '../../../store/session-store';
import { useUiStore } from '../../../store/ui-store';
import { CommandPalette } from '../../../components/layout/CommandPalette';
import { CreateObjectButton } from './CreateObjectButton';
import { clearAbandonedCreation, useCreationNotice } from './creation-notice';
import { CreateObjectDialog } from './CreateObjectDialog';
import { contrastRatio, rgbToHex } from '@/lib/theme';
import { assignObjectTaxonomy, createObject } from '../../../services/rpc';
import { TYPE_ARCHETYPES } from '../archetypes';
import { ACCOMMODATION_TYPE_CODES } from './accommodation-create-flow';
import type { ExplorerAccommodationFamily, ExplorerTaxonomyDomain } from '../../../types/domain';

const mockCreateObject = createObject as jest.Mock;
const mockAssignObjectTaxonomy = assignObjectTaxonomy as jest.Mock;

const MOCK_TAXONOMIES: ExplorerTaxonomyDomain[] = Object.keys(TYPE_ARCHETYPES).map((objectType) => ({
  domain: `taxonomy_${objectType.toLowerCase()}`,
  name: `Taxonomie ${objectType}`,
  objectType,
  nodes: [{
    code: `${objectType.toLowerCase()}_option`,
    name: objectType === 'CAMP' ? 'Camping chez l’habitant' : `${objectType} — sous-catégorie`,
    parentCode: null,
    depth: 0,
    isAssignable: true,
    position: 1,
  }],
}));

// §201 — le parcours hébergement remplace les 5 tuiles techniques par les cinq
// familles métier directement sélectionnables. Ce catalogue reproduit l'arbre cible.
const ACCOMMODATION_FAMILIES: ExplorerAccommodationFamily[] = [
  { code: 'hotellerie', name: 'Hôtellerie', description: 'Description interne à ne pas afficher.', position: 1 },
  { code: 'locatif', name: 'Hébergement locatif', description: 'Description interne à ne pas afficher.', position: 2 },
  { code: 'collectif', name: 'Hébergement collectif', description: 'Accueil de groupes.', position: 3 },
  { code: 'campings_terrains', name: 'Campings et terrains', description: 'Terrains organisés pour le camping.', position: 4 },
  { code: 'aires_haltes_plein_air', name: 'Aires et haltes de plein air', description: 'Halte ou nuitée sans terrain de camping.', position: 5 },
];

const V2_TAXONOMIES: ExplorerTaxonomyDomain[] = [
  {
    domain: 'taxonomy_hot', name: 'HOT', objectType: 'HOT',
    nodes: [
      { code: 'hotel', name: 'Hôtel', description: 'Description interne à ne pas afficher.', parentCode: null, depth: 0, isAssignable: true, position: 1, axis: 'nature', family: 'hotellerie', aliases: [] },
      { code: 'hotel_with_restaurant', name: 'Hôtel-restaurant', description: null, parentCode: 'hotel', depth: 1, isAssignable: true, position: 10, axis: 'sous_type', family: 'hotellerie', aliases: [] },
    ],
  },
  {
    domain: 'taxonomy_hlo', name: 'HLO', objectType: 'HLO',
    nodes: [
      { code: 'chambre_d_hotes', name: "Chambre d'hôtes", description: null, parentCode: null, depth: 0, isAssignable: true, position: 1, axis: 'nature', family: 'locatif', aliases: [] },
      { code: 'location_saisonniere', name: 'Meublé de tourisme', description: 'Candidat à la fusion — arbitrage L3.', parentCode: null, depth: 0, isAssignable: true, position: 2, axis: 'nature', family: 'locatif', aliases: [] },
      { code: 'gite_de_groupe', name: 'Gîte', description: "Accueil d'un groupe.", parentCode: null, depth: 0, isAssignable: true, position: 2, axis: 'nature', family: 'collectif', aliases: [] },
    ],
  },
  {
    domain: 'taxonomy_rva', name: 'RVA', objectType: 'RVA',
    nodes: [
      { code: 'tourism_residence', name: 'Résidence de tourisme', description: null, parentCode: null, depth: 0, isAssignable: true, position: 4, axis: 'nature', family: 'collectif', aliases: [] },
    ],
  },
  {
    domain: 'taxonomy_camp', name: 'CAMP', objectType: 'CAMP',
    nodes: [
      { code: 'camping', name: 'Camping', description: 'Le classement se filtre séparément.', parentCode: null, depth: 0, isAssignable: true, position: 101, axis: 'nature', family: 'campings_terrains', aliases: [] },
    ],
  },
  {
    domain: 'taxonomy_hpa', name: 'HPA', objectType: 'HPA',
    nodes: [
      { code: 'natural_camp_area', name: 'Aire naturelle de camping', description: 'Catégorie de terrain de camping, malgré le mot « aire ».', parentCode: null, depth: 0, isAssignable: true, position: 1, axis: 'nature', family: 'campings_terrains', aliases: [] },
      { code: 'declared_campground', name: 'Terrain de camping déclaré', description: 'Régime déclaratif.', parentCode: null, depth: 0, isAssignable: true, position: 3, axis: 'nature', family: 'campings_terrains', aliases: [] },
      { code: 'farm_camping', name: 'Camping à la ferme', description: 'Sur une exploitation agricole.', parentCode: 'declared_campground', depth: 1, isAssignable: true, position: 1, axis: 'sous_type', family: 'campings_terrains', aliases: [] },
      { code: 'homestay_camping', name: "Camping chez l'habitant", description: 'Chez un particulier.', parentCode: 'declared_campground', depth: 1, isAssignable: true, position: 2, axis: 'sous_type', family: 'campings_terrains', aliases: [] },
      { code: 'bivouac_area', name: 'Aire de bivouac', description: 'Halte légère et temporaire.', parentCode: null, depth: 0, isAssignable: true, position: 10, axis: 'nature', family: 'aires_haltes_plein_air', aliases: [] },
    ],
  },
];

beforeEach(() => {
  mockCreateObject.mockReset();
  mockAssignObjectTaxonomy.mockReset();
  mockAssignObjectTaxonomy.mockResolvedValue(undefined);
  mockUseObjectSearch.mockReturnValue({ results: [], loading: false });
  mockListTaxonomyReferences.mockReset();
  mockListAccommodationFamilies.mockReset();
  mockListCreationCommunes.mockReset();
  mockListCreationCommunes.mockResolvedValue([
    { code: '97403', name: 'Entre-Deux', postcodes: ['97414', '99998'] },
    { code: '97422', name: 'Le Tampon', postcodes: ['97418', '97430', '99998'] },
  ]);
  // Most dialog tests do not concern the catalogue. Keeping the request pending
  // avoids unrelated async state updates after their assertions/unmount.
  mockListTaxonomyReferences.mockImplementation(() => new Promise(() => {}));
  mockListAccommodationFamilies.mockImplementation(() => new Promise(() => {}));
});

/** Parcours NON hébergement : inchangé — une tuile de type, puis le nom. */
async function fillLocation(postcode = '97414') {
  await waitFor(() => expect(screen.queryByText('Chargement du référentiel des communes…')).not.toBeInTheDocument());
  fireEvent.change(screen.getByLabelText(/^Code postal$/), { target: { value: postcode } });
  await waitFor(() => expect(screen.getByLabelText(/^Commune$/)).toHaveValue(postcode === '97414' ? '97403' : '97422'));
}

async function selectTypeAndName(name: string) {
  fireEvent.click(screen.getByRole('radio', { name: /^Restaurant$/i }));
  fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: name } });
  await fillLocation();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

describe('V2 — chargement indépendant des familles et des natures', () => {
  const dialog = (open = true) => <CreateObjectDialog open={open} onClose={() => {}} onCreated={() => {}} />;
  const currentSession = useSessionStore.getState();
  afterEach(async () => { await act(async () => useSessionStore.setState(currentSession)); });

  it.each([
    ['HOT', 'hotellerie', 'Hôtellerie', 'Hôtel', 'hotel'],
    ['HLO', 'locatif', 'Hébergement locatif', 'Meublé de tourisme', 'location_saisonniere'],
    ['HPA', 'campings terrains', 'Campings et terrains', 'Aire naturelle de camping', 'natural_camp_area'],
    ['CAMP', 'campings terrains', 'Campings et terrains', 'Camping', 'camping'],
    ['RVA', 'collectif', 'Hébergement collectif', 'Résidence de tourisme', 'tourism_residence'],
  ])('remplace les libellés de repli sans changer la nature choisie (%s)', async (type, fallback, family, nature, code) => {
    const families = deferred<ExplorerAccommodationFamily[]>();
    const objectId = `${type}RUN0000000001`;
    mockListTaxonomyReferences.mockResolvedValueOnce(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockReturnValueOnce(families.promise);
    mockCreateObject.mockResolvedValueOnce(objectId);
    render(dialog());
    fireEvent.click(await screen.findByRole('button', { name: fallback }));
    fireEvent.click(screen.getByRole('button', { name: nature }));
    const group = screen.getByRole('group', { name: "Familles d'hébergement" });
    expect(group).toHaveAttribute('aria-busy', 'true');
    await act(async () => families.resolve(ACCOMMODATION_FAMILIES));
    expect(group).toHaveAttribute('aria-busy', 'false');
    expect(within(group).getByRole('button', { pressed: true })).toHaveAccessibleName(family);
    expect(within(group).getAllByRole('button').filter((el) => el.hasAttribute('aria-pressed')).map((el) => el.textContent))
      .toEqual(ACCOMMODATION_FAMILIES.map((family) => family.name));
    fireEvent.focus(screen.getByRole('button', { name: 'Comprendre la famille Hôtellerie' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/services hôteliers/);
    fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Le Piton' } });
    await fillLocation();
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    await waitFor(() => expect(mockAssignObjectTaxonomy.mock.calls).toEqual([
      [{ objectId, domain: `taxonomy_${type.toLowerCase()}`, code }],
    ]));
    expect(mockCreateObject.mock.calls).toEqual([[{ type, name: 'Le Piton', postcode: '97414', city: 'Entre-Deux' }]]);
  });

  it('garde le repli sans chargement ni erreur quand la liste des familles est vide', async () => {
    mockListTaxonomyReferences.mockResolvedValueOnce(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockResolvedValueOnce([]);
    render(dialog());
    expect(await screen.findByRole('button', { name: 'hotellerie' })).toBeVisible();
    expect(screen.getByRole('group', { name: "Familles d'hébergement" })).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByRole('button', { name: /Réessayer/ })).not.toBeInTheDocument();
    expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(1);
  });

  it('garde les noms si les familles arrivent avant la taxonomie', async () => {
    const catalog = deferred<ExplorerTaxonomyDomain[]>();
    mockListTaxonomyReferences.mockReturnValueOnce(catalog.promise);
    mockListAccommodationFamilies.mockResolvedValueOnce(ACCOMMODATION_FAMILIES);
    render(dialog());
    await fillLocation();
    expect(screen.queryByRole('button', { name: 'Hôtellerie' })).not.toBeInTheDocument();
    await act(async () => catalog.resolve(V2_TAXONOMIES));
    expect(screen.getByRole('button', { name: 'Hôtellerie' })).toBeVisible();
  });

  it.each(['familles', 'natures'])('réessaie seulement les %s après un échec tardif', async (part) => {
    const delayed = deferred<never>();
    const failed = part === 'familles' ? mockListAccommodationFamilies : mockListTaxonomyReferences;
    const other = part === 'familles' ? mockListTaxonomyReferences : mockListAccommodationFamilies;
    failed.mockReturnValueOnce(delayed.promise);
    mockListTaxonomyReferences.mockResolvedValueOnce(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockResolvedValueOnce(ACCOMMODATION_FAMILIES);
    render(dialog());
    await selectTypeAndName('Le Piton');
    await act(async () => delayed.reject(new Error('synthetic unavailable')));
    const retry = screen.getByRole('button', { name: `Réessayer le chargement des ${part}` });
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Hôtellerie' })).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Restaurant' })).toBeChecked();
    expect(retry).not.toBeInTheDocument();
    expect(failed).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledTimes(1);
  });

  it.each(['compte', 'droits'])('invalide les requêtes en cours même après un aller-retour immédiat de %s', async (reason) => {
    const catalog = deferred<ExplorerTaxonomyDomain[]>();
    const families = deferred<ExplorerAccommodationFamily[]>();
    mockListTaxonomyReferences.mockReturnValueOnce(catalog.promise).mockResolvedValueOnce(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockReturnValueOnce(families.promise).mockResolvedValueOnce(ACCOMMODATION_FAMILIES);
    render(dialog());
    await selectTypeAndName('Le Piton');
    act(() => {
      useSessionStore.setState(reason === 'compte' ? { userId: 'autre-agent' } : { canCreateObjects: false });
      useSessionStore.setState(currentSession);
    });
    expect(mockListTaxonomyReferences).toHaveBeenCalledTimes(1);
    expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Réessayer le chargement des familles' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer le chargement des natures' }));
    expect(await screen.findByRole('button', { name: 'hotellerie' })).toBeVisible();
    expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer le chargement des familles' }));
    expect(await screen.findByRole('button', { name: 'Hôtellerie' })).toBeVisible();
    await act(async () => {
      catalog.resolve([]);
      families.reject(new Error('ancienne requête'));
    });
    expect(screen.getByRole('button', { name: 'Hôtellerie' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Réessayer/ })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Restaurant' })).toBeChecked();
    expect(screen.getByLabelText(/nom de la fiche/i)).toHaveValue('Le Piton');
    expect(screen.getByLabelText(/^Commune$/)).toHaveValue('97403');
    expect(mockListCreationCommunes).toHaveBeenCalledTimes(1);
    expect(mockListTaxonomyReferences).toHaveBeenCalledTimes(2);
    expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(2);
    expect(mockCreateObject).not.toHaveBeenCalled();
    expect(mockAssignObjectTaxonomy).not.toHaveBeenCalled();
  });

  it('préserve la nature acquise si les droits disparaissent puis reviennent avant les libellés', async () => {
    const families = deferred<ExplorerAccommodationFamily[]>();
    mockListTaxonomyReferences.mockResolvedValueOnce(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockReturnValueOnce(families.promise).mockResolvedValueOnce(ACCOMMODATION_FAMILIES);
    render(dialog());
    fireEvent.click(await screen.findByRole('button', { name: 'hotellerie' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hôtel' }));
    act(() => {
      useSessionStore.setState({ canCreateObjects: false });
      useSessionStore.setState({ canCreateObjects: true });
    });
    await act(async () => families.resolve(ACCOMMODATION_FAMILIES));
    expect(screen.getByRole('button', { name: 'hotellerie', pressed: true })).toBeVisible();
    expect(screen.getByRole('group', { name: "Familles d'hébergement" })).toHaveAttribute('aria-busy', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer le chargement des familles' }));
    expect(await screen.findByRole('button', { name: 'Hôtellerie', pressed: true })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Hôtel', pressed: true })).toBeVisible();
    expect(mockListTaxonomyReferences).toHaveBeenCalledTimes(1);
    expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(2);
    expect(mockCreateObject).not.toHaveBeenCalled();
    expect(mockAssignObjectTaxonomy).not.toHaveBeenCalled();
  });

  it.each(['fermeture', 'organisation', 'droits'])('ignore les deux réponses périmées après changement de %s', async (reason) => {
    const catalog = deferred<ExplorerTaxonomyDomain[]>();
    const families = deferred<ExplorerAccommodationFamily[]>();
    mockListTaxonomyReferences.mockReturnValueOnce(catalog.promise).mockResolvedValueOnce([]);
    mockListAccommodationFamilies.mockReturnValueOnce(families.promise).mockResolvedValueOnce([]);
    const { rerender } = render(dialog());
    if (reason === 'fermeture') {
      rerender(dialog(false));
      rerender(dialog());
    } else if (reason === 'organisation') {
      act(() => useSessionStore.setState({ orgId: 'nouvelle-organisation' }));
    } else {
      act(() => useSessionStore.setState({ canCreateObjects: false }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      act(() => useSessionStore.setState({ canCreateObjects: true }));
    }
    await act(async () => {
      catalog.resolve(V2_TAXONOMIES);
      families.resolve(ACCOMMODATION_FAMILIES);
    });
    expect(mockListTaxonomyReferences).toHaveBeenCalledTimes(2);
    expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Aucune nature d’hébergement disponible.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Hôtellerie' })).not.toBeInTheDocument();
    expect(mockCreateObject).not.toHaveBeenCalled();
  });
});

/** Charge le parcours guidé avec le catalogue v2 résolu. */
async function openGuidedAccommodation() {
  mockListTaxonomyReferences.mockResolvedValueOnce(V2_TAXONOMIES);
  mockListAccommodationFamilies.mockResolvedValueOnce(ACCOMMODATION_FAMILIES);
  render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
  await waitFor(() => expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(1));
  await screen.findByRole('button', { name: 'Hébergement collectif' });
}

async function chooseFamilyAndNature(family: string, nature: string) {
  await openGuidedAccommodation();
  fireEvent.click(screen.getByRole('button', { name: family }));
  fireEvent.click(await screen.findByRole('button', { name: nature }));
}

async function expectGuidedCreationType(family: string, nature: string, expectedType: string) {
  mockCreateObject.mockResolvedValue(`${expectedType}RUN0000000999`);
  await chooseFamilyAndNature(family, nature);
  fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: `Test ${nature}` } });
  await fillLocation();
  fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
  await waitFor(() => expect(mockCreateObject).toHaveBeenCalledWith({
    type: expectedType,
    name: `Test ${nature}`,
    city: 'Entre-Deux',
    postcode: '97414',
  }));
}

it('keeps create available and reports missing fields on submit', async () => {
  render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
  const create = screen.getByRole('button', { name: /créer la fiche/i });
  expect(create).toBeEnabled();
  // Pendant l'envoi, le bouton désactivé doit aussi le montrer.
  expect(create).toHaveClass('disabled:opacity-55');
  fireEvent.click(create);
  expect(mockCreateObject).not.toHaveBeenCalled();
  expect(screen.getByText('Le code postal est obligatoire.')).toBeInTheDocument();
  await selectTypeAndName('Hôtel des Cimes');
  expect(create).toBeEnabled();
});

it('keeps the creation action readable for every type', async () => {
  await openGuidedAccommodation();
  fireEvent.click(screen.getByRole('button', { name: 'Hôtellerie' }));
  const button = screen.getByRole('button', { name: /créer la fiche/i });
  const choices = [await screen.findByRole('button', { name: 'Hôtel' }), ...screen.getAllByRole('radio')];
  for (const choice of choices) {
    fireEvent.click(choice);
    const [r, g, b] = getComputedStyle(button).backgroundColor.match(/\d+/g)?.map(Number) ?? [];
    expect(button).toHaveClass('text-white');
    expect(contrastRatio(rgbToHex(r, g, b), '#ffffff')).toBeGreaterThanOrEqual(4.5);
  }
});

it('shows a concise taxonomy preview only from the info affordance', async () => {
  mockListTaxonomyReferences.mockResolvedValueOnce(MOCK_TAXONOMIES);
  render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);

  await waitFor(() => expect(mockListTaxonomyReferences).toHaveBeenCalledTimes(1));
  const radios = screen.getAllByRole('radio');
  // §201 — les 5 types d'hébergement ne sont plus des tuiles : ils passent par le
  // parcours guidé. Les 13 autres gardent exactement leur tuile.
  expect(radios).toHaveLength(Object.keys(TYPE_ARCHETYPES).length - ACCOMMODATION_TYPE_CODES.length);
  for (const radio of radios) {
    expect(radio).not.toHaveAttribute('aria-describedby');
  }

  const res = screen.getByRole('radio', { name: /^Restaurant$/i });
  fireEvent.mouseEnter(res.closest('div') as HTMLDivElement);
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

  const info = screen.getByRole('button', { name: /sous-catégories pour restaurant/i });
  fireEvent.mouseEnter(info);

  const tooltip = await screen.findByRole('tooltip');
  expect(info).toHaveAttribute('aria-describedby', 'create-type-RES-tooltip');
  expect(tooltip).toHaveTextContent('RES — sous-catégorie');
  expect(tooltip).toHaveTextContent(/^1 sous-catégorie disponibleEx\./);
  expect(tooltip).toHaveClass('w-72');
  expect(tooltip).toHaveClass('fixed', 'z-[1000]');
  expect(screen.getByRole('dialog')).not.toContainElement(tooltip);

  fireEvent.mouseLeave(info);
  fireEvent.focus(info);
  fireEvent.click(info);
  expect(screen.getByRole('tooltip')).toBeInTheDocument();
});

it('calls createObject with the chosen type+name and forwards the new id', async () => {
  mockCreateObject.mockResolvedValue('RESRUN0000000001');
  const onCreated = jest.fn();
  render(<CreateObjectDialog open onClose={() => {}} onCreated={onCreated} />);
  await selectTypeAndName('Le Longanis');
  fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith('RESRUN0000000001'));
  expect(mockCreateObject).toHaveBeenCalledWith({ type: 'RES', name: 'Le Longanis', city: 'Entre-Deux', postcode: '97414' });
  // Parcours non hébergement : aucune taxonomie n'est posée à la création.
  expect(mockAssignObjectTaxonomy).not.toHaveBeenCalled();
});

it.each([
  { label: 'Restaurant', type: 'RES' },
  { label: 'Fête / manifestation', type: 'FMA' },
])('08.4 conserve le contraste du bouton $label pendant la création', async ({ label, type }) => {
  const pending = deferred<string>();
  mockCreateObject.mockReturnValueOnce(pending.promise);
  const onCreated = jest.fn();
  render(<CreateObjectDialog open onClose={() => {}} onCreated={onCreated} />);
  fireEvent.click(screen.getByRole('radio', { name: label }));
  fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Le Piton' } });
  await fillLocation();
  const button = screen.getByRole('button', { name: 'Créer la fiche' });
  fireEvent.click(button);
  expect(button).toBeDisabled();
  expect(button).toHaveTextContent('Création…');
  // La commande garde la couleur de l'organisation, quel que soit le type choisi.
  expect(button).toHaveClass('bg-teal');
  expect(button.getAttribute('style')).toBeNull();
  expect(button.querySelector('svg')).toHaveClass('animate-spin');
  await act(async () => pending.resolve('synthetic-id'));
  expect(button).toHaveTextContent('Créée');
  expect(button).toHaveClass('bg-teal');
  expect(onCreated.mock.calls).toEqual([['synthetic-id']]);
  expect(mockCreateObject.mock.calls).toEqual([[{ type, name: 'Le Piton', postcode: '97414', city: 'Entre-Deux' }]]);
});

it('surfaces a backend error and stays open (no onCreated)', async () => {
  mockCreateObject.mockRejectedValue(new Error('Pas la permission de créer'));
  const onCreated = jest.fn();
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  const scrolled: Element[] = [];
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this); };
  try {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={onCreated} />);
    await selectTypeAndName('X');
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/permission de créer/i);
    expect(alert.closest('[data-create-scroll]')).not.toBeNull();
    await waitFor(() => expect(scrolled).toContain(alert));
    expect(onCreated).not.toHaveBeenCalled();
  } finally {
    Element.prototype.scrollIntoView = originalScrollIntoView;
  }
});

it('warns about existing fiches with a close name and opens one on click', async () => {
  mockUseObjectSearch.mockReturnValue({
    results: [
      {
        id: 'LOIRUN0000000001',
        name: 'La Cité du Volcan',
        type: 'LOI',
        status: 'published',
        city: 'Le Tampon',
        code: 'LOIRUN0000000001',
        card: { id: 'LOIRUN0000000001', type: 'LOI', name: 'La Cité du Volcan' },
      },
    ],
    loading: false,
  });
  const onOpenExisting = jest.fn();
  render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} onOpenExisting={onOpenExisting} />);
  fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'La Cité du Volcan' } });

  expect(screen.getByText(/au nom proche/i)).toBeInTheDocument();
  expect(screen.getByText(/identique/i)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /La Cité du Volcan/i }));
  expect(onOpenExisting).toHaveBeenCalledWith('LOIRUN0000000001');
  await screen.findByRole('option', { name: 'Choisir la commune' });
});

describe("§201 — création guidée d'un hébergement", () => {
  it.each(['création réussie', 'création refusée', 'affectation refusée'])(
    '08.1 déverrouille le formulaire après perte et retour des droits dans un même rendu (%s)',
    async (result) => {
      const onCreated = jest.fn();
      const created = deferred<string>();
      const assigned = deferred<void>();
      const guided = result === 'affectation refusée';
      mockCreateObject.mockReturnValueOnce(created.promise).mockResolvedValueOnce('RESRUN0000000002');
      if (guided) mockAssignObjectTaxonomy.mockReturnValueOnce(assigned.promise);
      mockListTaxonomyReferences.mockResolvedValue(V2_TAXONOMIES);
      mockListAccommodationFamilies.mockResolvedValue(ACCOMMODATION_FAMILIES);
      render(<CreateObjectDialog open onClose={() => {}} onCreated={onCreated} />);
      if (guided) {
        fireEvent.click(await screen.findByRole('button', { name: 'Hôtellerie' }));
        fireEvent.click(screen.getByRole('button', { name: 'Hôtel' }));
        fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Le Piton' } });
        await fillLocation();
      } else {
        await selectTypeAndName('Le Piton');
      }
      const submit = screen.getByRole('button', { name: 'Créer la fiche' });
      fireEvent.click(submit);
      if (guided) {
        await act(async () => created.resolve('HOTRUN0000000001'));
        expect(mockAssignObjectTaxonomy).toHaveBeenCalledTimes(1);
      }
      act(() => {
        useSessionStore.setState({ canCreateObjects: false });
        useSessionStore.setState({ canCreateObjects: true });
      });
      expect(submit).toBeDisabled();
      await act(async () => {
        if (guided) assigned.reject(new Error('Ancienne affectation'));
        else if (result === 'création refusée') created.reject(new Error('Ancienne erreur'));
        else created.resolve('RESRUN0000000001');
      });
      expect(submit).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Annuler' })).toBeEnabled();
      expect(screen.getByLabelText(/nom de la fiche/i)).toHaveValue('');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(onCreated).not.toHaveBeenCalled();
      expect(mockCreateObject.mock.calls).toEqual([
        [{ type: guided ? 'HOT' : 'RES', name: 'Le Piton', postcode: '97414', city: 'Entre-Deux' }],
      ]);
      await selectTypeAndName('Autre fiche');
      fireEvent.click(submit);
      await waitFor(() => expect(onCreated.mock.calls).toEqual([['RESRUN0000000002']]));
      expect(mockCreateObject).toHaveBeenCalledTimes(2);
      expect(mockAssignObjectTaxonomy.mock.calls).toEqual(guided
        ? [[{ objectId: 'HOTRUN0000000001', domain: 'taxonomy_hot', code: 'hotel' }]] : []);
    },
  );

  it.each(['bouton', 'palette'])('08.1 le lanceur %s conserve la nature non confirmée pour la bonne fiche', async (launcher) => {
    mockRouter.push.mockClear();
    const id = 'HOTRUN0000000001';
    const pending = deferred<void>();
    mockCreateObject.mockResolvedValueOnce(id);
    mockAssignObjectTaxonomy.mockReturnValueOnce(pending.promise);
    mockListTaxonomyReferences.mockResolvedValue(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockResolvedValue(ACCOMMODATION_FAMILIES);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const palette = launcher === 'palette';
    useUiStore.setState({ commandPaletteOpen: palette });
    render(<QueryClientProvider client={client}>
      {palette ? <CommandPalette /> : <CreateObjectButton />}
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole(palette ? 'option' : 'button', { name: /Créer une fiche/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Hôtellerie' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hôtel' }));
    fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Le Piton' } });
    await fillLocation();
    fireEvent.click(screen.getByRole('button', { name: 'Créer la fiche' }));
    await waitFor(() => expect(mockAssignObjectTaxonomy).toHaveBeenCalledTimes(1));
    expect(mockRouter.push).not.toHaveBeenCalled();
    await act(async () => pending.reject(new Error('synthetic unavailable')));
    expect(mockRouter.push.mock.calls).toEqual([[`/objects/${id}/edit`]]);
    expect(screen.queryByRole('dialog', { name: 'Créer une fiche' })).not.toBeInTheDocument();
    expect(mockCreateObject.mock.calls).toEqual([[{ type: 'HOT', name: 'Le Piton', postcode: '97414', city: 'Entre-Deux' }]]);
    expect(mockAssignObjectTaxonomy.mock.calls).toEqual([[{ objectId: id, domain: 'taxonomy_hot', code: 'hotel' }]]);
    const notice = renderHook(() => useCreationNotice(id));
    act(() => clearAbandonedCreation(`/objects/${id}/edit`));
    expect(notice.result.current).toEqual(expect.any(Function));
    act(() => clearAbandonedCreation('/dashboard'));
    expect(notice.result.current).toBeNull();
  });

  it('affiche directement les cinq familles, sans bouton intermédiaire Hébergement', async () => {
    await openGuidedAccommodation();

    for (const family of ['Hôtellerie', 'Hébergement locatif', 'Hébergement collectif', 'Campings et terrains', 'Aires et haltes de plein air']) {
      expect(screen.getByRole('button', { name: family })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Hébergement' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /famille d'hébergement/i })).not.toBeInTheDocument();
  });

  it('propose une aide explicite pour les deux familles de plein air sans les sélectionner', async () => {
    await openGuidedAccommodation();

    const campingHelp = screen.getByRole('button', { name: 'Comprendre la famille Campings et terrains' });
    fireEvent.click(campingHelp);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/terrains organisés pour le camping/i);
    expect(screen.queryByRole('group', { name: /choix dans/i })).not.toBeInTheDocument();

    fireEvent.blur(campingHelp);
    fireEvent.click(screen.getByRole('button', { name: 'Comprendre la famille Aires et haltes de plein air' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/halte ou une nuitée/i);
  });

  it("explique précisément ce qu'est une Aire naturelle de camping", async () => {
    await chooseFamilyAndNature('Campings et terrains', 'Aire naturelle de camping');

    fireEvent.click(screen.getByRole('button', { name: 'Comprendre Aire naturelle de camping' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/terrain de camping aménagé/i);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/classée sans étoile/i);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/mobil-homes.*interdits/i);
  });

  it('calcule RVA pour Résidence de tourisme, sans jamais demander le code', async () => {
    await expectGuidedCreationType('Hébergement collectif', 'Résidence de tourisme', 'RVA');
  });

  it('reproduit la hiérarchie Hôtellerie › Hôtel › Hôtel-restaurant sans surtitre Nature', async () => {
    await chooseFamilyAndNature('Hôtellerie', 'Hôtel');

    expect(screen.getByRole('group', { name: 'Choix dans Hôtellerie' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hôtel-restaurant' })).toBeInTheDocument();
    expect(screen.queryByText(/Nature de l'établissement/i)).not.toBeInTheDocument();
  });

  it('calcule HLO pour Gîte sous Hébergement collectif', async () => {
    await expectGuidedCreationType('Hébergement collectif', 'Gîte', 'HLO');
  });

  it('calcule CAMP pour Camping', async () => {
    await expectGuidedCreationType('Campings et terrains', 'Camping', 'CAMP');
  });

  it('calcule HPA pour Aire naturelle de camping', async () => {
    await expectGuidedCreationType('Campings et terrains', 'Aire naturelle de camping', 'HPA');
  });

  it('calcule HPA pour Aire de bivouac', async () => {
    await expectGuidedCreationType('Aires et haltes de plein air', 'Aire de bivouac', 'HPA');
  });

  it('conserve le chemin parent pour Terrain déclaré puis Camping à la ferme', async () => {
    await chooseFamilyAndNature('Campings et terrains', 'Terrain de camping déclaré');
    fireEvent.click(screen.getByRole('button', { name: 'Camping à la ferme' }));

    expect(screen.getByRole('button', { name: 'Camping à la ferme' })).toHaveAttribute('aria-pressed', 'true');
  });

  it("conserve le chemin parent pour Terrain déclaré puis Camping chez l'habitant", async () => {
    await chooseFamilyAndNature('Campings et terrains', 'Terrain de camping déclaré');
    fireEvent.click(screen.getByRole('button', { name: "Camping chez l'habitant" }));

    expect(screen.getByRole('button', { name: "Camping chez l'habitant" })).toHaveAttribute('aria-pressed', 'true');
  });

  it('n’affiche ni codes techniques ni descriptions internes dans le parcours', async () => {
    await chooseFamilyAndNature('Hébergement locatif', 'Meublé de tourisme');

    expect(screen.queryByText(/candidat à la fusion/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/arbitrage L3/i)).not.toBeInTheDocument();
    expect(screen.queryByText('(HLO)')).not.toBeInTheDocument();
  });

  it('crée la fiche avec le type calculé ET pose la nature choisie', async () => {
    mockCreateObject.mockResolvedValue('HPARUN0000000001');
    await chooseFamilyAndNature('Aires et haltes de plein air', 'Aire de bivouac');
    fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Bivouac du Piton' } });
    await fillLocation();
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));

    await waitFor(() => expect(mockCreateObject).toHaveBeenCalledWith({ type: 'HPA', name: 'Bivouac du Piton', city: 'Entre-Deux', postcode: '97414' }));
    // Sans cette écriture, la nature choisie par l'agent serait silencieusement
    // perdue : la nature se pose après la création atomique fiche/localisation.
    await waitFor(() => expect(mockAssignObjectTaxonomy).toHaveBeenCalledWith({
      objectId: 'HPARUN0000000001', domain: 'taxonomy_hpa', code: 'bivouac_area',
    }));
  });

  it('08.1 transmet l’avertissement après une réponse tardive, même quand le lanceur démonte la fenêtre', async () => {
    const assigned = deferred<void>();
    mockCreateObject.mockResolvedValue('HPARUN0000000002');
    mockAssignObjectTaxonomy.mockReturnValueOnce(assigned.promise);
    const onCreated = jest.fn();
    function Launcher() {
      const [open, setOpen] = useState(true);
      return open ? <CreateObjectDialog open onClose={() => setOpen(false)} onCreated={(...args) => {
        onCreated(...args);
        setOpen(false);
      }} /> : null;
    }

    mockListTaxonomyReferences.mockResolvedValue(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockResolvedValue(ACCOMMODATION_FAMILIES);
    render(<StrictMode><Launcher /></StrictMode>);
    fireEvent.click(await screen.findByRole('button', { name: 'Aires et haltes de plein air' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Aire de bivouac' }));
    fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Bivouac du Piton' } });
    await fillLocation();
    const submit = screen.getByRole('button', { name: /créer la fiche/i });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(mockAssignObjectTaxonomy).toHaveBeenCalledTimes(1));
    expect(onCreated).not.toHaveBeenCalled();
    await act(async () => assigned.reject(new Error('synthetic unavailable')));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockCreateObject).toHaveBeenCalledTimes(1);
    expect(mockAssignObjectTaxonomy.mock.calls).toEqual([
      [{ objectId: 'HPARUN0000000002', domain: 'taxonomy_hpa', code: 'bivouac_area' }],
    ]);
    expect(onCreated.mock.calls).toEqual([['HPARUN0000000002', 'nature-unconfirmed']]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('propose les treize types hors hébergement, et eux seuls, comme tuiles', async () => {
    mockListTaxonomyReferences.mockResolvedValueOnce(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockResolvedValueOnce(ACCOMMODATION_FAMILIES);
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    await waitFor(() => expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(1));

    // Fixture des 18 codes : si un code hors hébergement disparaît ou bascule
    // dans le parcours guidé, ce test tombe.
    const allCodes = Object.keys(TYPE_ARCHETYPES);
    expect(allCodes).toHaveLength(18);
    expect(allCodes.filter((code) => !ACCOMMODATION_TYPE_CODES.includes(code))).toHaveLength(13);
    expect(ACCOMMODATION_TYPE_CODES).toEqual(['CAMP', 'HLO', 'HOT', 'HPA', 'RVA']);
    expect(screen.getAllByRole('radio')).toHaveLength(13);
  });

  it('un parcours non hébergement ne montre aucun panneau de natures', async () => {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: /^Itinéraire$/i }));

    expect(screen.queryByRole('group', { name: /choix dans/i })).not.toBeInTheDocument();
    await screen.findByRole('option', { name: 'Choisir la commune' });
  });

  it("choisir un type hors hébergement quitte le parcours guidé — jamais d'état mixte", async () => {
    await chooseFamilyAndNature('Hébergement collectif', 'Gîte');
    expect(screen.getByRole('group', { name: /choix dans hébergement collectif/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /^Restaurant$/i }));
    expect(screen.queryByRole('group', { name: /choix dans/i })).not.toBeInTheDocument();

    mockCreateObject.mockResolvedValue('RESRUN0000000009');
    fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Chez Guilaine' } });
    await fillLocation();
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    await waitFor(() => expect(mockCreateObject).toHaveBeenCalledWith({ type: 'RES', name: 'Chez Guilaine', city: 'Entre-Deux', postcode: '97414' }));
    expect(mockAssignObjectTaxonomy).not.toHaveBeenCalled();
  });

  it('annuler réinitialise le parcours guidé', async () => {
    const onClose = jest.fn();
    mockListTaxonomyReferences.mockResolvedValueOnce(V2_TAXONOMIES);
    mockListAccommodationFamilies.mockResolvedValueOnce(ACCOMMODATION_FAMILIES);
    render(<CreateObjectDialog open onClose={onClose} onCreated={() => {}} />);
    await waitFor(() => expect(mockListAccommodationFamilies).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Hébergement collectif' }));
    await screen.findByRole('group', { name: /choix dans hébergement collectif/i });

    fireEvent.click(screen.getByRole('button', { name: /^Annuler$/ }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: /choix dans/i })).not.toBeInTheDocument();
  });

  it('garde la détection de doublons active pendant le parcours guidé', async () => {
    mockUseObjectSearch.mockReturnValue({
      results: [{
        id: 'HLORUN0000000001', name: 'Gîte Hydrangea 974', type: 'HLO', status: 'published',
        city: 'Le Tampon', code: 'HLORUN0000000001',
        card: { id: 'HLORUN0000000001', type: 'HLO', name: 'Gîte Hydrangea 974' },
      }],
      loading: false,
    });
    await chooseFamilyAndNature('Hébergement collectif', 'Gîte');
    fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Gîte Hydrangea 974' } });

    expect(screen.getByText(/au nom proche/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------
// Chantier 2026-08-28 n°4, lot B — validation PAR CHAMP.
// `validation.errors` n'était jamais lu : les trois messages français de
// `create-object-options.ts` étaient du CODE MORT, et l'agent voyait un bouton grisé sans
// savoir quel champ manquait. C'est le gain le plus direct du chantier : les messages
// existaient déjà, il manquait leur rendu.
// ---------------------------------------------------------------------------------------
describe('CreateObjectDialog — validation par champ (chantier 2026-08-28)', () => {
  it('ne reproche RIEN sur un formulaire vierge', async () => {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    expect(screen.queryByText('Le nom est obligatoire.')).not.toBeInTheDocument();
    expect(screen.queryByText('Choisissez un type de fiche.')).not.toBeInTheDocument();
    await screen.findByRole('option', { name: 'Choisir la commune' });
  });

  it('ne dit QUEL champ manque qu’après la tentative, pas au blur', async () => {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    await screen.findByRole('option', { name: 'Choisir la commune' });
    const input = screen.getByLabelText(/nom de la fiche/i);
    const postcode = screen.getByLabelText(/^Code postal$/);
    fireEvent.blur(input);
    fireEvent.change(postcode, { target: { value: '123' } });
    fireEvent.blur(postcode);
    expect(screen.queryByText('Le nom est obligatoire.')).not.toBeInTheDocument();
    expect(screen.queryByText('Saisissez un code postal à 5 chiffres.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(postcode).toHaveAttribute('aria-invalid', 'false');

    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    expect(screen.getByText('Le nom est obligatoire.')).toBeInTheDocument();
    // Le contrôle lui-même est marqué invalide et relié à son message (contrat de Field).
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'create-object-name-error');
    expect(postcode).toHaveAttribute('aria-describedby', 'create-object-postcode-error');
    await waitFor(() => expect(input).toHaveFocus());

    // Correction en cours : le reproche du code postal attend le blur.
    fireEvent.change(postcode, { target: { value: '1234' } });
    expect(postcode).toHaveAttribute('aria-invalid', 'false');
    fireEvent.blur(postcode);
    expect(postcode).toHaveAttribute('aria-invalid', 'true');
    expect(mockCreateObject).not.toHaveBeenCalled();
  });

  it('signale le type manquant seulement après une tentative de création', async () => {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Hôtel des Cimes' } });
    expect(screen.queryByText('Choisissez un type de fiche.')).not.toBeInTheDocument();
    await fillLocation();
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    expect(screen.getByText('Choisissez un type de fiche.')).toBeInTheDocument();
    const firstType = screen.getAllByRole('radio')[0];
    expect(firstType).toHaveAttribute('aria-invalid', 'true');
    expect(firstType).toHaveAttribute('aria-describedby', 'create-object-type-error');
    await waitFor(() => expect(firstType).toHaveFocus());
    expect(mockCreateObject).not.toHaveBeenCalled();
  });

  it('place le focus sur le nom, premier champ invalide', async () => {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    await screen.findByRole('option', { name: 'Choisir la commune' });
    screen.getByRole('button', { name: 'Annuler' }).focus();
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    await waitFor(() => expect(screen.getByLabelText(/nom de la fiche/i)).toHaveFocus());
  });

  // Audit 3.3 : sur téléphone, le type d'abord, puis le nom et le lieu.
  it('sous 640px : le type à l’étape 1, le nom et le lieu à l’étape 2, « Retour » garde les saisies', async () => {
    const originalMatchMedia = window.matchMedia;
    const listeners = new Set<() => void>();
    const media = {
      matches: true,
      addEventListener: (_: string, listener: () => void) => { listeners.add(listener); },
      removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener); },
      addListener: () => {},
      removeListener: () => {},
    };
    const resize = (matches: boolean) => act(() => {
      media.matches = matches;
      listeners.forEach((listener) => listener());
    });
    window.matchMedia = (() => media) as unknown as typeof window.matchMedia;
    try {
      mockListTaxonomyReferences.mockResolvedValueOnce(V2_TAXONOMIES);
      mockListAccommodationFamilies.mockResolvedValueOnce(ACCOMMODATION_FAMILIES);
      mockCreateObject.mockResolvedValue('HLORUN0000000777');
      render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
      const form = screen.getByRole('form', { name: 'Créer une fiche' });
      expect(screen.getByText(/étape 1 sur 2/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/nom de la fiche/i)).not.toBeVisible();
      expect(screen.getByLabelText(/^Code postal$/)).not.toBeVisible();
      expect(screen.queryByRole('button', { name: 'Créer la fiche' })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      const category = screen.getByRole('combobox', { name: 'Catégorie' });
      const type = screen.getByRole('combobox', { name: 'Type de fiche' });
      const advance = () => fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));

      advance();
      await waitFor(() => expect(category).toHaveFocus());
      expect(category).toHaveAttribute('aria-invalid', 'true');

      fireEvent.change(category, { target: { value: 'HEB' } });
      await within(type).findByRole('option', { name: 'Hébergement collectif' });
      advance();
      await waitFor(() => expect(type).toHaveFocus());

      fireEvent.change(type, { target: { value: 'collectif' } });
      advance();
      await waitFor(() => expect(screen.getByRole('group', { name: /choix dans/i })
        .querySelector('[data-nature-choice]')).toHaveFocus());
      fireEvent.click(screen.getByRole('button', { name: 'Gîte' }));
      // La touche Entrée envoie le formulaire : elle passe à l'étape 2 sans rien créer.
      fireEvent.submit(form);

      const nameField = screen.getByLabelText(/nom de la fiche/i);
      expect(screen.getByText(/étape 2 sur 2/i)).toBeInTheDocument();
      await waitFor(() => expect(nameField).toHaveFocus());
      // Aucun champ n'est reproché avant une tentative de création.
      expect(nameField).toHaveAttribute('aria-invalid', 'false');
      expect(screen.queryByRole('combobox', { name: 'Type de fiche' })).not.toBeInTheDocument();
      expect(mockCreateObject).not.toHaveBeenCalled();
      fireEvent.change(nameField, { target: { value: 'Le Piton' } });
      await fillLocation();

      fireEvent.click(screen.getByRole('button', { name: 'Retour' }));
      const typeAgain = screen.getByRole('combobox', { name: 'Type de fiche' });
      await waitFor(() => expect(typeAgain).toHaveFocus());
      expect(typeAgain).toHaveValue('collectif');
      expect(screen.getByRole('button', { name: 'Gîte', pressed: true })).toBeInTheDocument();
      advance();
      expect(screen.getByLabelText(/nom de la fiche/i)).toHaveValue('Le Piton');
      expect(screen.getByLabelText(/code postal/i)).toHaveValue('97414');

      // Plus large : tout tient sur une page, puis retour à la même étape.
      resize(false);
      expect(screen.getByRole('button', { name: 'Hébergement collectif', pressed: true })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Gîte', pressed: true })).toBeInTheDocument();
      expect(screen.getByLabelText(/nom de la fiche/i)).toHaveValue('Le Piton');
      expect(screen.queryByRole('button', { name: 'Retour' })).not.toBeInTheDocument();
      expect(screen.queryByText(/étape \d sur 2/i)).not.toBeInTheDocument();
      resize(true);
      expect(screen.getByLabelText(/nom de la fiche/i)).toHaveValue('Le Piton');

      fireEvent.click(screen.getByRole('button', { name: 'Créer la fiche' }));
      await waitFor(() => expect(mockCreateObject).toHaveBeenCalledWith({
        type: 'HLO', name: 'Le Piton', city: 'Entre-Deux', postcode: '97414',
      }));
      await waitFor(() => expect(mockAssignObjectTaxonomy).toHaveBeenCalledWith({
        objectId: 'HLORUN0000000777', domain: 'taxonomy_hlo', code: 'gite_de_groupe',
      }));
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('déplie un nom proche sans perdre la saisie', async () => {
    mockUseObjectSearch.mockReturnValue({
      results: [{
        id: 'HOTRUN0000000555', name: 'Hôtel Basalte & Lagon', type: 'HOT', status: 'published',
        city: 'Le Tampon', code: 'HOTRUN0000000555',
        card: { id: 'HOTRUN0000000555', type: 'HOT', name: 'Hôtel Basalte & Lagon' },
      }],
      loading: false,
    });
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    await selectTypeAndName('Hôtel Basalte & Lagon');
    fireEvent.click(screen.getByText(/au nom proche/i));
    expect(screen.getByRole('button', { name: /Hôtel Basalte/ })).toBeInTheDocument();
    expect(screen.getByLabelText(/nom de la fiche/i)).toHaveValue('Hôtel Basalte & Lagon');
    expect(screen.getByLabelText(/^Code postal$/)).toHaveValue('97414');
    expect(screen.getByLabelText(/^Commune$/)).toHaveValue('97403');
    expect(screen.getByRole('radio', { name: 'Restaurant' })).toBeChecked();
    expect(mockCreateObject).not.toHaveBeenCalled();
  });

  it('les deux reproches disparaissent quand la saisie devient valide', async () => {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    expect(screen.getByText('Le nom est obligatoire.')).toBeInTheDocument();
    expect(screen.getByText('Choisissez un type de fiche.')).toBeInTheDocument();
    await selectTypeAndName('Hôtel des Cimes');
    expect(screen.queryByText('Le nom est obligatoire.')).not.toBeInTheDocument();
    expect(screen.queryByText('Choisissez un type de fiche.')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/nom de la fiche/i)).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByRole('button', { name: /créer la fiche/i })).toBeEnabled();
  });
});

describe('CreateObjectDialog — commune et code postal', () => {
  it('proposes the commune from its postal mapping and never asks for an INSEE code', async () => {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    await fillLocation('97418');
    expect(screen.getByLabelText(/^Commune$/)).toHaveValue('97422');
    expect(screen.queryByLabelText(/insee/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Code postal$/)).toHaveAttribute('required');
    expect(screen.getByLabelText(/^Code postal$/)).toHaveAttribute('inputmode', 'numeric');
    expect(screen.getByLabelText(/^Code postal$/)).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText(/^Commune$/)).toHaveAttribute('required');
  });

  it('requires an explicit commune choice for a shared postcode and clears an incompatible old choice', async () => {
    mockCreateObject.mockResolvedValue('RESRUN0000000100');
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    await selectTypeAndName('Localisation partagée');
    fireEvent.change(screen.getByLabelText(/^Code postal$/), { target: { value: '99998' } });
    // A previous matching choice stays valid; an empty new shared postcode never picks arbitrarily.
    fireEvent.change(screen.getByLabelText(/^Commune$/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    expect(mockCreateObject).not.toHaveBeenCalled();
    expect(screen.getByText('Choisissez une commune correspondant au code postal.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/^Commune$/)).toHaveFocus());
    fireEvent.change(screen.getByLabelText(/^Commune$/), { target: { value: '97422' } });
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    await waitFor(() => expect(mockCreateObject).toHaveBeenCalledWith({
      type: 'RES', name: 'Localisation partagée', city: 'Le Tampon', postcode: '99998',
    }));
  });

  it('rejects an unknown postal code and focuses the field without calling creation', async () => {
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    await selectTypeAndName('Commune inconnue');
    fireEvent.change(screen.getByLabelText(/^Code postal$/), { target: { value: '12345' } });
    expect(screen.queryByText('Aucune commune disponible pour ce code postal.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /créer la fiche/i }));
    expect(mockCreateObject).not.toHaveBeenCalled();
    expect(screen.getByText('Aucune commune disponible pour ce code postal.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/^Code postal$/)).toHaveFocus());
    fireEvent.change(screen.getByLabelText(/^Code postal$/), { target: { value: '97430' } });
    await waitFor(() => expect(screen.getByLabelText(/^Commune$/)).toHaveValue('97422'));
    expect(screen.queryByText('Aucune commune disponible pour ce code postal.')).not.toBeInTheDocument();
  });

  it('allows retry after a reference failure and retains the entered name and postcode', async () => {
    mockListCreationCommunes.mockRejectedValueOnce(new Error('Unavailable'));
    render(<CreateObjectDialog open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/nom de la fiche/i), { target: { value: 'Conserver ma saisie' } });
    fireEvent.change(screen.getByLabelText(/^Code postal$/), { target: { value: '97414' } });
    const retry = await screen.findByRole('button', { name: 'Réessayer' });
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByLabelText(/^Commune$/)).toHaveValue('97403'));
    expect(screen.getByLabelText(/nom de la fiche/i)).toHaveValue('Conserver ma saisie');
    expect(screen.getByLabelText(/^Code postal$/)).toHaveValue('97414');
    expect(mockListCreationCommunes).toHaveBeenCalledTimes(2);
  });

  it('resets name, postcode, commune and validation when cancelling', async () => {
    const onClose = jest.fn();
    render(<CreateObjectDialog open onClose={onClose} onCreated={() => {}} />);
    await selectTypeAndName('À annuler');
    fireEvent.click(screen.getByRole('button', { name: /^Annuler$/ }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/nom de la fiche/i)).toHaveValue('');
    expect(screen.getByLabelText(/^Code postal$/)).toHaveValue('');
    expect(screen.getByLabelText(/^Commune$/)).toHaveValue('');
    expect(screen.queryByText('Le code postal est obligatoire.')).not.toBeInTheDocument();
  });
});
