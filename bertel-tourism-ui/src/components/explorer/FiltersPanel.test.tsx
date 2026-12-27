import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { FiltersPanel } from './FiltersPanel';
import { createExplorerStore, useExplorerStore } from '../../store/explorer-store';
import { useSessionStore } from '../../store/session-store';
import type { ExplorerReferences } from '../../types/domain';

// Références minimales : seuls les schemes classés + leurs niveaux sont nécessaires ici,
// tous les autres accès à `references` dans FiltersPanel sont optional-chained.
const GRADED_REFERENCES = {
  rankedLabelSchemes: [
    { code: 'hot_stars', name: 'Classement hôtelier', group: 'Classements' },
    { code: 'LBL_CLEF_VERTE', name: 'Clef Verte', group: 'Durabilité' },
  ],
  rankedLabelSchemeValues: {
    hot_stars: [
      { code: '1', name: '1 étoile' }, { code: '2', name: '2 étoiles' }, { code: '3', name: '3 étoiles' },
      { code: '4', name: '4 étoiles' }, { code: '5', name: '5 étoiles' },
    ],
    LBL_CLEF_VERTE: [{ code: 'granted', name: 'Labellisé' }],
  },
} as unknown as ExplorerReferences;

const HOT_TAXONOMY_REFERENCES = {
  hotCapacityMetrics: [],
  taxonomies: [
    {
      domain: 'taxonomy_camp',
      name: 'Camping classé',
      objectType: 'CAMP',
      nodes: [{ code: 'camping_chez_habitant', name: 'Camping chez l’habitant', parentCode: null, depth: 0, isAssignable: true, position: 1 }],
    },
    {
      domain: 'taxonomy_hpa',
      name: 'Hébergement de plein air',
      objectType: 'HPA',
      nodes: [{ code: 'camping_ferme', name: 'Camping à la ferme', parentCode: null, depth: 0, isAssignable: true, position: 1 }],
    },
  ],
} as unknown as ExplorerReferences;

const SEMANTIC_ACCOMMODATION_REFERENCES = {
  hotCapacityMetrics: [],
  accommodationUnitTypes: [
    { code: 'house_villa', name: 'Maison / villa' },
  ],
  accommodationFamilies: [
    { code: 'hotellerie', name: 'Hôtellerie', description: 'Établissements hôteliers.', position: 1 },
    { code: 'locatif', name: 'Hébergement locatif', description: 'Locations touristiques.', position: 2 },
    { code: 'collectif', name: 'Hébergement collectif', description: 'Accueil de groupes.', position: 3 },
  ],
  taxonomies: [
    {
      domain: 'taxonomy_hot',
      name: 'Nature d’hébergement — hôtellerie',
      objectType: 'HOT',
      nodes: [
        { code: 'hotel', name: 'Hôtel', description: 'Établissement hôtelier.', parentCode: null, depth: 0, isAssignable: true, position: 1, axis: 'nature', family: 'hotellerie', aliases: [], sourceRef: 'Code du tourisme art. D311-4' },
      ],
    },
    {
      domain: 'taxonomy_hlo',
      name: 'Nature d’hébergement — locatif',
      objectType: 'HLO',
      nodes: [
        { code: 'location_saisonniere', name: 'Meublé de tourisme', description: 'Villa, appartement ou studio meublé.', parentCode: 'hebergement_locatif', depth: 1, isAssignable: true, position: 1, axis: 'nature', family: 'locatif', aliases: ['Location saisonnière', 'Gîte'], sourceRef: 'Code du tourisme art. D324-1' },
        { code: 'maison', name: 'Maison / villa', description: 'Logement individuel entier.', parentCode: 'location_saisonniere', depth: 2, isAssignable: true, position: 2, axis: 'type_unite', family: 'locatif', aliases: ['Gîte & Villa'] },
        { code: 'hebergement_collectif', name: 'Hébergement collectif', description: 'Accueil de groupes.', parentCode: null, depth: 0, isAssignable: true, position: 3, axis: 'famille', family: 'collectif', aliases: ["Gîte d'étape et de randonnée"] },
        { code: 'gite_de_randonnee', name: "Refuge et gîte d'étape", description: 'Accueil à l’étape.', parentCode: 'hebergement_collectif', depth: 1, isAssignable: true, position: 4, axis: 'sous_type', family: 'collectif', aliases: ['Gîte de randonnée'] },
        { code: 'gite_de_groupe', name: 'Gîte de groupe', description: 'Accueil de groupes constitués.', parentCode: 'hebergement_collectif', depth: 1, isAssignable: true, position: 5, axis: 'sous_type', family: 'collectif', aliases: [] },
      ],
    },
  ],
} as unknown as ExplorerReferences;

// Sections type-spécifiques repliables (décision §152) : l'en-tête disclosure
// porte un nom accessible distinct (« Section X », préfixe sr-only) pour ne pas
// collisionner avec la chip de bucket homonyme au comportement destructif.
function sectionToggle(name: RegExp, expanded: boolean) {
  return screen.getByRole('button', { name, expanded });
}

function resetStore() {
  act(() => useExplorerStore.getState().resetAll());
}

describe('FiltersPanel — portée de l’éditeur de sélections partenaires', () => {
  it('excludes editorial status, completeness and category controls from public common criteria', () => {
    const store = createExplorerStore();
    act(() => { useSessionStore.setState({ canEditObjects: true }); store.getState().toggleBucket('HOT'); });
    render(<FiltersPanel references={GRADED_REFERENCES} useStore={store} selectionScope="common" typeSpecificFacets={false} />);
    expect(screen.queryByText('Statut')).not.toBeInTheDocument();
    expect(screen.queryByText('Remplissage')).not.toBeInTheDocument();
    expect(screen.queryByText('Catégorie')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Section Hébergements/ })).not.toBeInTheDocument();
    expect(screen.getByText('Labels et classements')).toBeInTheDocument();
  });
  it('offers only chosen criterion groups and keeps common groups out of branches', () => {
    const store = createExplorerStore();
    render(<FiltersPanel useStore={store} selectionScope="branch" typeSpecificFacets={false} visibleSelectionGroups={['pets', 'city', 'lieuDit']} lockedCommonGroups={['city']} />);
    expect(screen.getByRole('checkbox', { name: 'Animaux acceptés' })).toBeInTheDocument();
    expect(screen.queryByText('Ville')).not.toBeInTheDocument();
    expect(screen.getByText('Lieu-dit')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Accessibilité (PMR)' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Ouvert maintenant' })).not.toBeInTheDocument();
    expect(screen.queryByText('Cadre & environnement')).not.toBeInTheDocument();
  });
  it('starts a chosen label with certification only, keeping equivalence as an explicit choice', () => {
    const store = createExplorerStore();
    render(<FiltersPanel references={GRADED_REFERENCES} useStore={store} selectionScope="common" typeSpecificFacets={false} visibleSelectionGroups={['label']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Toutes les distinctions' }));
    fireEvent.click(screen.getByRole('option', { name: 'Clef Verte' }));
    expect(store.getState().common.rankedLabelSchemeCode).toBe('LBL_CLEF_VERTE');
    expect(store.getState().common.rankedLabelIncludeEquivalents).toBe(false);
    expect(screen.getByRole('checkbox', { name: /Inclure les démarches équivalentes/ })).not.toBeChecked();
  });
});

describe('FiltersPanel — coche de catégorie en vue compacte', () => {
  beforeEach(resetStore);

  it('coche la seule catégorie sélectionnée sans changer son nom accessible', () => {
    const { rerender } = render(<FiltersPanel compact />);
    const button = screen.getByRole('button', { name: 'Hébergements' });
    expect(button.querySelector('svg')).toBeNull();

    fireEvent.click(button);
    expect(button).toHaveAccessibleName('Hébergements');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('button', { name: 'Restaurants' }).querySelector('svg')).toBeNull();

    rerender(<FiltersPanel />);
    expect(screen.getByRole('button', { name: 'Hébergements', pressed: true }).querySelector('svg')).toBeNull();
  });
});

describe('FiltersPanel — réinitialisation du lieu-dit', () => {
  beforeEach(resetStore);

  it.each([
    { options: ['Lieu-dit témoin'], selected: 'Lieu-dit témoin' },
    { options: [], selected: 'Lieu-dit hors catalogue' },
  ])('propose Tous quand un lieu-dit est sélectionné ($selected)', ({ options, selected }) => {
    act(() => useExplorerStore.getState().setLieuDit(selected));
    const label = 'Tous les lieux-dits';
    render(<FiltersPanel references={{ ...GRADED_REFERENCES, lieuDits: options }} />);
    const trigger = screen.getByRole('button', { name: options.length ? selected : label });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    const all = screen.getByRole('option', { name: label });
    expect(all).toHaveAttribute('aria-selected', 'false');
    const menu = screen.getByRole('listbox');
    expect(menu).toHaveAttribute('aria-activedescendant', all.id);
    fireEvent.keyDown(menu, { key: 'Enter' });

    expect(useExplorerStore.getState().common.lieuDit).toBe('');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: label })).toHaveFocus();
  });

  it('conserve le menu vide quand aucun lieu-dit ne peut être choisi ou retiré', () => {
    render(<FiltersPanel references={{ ...GRADED_REFERENCES, lieuDits: [] }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tous les lieux-dits' }));
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(screen.getByText('Aucune correspondance')).toBeInTheDocument();
  });
});

describe('FiltersPanel — équivalences du thésaurus', () => {
  beforeEach(resetStore);

  it('ne propose aucune expansion sans critère taxonomique', () => {
    render(<FiltersPanel />);
    expect(screen.queryByRole('checkbox', { name: 'Inclure les anciens termes exactement équivalents' })).not.toBeInTheDocument();
  });

  it('préserve le filtrage actuel par défaut puis active explicitement les prédécesseurs équivalents', () => {
    act(() => {
      useExplorerStore.getState().toggleBucket('HOT');
      useExplorerStore.getState().toggleTaxonomy('taxonomy_hlo', 'location_saisonniere');
    });
    render(<FiltersPanel references={SEMANTIC_ACCOMMODATION_REFERENCES} />);
    const checkbox = screen.getByRole('checkbox', { name: 'Inclure les anciens termes exactement équivalents' });
    expect(checkbox).not.toBeChecked();
    expect(screen.getByText(/Les fiches portant un ancien terme restent/)).toBeInTheDocument();
    fireEvent.click(checkbox);
    expect(useExplorerStore.getState().common.includeEquivalentPredecessors).toBe(true);
    expect(screen.queryByText(/Les fiches portant un ancien terme restent/)).not.toBeInTheDocument();
    fireEvent.click(checkbox);
    expect(useExplorerStore.getState().common.includeEquivalentPredecessors).toBe(false);
    expect(useExplorerStore.getState().common.taxonomyAny).toEqual([{ domain: 'taxonomy_hlo', code: 'location_saisonniere' }]);
  });
});

describe('FiltersPanel — sections type-spécifiques repliables', () => {
  beforeEach(resetStore);

  it('la section Hébergements se replie et se déplie', () => {
    act(() => useExplorerStore.getState().toggleBucket('HOT'));
    render(<FiltersPanel />);

    expect(screen.getByText("Type d'hébergement")).toBeInTheDocument();
    fireEvent.click(sectionToggle(/Section Hébergements/, true));
    expect(screen.queryByText("Type d'hébergement")).not.toBeInTheDocument();
    fireEvent.click(sectionToggle(/Section Hébergements/, false));
    expect(screen.getByText("Type d'hébergement")).toBeInTheDocument();
    // La chip de bucket homonyme garde son nom nu : pas de collision de noms.
    expect(screen.getByRole('button', { name: 'Hébergements' })).toBeInTheDocument();
  });

  it("l'en-tête Hébergements porte le compte des critères actifs (visible replié)", () => {
    act(() => {
      useExplorerStore.getState().toggleBucket('HOT');
      useExplorerStore.getState().toggleTaxonomy('taxonomy_hot', 'hotel');
    });
    render(<FiltersPanel />);

    const toggle = sectionToggle(/Section Hébergements/, true);
    expect(toggle).toHaveTextContent('1');
    fireEvent.click(toggle);
    // Replié, le badge reste — un filtre actif n'est jamais masqué par le pli.
    expect(sectionToggle(/Section Hébergements/, false)).toHaveTextContent('1');
  });

  it('affiche les mêmes libellés canoniques et nœuds taxonomiques que la création', () => {
    act(() => useExplorerStore.getState().toggleBucket('HOT'));
    render(<FiltersPanel references={HOT_TAXONOMY_REFERENCES} />);

    expect(screen.getByRole('button', { name: 'Camping classé' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hébergement de plein air' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Camping chez l’habitant' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Camping à la ferme' })).toBeInTheDocument();
  });

  it('affiche le nouveau modèle sémantique sous forme compacte et progressive', () => {
    act(() => useExplorerStore.getState().toggleBucket('HOT'));
    render(<FiltersPanel references={SEMANTIC_ACCOMMODATION_REFERENCES} />);

    expect(screen.getByText("Type d'hébergement")).toBeInTheDocument();
    expect(screen.getByText("Famille d'hébergement")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hôtellerie', expanded: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hébergement locatif', expanded: true })).toBeInTheDocument();
    expect(screen.queryByText('Locations touristiques.')).not.toBeInTheDocument();
    expect(screen.queryByText('Location saisonnière')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Meublé de tourisme' }));
    expect(useExplorerStore.getState().common.taxonomyAny).toContainEqual({
      domain: 'taxonomy_hlo',
      code: 'location_saisonniere',
    });

    fireEvent.click(screen.getByRole('button', { name: /^Hébergement locatif/, expanded: true }));
    expect(screen.queryByRole('button', { name: 'Meublé de tourisme' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Hébergement locatif/, expanded: false })).toHaveTextContent('1');
  });

  it('retrouve les anciens termes Berta sans les afficher comme second libellé', () => {
    act(() => useExplorerStore.getState().toggleBucket('HOT'));
    render(<FiltersPanel references={SEMANTIC_ACCOMMODATION_REFERENCES} />);

    const search = screen.getByRole('textbox', { name: "Rechercher un type d'hébergement" });
    fireEvent.change(search, { target: { value: 'Gîte de randonnée' } });

    expect(screen.getByRole('button', { name: "Refuge et gîte d'étape" })).toBeInTheDocument();
    expect(screen.queryByText('Berta :')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Effacer la recherche d'hébergement" })).toBeInTheDocument();
  });

  it("n'affiche qu'un seul axe Type d'unité dans les critères complémentaires", () => {
    act(() => useExplorerStore.getState().toggleBucket('HOT'));
    render(<FiltersPanel references={SEMANTIC_ACCOMMODATION_REFERENCES} />);

    expect(screen.queryByRole('button', { name: 'Maison / villa' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Critères complémentaires', expanded: false }));
    expect(screen.getByText("Type d'unité")).toBeInTheDocument();
    expect(screen.queryByText("Type d'unité d'hébergement")).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Maison / villa' })).toBeInTheDocument();
  });

  // §201 — catalogue cible : 5 familles, natures collectives au même niveau,
  // vrais sous-arbres sous Terrain de camping déclaré, outdoor_glamping retiré.
  const V2_ACCOMMODATION_REFERENCES = {
    hotCapacityMetrics: [],
    accommodationFamilies: [
      { code: 'hotellerie', name: 'Hôtellerie', position: 1 },
      { code: 'locatif', name: 'Hébergement locatif', position: 2 },
      { code: 'collectif', name: 'Hébergement collectif', position: 3 },
      { code: 'campings_terrains', name: 'Campings et terrains', position: 4, aliases: ['Hôtellerie de plein air', 'Hébergement de plein air'] },
      { code: 'aires_haltes_plein_air', name: 'Aires et haltes de plein air', position: 5, aliases: ['Hôtellerie de plein air', 'Hébergement de plein air'] },
    ],
    taxonomies: [
      {
        domain: 'taxonomy_hot', name: 'HOT', objectType: 'HOT',
        nodes: [
          { code: 'hotel', name: 'Hôtel', parentCode: null, depth: 0, isAssignable: true, position: 1, axis: 'nature', family: 'hotellerie', aliases: [] },
          { code: 'hotel_with_restaurant', name: 'Hôtel-restaurant', parentCode: 'hotel', depth: 1, isAssignable: true, position: 10, axis: 'positionnement', family: 'hotellerie', aliases: [] },
          { code: 'boutique_hotel', name: 'Hôtel boutique', parentCode: 'hotel', depth: 1, isAssignable: true, position: 2, axis: 'positionnement', family: 'hotellerie', aliases: [] },
        ],
      },
      {
        domain: 'taxonomy_hlo', name: 'HLO', objectType: 'HLO',
        nodes: [
          { code: 'auberge_collective', name: 'Auberge', parentCode: 'hebergement_collectif', depth: 1, isAssignable: true, position: 1, axis: 'nature', family: 'collectif', aliases: ['Auberge collective'] },
          { code: 'gite_de_groupe', name: 'Gîte', parentCode: 'hebergement_collectif', depth: 1, isAssignable: true, position: 2, axis: 'nature', family: 'collectif', aliases: ['Gîte de groupe'] },
          { code: 'gite_de_randonnee', name: "Refuge et gîte d'étape", parentCode: 'hebergement_collectif', depth: 1, isAssignable: true, position: 3, axis: 'nature', family: 'collectif', aliases: [] },
        ],
      },
      {
        domain: 'taxonomy_rva', name: 'RVA', objectType: 'RVA',
        nodes: [
          { code: 'tourism_residence', name: 'Résidence de tourisme', parentCode: null, depth: 0, isAssignable: true, position: 4, axis: 'nature', family: 'collectif', aliases: [] },
          { code: 'holiday_village', name: 'Village de vacances', parentCode: null, depth: 0, isAssignable: true, position: 5, axis: 'nature', family: 'collectif', aliases: [] },
          { code: 'aparthotel', name: 'Résidence hôtelière', parentCode: null, depth: 0, isAssignable: true, position: 6, axis: 'nature', family: 'collectif', aliases: [] },
        ],
      },
      {
        domain: 'taxonomy_camp', name: 'CAMP', objectType: 'CAMP',
        nodes: [
          { code: 'camping', name: 'Camping', parentCode: null, depth: 0, isAssignable: true, position: 101, axis: 'nature', family: 'campings_terrains', aliases: ['Camping aménagé', 'Camping classé'] },
        ],
      },
      {
        domain: 'taxonomy_hpa', name: 'HPA', objectType: 'HPA',
        nodes: [
          { code: 'natural_camp_area', name: 'Aire naturelle de camping', parentCode: null, depth: 0, isAssignable: true, position: 1, axis: 'nature', family: 'campings_terrains', aliases: [] },
          { code: 'declared_campground', name: 'Terrain de camping déclaré', parentCode: null, depth: 0, isAssignable: true, position: 3, axis: 'nature', family: 'campings_terrains', aliases: [] },
          { code: 'farm_camping', name: 'Camping à la ferme', parentCode: 'declared_campground', depth: 1, isAssignable: true, position: 1, axis: 'sous_type', family: 'campings_terrains', aliases: [] },
          { code: 'homestay_camping', name: "Camping chez l'habitant", parentCode: 'declared_campground', depth: 1, isAssignable: true, position: 2, axis: 'sous_type', family: 'campings_terrains', aliases: [] },
          { code: 'residential_leisure_park', name: 'Parc résidentiel de loisirs', parentCode: null, depth: 0, isAssignable: true, position: 6, axis: 'nature', family: 'campings_terrains', aliases: ['PRL'] },
          { code: 'motorhome_area', name: "Aire d'accueil camping-car", parentCode: null, depth: 0, isAssignable: true, position: 4, axis: 'nature', family: 'aires_haltes_plein_air', aliases: [] },
          { code: 'bivouac_area', name: 'Aire de bivouac', parentCode: null, depth: 0, isAssignable: true, position: 10, axis: 'nature', family: 'aires_haltes_plein_air', aliases: [] },
          { code: 'motorhome_night_stop', name: 'Halte nocturne camping-car/van', parentCode: null, depth: 0, isAssignable: true, position: 12, axis: 'nature', family: 'aires_haltes_plein_air', aliases: [] },
          { code: 'outdoor_glamping', name: 'Hébergement insolite de plein air', parentCode: null, depth: 0, isAssignable: false, position: 3, axis: 'type_unite', family: null, aliases: [] },
        ],
      },
    ],
  } as unknown as ExplorerReferences;

  function openFamily(name: string) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`), expanded: false }));
  }

  describe('§201 — hiérarchie v2 des hébergements', () => {
    beforeEach(resetStore);

    it('affiche les cinq familles et plus « Hôtellerie de plein air »', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);

      for (const label of ['Hébergement collectif', 'Campings et terrains', 'Aires et haltes de plein air']) {
        expect(screen.getByRole('button', { name: new RegExp(`^${label}`) })).toBeInTheDocument();
      }
      expect(screen.queryByRole('button', { name: /^Hôtellerie de plein air/ })).not.toBeInTheDocument();
    });

    it('place les positionnements dans Hôtellerie et retire le surtitre Nature', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);
      openFamily('Hôtellerie');

      expect(screen.getByRole('button', { name: 'Hôtel' })).toBeInTheDocument();
      expect(screen.getByText('Positionnement')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Hôtel-restaurant' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Hôtel boutique' })).toBeInTheDocument();
      expect(screen.queryByText(/^Nature$/)).not.toBeInTheDocument();
    });

    it('combine Hôtel et Hôtel-restaurant sur deux axes distincts', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);
      openFamily('Hôtellerie');

      fireEvent.click(screen.getByRole('button', { name: 'Hôtel' }));
      fireEvent.click(screen.getByRole('button', { name: 'Hôtel-restaurant' }));

      expect(useExplorerStore.getState().common.taxonomyAny).toEqual([
        { domain: 'taxonomy_hot', code: 'hotel' },
      ]);
      expect(useExplorerStore.getState().common.accommodationPositioningsAny).toEqual([
        'hotel_with_restaurant',
      ]);
    });

    it('explique les deux familles de plein air et la nature Aire naturelle', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);

      expect(screen.getByRole('button', { name: /^Campings et terrains/ }))
        .toHaveAttribute('aria-description', expect.stringMatching(/terrains organisés/i));
      expect(screen.getByRole('button', { name: /^Aires et haltes de plein air/ }))
        .toHaveAttribute('aria-description', expect.stringMatching(/halte ou une nuitée/i));

      openFamily('Campings et terrains');
      expect(screen.getByRole('button', { name: 'Aire naturelle de camping' }))
        .toHaveAttribute('aria-description', expect.stringMatching(/classée sans étoile/i));
    });

    it('range les six natures collectives sous UN seul bloc Nature, sans bloc Sous-type', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);
      openFamily('Hébergement collectif');

      for (const label of ['Auberge', 'Gîte', "Refuge et gîte d'étape", 'Résidence de tourisme', 'Village de vacances', 'Résidence hôtelière']) {
        expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
      }
      expect(screen.queryByText('Sous-type')).not.toBeInTheDocument();
    });

    it('rend Camping à la ferme et Chez l\'habitant DANS le conteneur de Terrain déclaré', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);
      openFamily('Campings et terrains');

      // Repliés par défaut : le parent porte le contrôle de dépliage.
      expect(screen.queryByRole('button', { name: 'Camping à la ferme' })).not.toBeInTheDocument();
      const toggle = screen.getByRole('button', { name: /Déplier les sous-types de Terrain de camping déclaré/ });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle);

      const container = document.getElementById(
        screen.getByRole('button', { name: /Replier les sous-types de Terrain de camping déclaré/ })
          .getAttribute('aria-controls') as string,
      );
      expect(container).not.toBeNull();
      // Les deux enfants sont DANS ce conteneur, pas voisins DOM de « Camping ».
      expect(container!).toContainElement(screen.getByRole('button', { name: 'Camping à la ferme' }));
      expect(container!).toContainElement(screen.getByRole('button', { name: "Camping chez l'habitant" }));
      expect(container!).not.toContainElement(screen.getByRole('button', { name: 'Camping' }));
    });

    it('sélectionner le parent et sélectionner un enfant produisent deux filtres différents', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);
      openFamily('Campings et terrains');

      fireEvent.click(screen.getByRole('button', { name: 'Terrain de camping déclaré' }));
      // Le front n'envoie QUE le parent : l'union des descendants est faite par
      // la closure serveur, jamais reconstituée ici.
      expect(useExplorerStore.getState().common.taxonomyAny).toEqual([
        { domain: 'taxonomy_hpa', code: 'declared_campground' },
      ]);

      fireEvent.click(screen.getByRole('button', { name: /Replier|Déplier/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Camping à la ferme' }));
      expect(useExplorerStore.getState().common.taxonomyAny).toContainEqual(
        { domain: 'taxonomy_hpa', code: 'farm_camping' },
      );
    });

    it('sépare Aire naturelle (campings) et Aire d\'accueil camping-car (aires et haltes)', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);

      openFamily('Campings et terrains');
      expect(screen.getByRole('button', { name: 'Aire naturelle de camping' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: "Aire d'accueil camping-car" })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Campings et terrains/, expanded: true }));
      openFamily('Aires et haltes de plein air');
      expect(screen.getByRole('button', { name: "Aire d'accueil camping-car" })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Aire de bivouac' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Halte nocturne camping-car/van' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Aire naturelle de camping' })).not.toBeInTheDocument();
    });

    it('n\'expose nulle part un nœud non assignable, y compris dans les critères complémentaires', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);

      expect(screen.queryByRole('button', { name: 'Hébergement insolite de plein air' })).not.toBeInTheDocument();
      // Le bloc entier disparaît quand il ne reste aucun critère assignable.
      expect(screen.queryByRole('button', { name: 'Critères complémentaires' })).not.toBeInTheDocument();
    });

    it('retrouve les deux nouvelles familles via l\'ancien terme « plein air »', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);

      const search = screen.getByRole('textbox', { name: "Rechercher un type d'hébergement" });
      fireEvent.change(search, { target: { value: 'plein air' } });

      expect(screen.getByRole('button', { name: 'Aire de bivouac' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Parc résidentiel de loisirs' })).toBeInTheDocument();
      // …sans jamais réafficher l'ancienne famille comme un choix actif.
      expect(screen.queryByRole('button', { name: /^Hôtellerie de plein air/ })).not.toBeInTheDocument();
    });

    it('révèle le chemin parent quand la recherche correspond à un sous-type', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);

      const search = screen.getByRole('textbox', { name: "Rechercher un type d'hébergement" });
      fireEvent.change(search, { target: { value: 'à la ferme' } });

      expect(screen.getByRole('button', { name: 'Terrain de camping déclaré' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Camping à la ferme' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: "Camping chez l'habitant" })).not.toBeInTheDocument();
    });

    it('porte le contexte « Hébergement collectif › Gîte » sur la puce au libellé court', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);
      openFamily('Hébergement collectif');

      // Le libellé visible reste court — c'est la famille ouverte qui le situe —
      // mais « Gîte » désigne AUSSI un meublé de tourisme : le chemin complet
      // doit rester lisible sans quitter le filtre.
      expect(screen.getByRole('button', { name: 'Gîte' }))
        .toHaveAttribute('title', expect.stringContaining('Hébergement collectif › Gîte'));
    });

    it('ne dédoublonne pas deux natures homonymes de domaines différents', () => {
      const references = {
        ...V2_ACCOMMODATION_REFERENCES,
        taxonomies: [
          { domain: 'taxonomy_camp', name: 'CAMP', objectType: 'CAMP', nodes: [{ code: 'camping', name: 'Camping', parentCode: null, depth: 0, isAssignable: true, position: 1, axis: 'nature', family: 'campings_terrains', aliases: [] }] },
          { domain: 'taxonomy_hpa', name: 'HPA', objectType: 'HPA', nodes: [{ code: 'camping', name: 'Camping', parentCode: null, depth: 0, isAssignable: true, position: 2, axis: 'nature', family: 'campings_terrains', aliases: [] }] },
        ],
      } as unknown as ExplorerReferences;

      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={references} />);
      openFamily('Campings et terrains');

      expect(screen.getAllByRole('button', { name: 'Camping' })).toHaveLength(2);
    });

    it('propose le nouvel axe Type d\'unité dans les critères complémentaires', () => {
      const references = {
        ...V2_ACCOMMODATION_REFERENCES,
        accommodationUnitTypes: [
          { code: 'bubble', name: 'Bulle' },
          { code: 'lodge', name: 'Lodge' },
        ],
      } as unknown as ExplorerReferences;

      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={references} />);

      // Replié par défaut : c'est un critère secondaire, pas la nature.
      expect(screen.queryByRole('button', { name: 'Bulle' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Critères complémentaires', expanded: false }));

      fireEvent.click(screen.getByRole('button', { name: 'Bulle' }));
      fireEvent.click(screen.getByRole('button', { name: 'Lodge' }));
      // Multi-valué : les deux coexistent, contrairement à la nature.
      expect(useExplorerStore.getState().common.accommodationUnitTypesAny).toEqual(['bubble', 'lodge']);

      fireEvent.click(screen.getByRole('button', { name: 'Bulle' }));
      expect(useExplorerStore.getState().common.accommodationUnitTypesAny).toEqual(['lodge']);
    });

    it('l\'en-tête de famille reste un accordéon, jamais un filtre', () => {
      act(() => useExplorerStore.getState().toggleBucket('HOT'));
      render(<FiltersPanel references={V2_ACCOMMODATION_REFERENCES} />);

      const header = screen.getByRole('button', { name: /^Campings et terrains/, expanded: false });
      expect(header).not.toHaveAttribute('aria-pressed');
      fireEvent.click(header);
      // Ouvrir la famille ne pose aucun filtre.
      expect(useExplorerStore.getState().common.taxonomyAny).toEqual([]);
    });
  });

  it('la section Itinéraires est repliable et compte ses critères', () => {
    act(() => {
      useExplorerStore.getState().toggleBucket('ITI');
      useExplorerStore.getState().setItiIsLoop(true);
      useExplorerStore.getState().setItiDistance(5, undefined);
    });
    render(<FiltersPanel />);

    const toggle = sectionToggle(/Section Itinéraires/, true);
    expect(toggle).toHaveTextContent('2');
    fireEvent.click(toggle);
    expect(screen.queryByText('Type de parcours')).not.toBeInTheDocument();
  });

  it('les sections Site & visite et Services sont repliables', () => {
    act(() => {
      useExplorerStore.getState().toggleBucket('VIS');
      useExplorerStore.getState().toggleBucket('SRV');
    });
    render(<FiltersPanel />);

    fireEvent.click(sectionToggle(/Section Site & visite/, true));
    expect(screen.queryByText('Type de visite')).not.toBeInTheDocument();
    fireEvent.click(sectionToggle(/Section Services/, true));
    expect(screen.queryByText('Type de service')).not.toBeInTheDocument();
  });

});

describe('FiltersPanel — un seul effacement (audit 3.2)', () => {
  beforeEach(resetStore);

  it('« Tout effacer » vide la recherche et les filtres d’Explorer', () => {
    act(() => {
      useExplorerStore.getState().setSearch('hotel');
      useExplorerStore.getState().setPmr(true);
    });
    render(<FiltersPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Tout effacer' }));
    expect(useExplorerStore.getState().common.search).toBe('');
    expect(useExplorerStore.getState().common.pmr).toBe(false);
  });

  it('garde « Réinitialiser » sur le tableau de bord', () => {
    render(<FiltersPanel contextPage="dashboard" />);
    expect(screen.getByRole('button', { name: 'Réinitialiser' })).toBeInTheDocument();
  });
});

describe('FiltersPanel — groupes repliables (audit 3.2)', () => {
  beforeEach(() => {
    resetStore();
    act(() => useSessionStore.setState({ canEditObjects: true }));
  });

  it('ouvre les quatre groupes les plus utilisés et replie les autres', () => {
    render(<FiltersPanel references={GRADED_REFERENCES} />);
    for (const name of [/^Section Catégorie/, /^Section Statut/, /^Section Localisation/, /^Section Équipements et accessibilité/]) {
      expect(sectionToggle(name, true)).toBeInTheDocument();
    }
    for (const name of [/^Section Remplissage/, /^Section Labels et classements/, /^Section Tags/, /^Section Cadre & environnement/]) {
      expect(sectionToggle(name, false)).toBeInTheDocument();
    }
  });

  it('sans le groupe Statut, ouvre les labels à sa place', () => {
    act(() => useSessionStore.setState({ canEditObjects: false }));
    render(<FiltersPanel references={GRADED_REFERENCES} />);
    expect(sectionToggle(/^Section Labels et classements/, true)).toBeInTheDocument();
  });

  it('réunit accessibilité, services et équipements en un seul groupe', () => {
    render(<FiltersPanel />);
    expect(screen.queryByRole('button', { name: /^Section Services & équipements/ })).not.toBeInTheDocument();
    const body = document.getElementById(sectionToggle(/^Section Équipements et accessibilité/, true).getAttribute('aria-controls')!)!;
    expect(within(body).getByRole('checkbox', { name: 'Animaux acceptés' })).toBeInTheDocument();
    expect(within(body).getByText('Services & équipements')).toBeInTheDocument();
  });

  it('compte les choix actifs de chaque groupe, repliés ou non', () => {
    act(() => {
      const state = useExplorerStore.getState();
      state.setCities(['Cilaos', 'Saint-Pierre']);
      state.setPetsAccepted(true);
      state.setOpenNow(true);
      state.setAmenityFamilies(['parking']);
    });
    render(<FiltersPanel />);
    expect(sectionToggle(/^Section Localisation/, true)).toHaveTextContent('2 critères actifs');
    expect(sectionToggle(/^Section Équipements et accessibilité/, true)).toHaveTextContent('3 critères actifs');
  });

  it('un groupe replié qui filtre déjà s’ouvre à l’arrivée', () => {
    act(() => useExplorerStore.getState().setEnvironmentTags(['mer']));
    render(<FiltersPanel />);
    expect(sectionToggle(/^Section Cadre & environnement/, true)).toBeInTheDocument();
  });
});

describe('FiltersPanel — difficulté ITI en segments (§156)', () => {
  beforeEach(resetStore);

  it('sélectionne un segment (bornes posées) et le re-clic le retire', () => {
    act(() => useExplorerStore.getState().toggleBucket('ITI'));
    render(<FiltersPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Facile (1-2)' }));
    expect(useExplorerStore.getState().iti.difficultyMax).toBe(2);
    expect(useExplorerStore.getState().iti.difficultyMin).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Facile (1-2)' }));
    expect(useExplorerStore.getState().iti.difficultyMax).toBeUndefined();
  });
});

describe('FiltersPanel — toggle « Inclure les démarches équivalentes » (label classé)', () => {
  beforeEach(resetStore);

  it("n'affiche pas le toggle quand aucun label classé n'est sélectionné", () => {
    render(<FiltersPanel />);
    expect(screen.queryByText('Inclure les démarches équivalentes')).not.toBeInTheDocument();
  });

  it('affiche le toggle coché par défaut quand un label classé est sélectionné', () => {
    act(() => useExplorerStore.getState().setRankedLabelScheme('LBL_CLEF_VERTE'));
    render(<FiltersPanel />);

    const toggle = screen.getByRole('checkbox', { name: /Inclure les démarches équivalentes/ });
    expect(toggle).toBeChecked();
  });

  it('décocher le toggle bascule le store en mode exact-only', () => {
    act(() => useExplorerStore.getState().setRankedLabelScheme('LBL_CLEF_VERTE'));
    render(<FiltersPanel />);

    const toggle = screen.getByRole('checkbox', { name: /Inclure les démarches équivalentes/ });
    fireEvent.click(toggle);

    expect(useExplorerStore.getState().common.rankedLabelIncludeEquivalents).toBe(false);
    expect(toggle).not.toBeChecked();
  });

  it("masque le toggle pour un scheme GRADUÉ (classement, ≥2 niveaux) et affiche la barre de niveaux", () => {
    act(() => useExplorerStore.getState().setRankedLabelScheme('hot_stars'));
    render(<FiltersPanel references={GRADED_REFERENCES} />);

    // Un classement n'a pas de démarches équivalentes (§173 = labels uniquement).
    expect(screen.queryByText('Inclure les démarches équivalentes')).not.toBeInTheDocument();
    // Le même gate ≥2 valeurs affiche la GradeBar, câblée sur setRankedLabelValueCodes.
    fireEvent.click(screen.getByRole('button', { name: '3 étoiles' }));
    expect(useExplorerStore.getState().common.rankedLabelValueCodes).toEqual(['3']);
  });

  it('affiche le toggle pour un label binaire (1 niveau) même avec les références chargées', () => {
    act(() => useExplorerStore.getState().setRankedLabelScheme('LBL_CLEF_VERTE'));
    render(<FiltersPanel references={GRADED_REFERENCES} />);

    expect(screen.getByRole('checkbox', { name: /Inclure les démarches équivalentes/ })).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Labellisé' })).not.toBeInTheDocument();
  });

  it('changer de scheme réinitialise le toggle à « inclure » (pas d’exact-only caché)', () => {
    act(() => {
      useExplorerStore.getState().setRankedLabelScheme('LBL_CLEF_VERTE');
      useExplorerStore.getState().setRankedLabelIncludeEquivalents(false);
      useExplorerStore.getState().setRankedLabelScheme('hot_stars');
    });
    expect(useExplorerStore.getState().common.rankedLabelIncludeEquivalents).toBe(true);
  });
});

describe('explorer-store — garde min ≤ max (§156)', () => {
  beforeEach(resetStore);

  it('réordonne une plage inversée (distance)', () => {
    act(() => useExplorerStore.getState().setItiDistance(12, 5));
    expect(useExplorerStore.getState().iti.distanceMinKm).toBe(5);
    expect(useExplorerStore.getState().iti.distanceMaxKm).toBe(12);
  });

  it('réordonne une plage de capacité inversée', () => {
    act(() => useExplorerStore.getState().setResCapacityFilter('seats', 40, 10));
    expect(useExplorerStore.getState().res.capacityFilters).toEqual([{ code: 'seats', min: 10, max: 40 }]);
  });
});

/**
 * Capacités détaillées (16o) — la liste des métriques suit les SOUS-TYPES cochés,
 * pas le bucket. C'est le signalement PO : chercher un hôtel proposait
 * « Emplacements », « Camping-cars » et « Tentes », applicables à CAMP/HPA seulement.
 */
const CAPACITY_REFERENCES = {
  hotCapacityMetrics: [
    { code: 'beds', name: 'Lits', objectTypes: ['HOT', 'HLO', 'HPA', 'CAMP', 'RVA'] },
    { code: 'bedrooms', name: 'Chambres', objectTypes: ['HOT', 'HLO', 'RVA'] },
    { code: 'pitches', name: 'Emplacements', objectTypes: ['CAMP', 'HPA'] },
  ],
  capacityBounds: {
    bedrooms: { HOT: { min: 2, max: 60, sampleSize: 8 } },
    max_capacity: { HOT: { min: 20, max: 87, sampleSize: 8 }, HLO: { min: 2, max: 44, sampleSize: 473 } },
  },
  taxonomies: [],
} as unknown as ExplorerReferences;

describe('FiltersPanel — capacités détaillées par sous-type (16o)', () => {
  beforeEach(resetStore);

  function openHot() {
    act(() => useExplorerStore.getState().toggleBucket('HOT'));
  }

  function metricOptions(): string[] {
    const select = screen.getByLabelText('Ajouter un critère de capacité') as HTMLSelectElement;
    return [...select.options].map((option) => option.value).filter(Boolean);
  }

  it('propose les métriques de tous les types du bucket quand rien n’est resserré', () => {
    openHot();
    render(<FiltersPanel references={CAPACITY_REFERENCES} />);
    expect(metricOptions()).toEqual(['beds', 'bedrooms', 'pitches']);
  });

  it('retire « Emplacements » quand seul Hôtel reste coché', () => {
    openHot();
    act(() => useExplorerStore.getState().setHotSubtypes(['HOT']));
    render(<FiltersPanel references={CAPACITY_REFERENCES} />);
    expect(metricOptions()).toEqual(['beds', 'bedrooms']);
  });

  it('ne propose que les métriques du plein air quand seul Camping reste coché', () => {
    openHot();
    act(() => useExplorerStore.getState().setHotSubtypes(['CAMP']));
    render(<FiltersPanel references={CAPACITY_REFERENCES} />);
    expect(metricOptions()).toEqual(['beds', 'pitches']);
  });

  it('ajouter un critère l’amorce sur la borne basse observée et le sort de la liste', () => {
    openHot();
    act(() => useExplorerStore.getState().setHotSubtypes(['HOT']));
    render(<FiltersPanel references={CAPACITY_REFERENCES} />);

    fireEvent.change(screen.getByLabelText('Ajouter un critère de capacité'), { target: { value: 'bedrooms' } });

    expect(useExplorerStore.getState().hot.capacityFilters).toEqual([{ code: 'bedrooms', min: 2, max: undefined }]);
    expect(metricOptions()).toEqual(['beds']);
  });

  it('la croix retire le critère', () => {
    openHot();
    act(() => useExplorerStore.getState().setHotCapacityFilter('bedrooms', 4, undefined));
    render(<FiltersPanel references={CAPACITY_REFERENCES} />);

    fireEvent.click(screen.getByRole('button', { name: 'Retirer le critère Chambres' }));
    expect(useExplorerStore.getState().hot.capacityFilters).toEqual([]);
  });

  it('sans bornes connues, pas de curseur — la saisie numérique reste offerte (§150)', () => {
    openHot();
    act(() => useExplorerStore.getState().setHotCapacityFilter('beds', 3, undefined));
    render(<FiltersPanel references={CAPACITY_REFERENCES} />);

    expect(screen.queryByLabelText('Lits — minimum')).toBeInTheDocument();
    // beds n'a pas de bornes : la mention le dit, et lui seul la porte (la vedette
    // « Capacité d'accueil » en a, elle, et affiche donc ses curseurs).
    expect(screen.getAllByText(/Aucune valeur saisie pour l'instant/)).toHaveLength(1);
    expect(screen.queryByLabelText('Lits — minimum')).toBeInTheDocument();
  });
});

/**
 * Contrôle vedette « Capacité d'accueil » : min ET max (demande PO — « au moins N » ne
 * suffit pas, on cherche aussi « un gîte de 4 à 6 »), sur la métrique que le type
 * renseigne réellement.
 */
describe('FiltersPanel — capacité d’accueil bornée des deux côtés', () => {
  beforeEach(resetStore);

  it('écrit un minimum ET un maximum sur max_capacity pour les hébergements', () => {
    act(() => useExplorerStore.getState().toggleBucket('HOT'));
    render(<FiltersPanel references={CAPACITY_REFERENCES} />);

    fireEvent.change(screen.getByLabelText("Capacité d'accueil — minimum", { selector: 'input[type="number"]' }), {
      target: { value: '4' },
    });
    fireEvent.change(screen.getByLabelText("Capacité d'accueil — maximum", { selector: 'input[type="number"]' }), {
      target: { value: '6' },
    });

    expect(useExplorerStore.getState().hot.capacityFilters).toEqual([{ code: 'max_capacity', min: 4, max: 6 }]);
  });

  it('cible `seats` pour les restaurants, la seule métrique qu’ils renseignent', () => {
    act(() => useExplorerStore.getState().toggleBucket('RES'));
    render(<FiltersPanel references={{ ...CAPACITY_REFERENCES, resCapacityMetrics: [] } as never} />);

    fireEvent.change(screen.getByLabelText("Capacité d'accueil — minimum", { selector: 'input[type="number"]' }), {
      target: { value: '20' },
    });

    // `max_capacity` serait mort ici : aucune fiche RES n'en porte (0 ligne en base).
    expect(useExplorerStore.getState().res.capacityFilters).toEqual([{ code: 'seats', min: 20, max: undefined }]);
  });
});

describe('§204 — groupe Remplissage', () => {
  const initial = useSessionStore.getState().canEditObjects;
  beforeEach(resetStore);
  afterEach(() => {
    act(() => {
      useSessionStore.setState({ canEditObjects: initial });
    });
  });

  it('un lecteur seul ne voit pas le groupe', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: false });
    });
    render(<FiltersPanel />);
    expect(screen.queryByText('Remplissage')).not.toBeInTheDocument();
  });

  it('un éditeur voit le groupe et ses trois paliers', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: true });
    });
    render(<FiltersPanel />);
    fireEvent.click(screen.getByRole('button', { name: /^Section Remplissage/ }));
    expect(screen.getByText('Remplissage')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complète' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1–2 manquants' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '3 et plus' })).toBeInTheDocument();
  });

  it('cliquer un palier le marque actif', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: true });
    });
    render(<FiltersPanel />);
    fireEvent.click(screen.getByRole('button', { name: /^Section Remplissage/ }));
    const chip = screen.getByRole('button', { name: '3 et plus' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip);
    expect(screen.getByRole('button', { name: '3 et plus' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('« Nom » n’est pas proposé dans la facette — ce serait un critère muet', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: true });
    });
    render(<FiltersPanel />);
    fireEvent.click(screen.getByRole('button', { name: /^Section Remplissage/ }));
    expect(screen.getByText('Il manque')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Nom' })).not.toBeInTheDocument();
  });
});

describe('§205 — groupe Statut (éditeurs et plus, avec « Hors ligne » et « Archivé »)', () => {
  const initial = useSessionStore.getState().canEditObjects;
  beforeEach(resetStore);
  afterEach(() => {
    act(() => {
      useSessionStore.setState({ canEditObjects: initial });
    });
  });

  it('un lecteur seul ne voit pas le groupe Statut', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: false });
    });
    render(<FiltersPanel />);
    expect(screen.queryByText('Statut')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hors ligne' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archivé' })).not.toBeInTheDocument();
  });

  it('un éditeur voit les quatre statuts, tous décochés sans filtre', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: true });
    });
    render(<FiltersPanel />);
    expect(screen.getByText('Statut')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publié' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Brouillon' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hors ligne' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archivé' })).toBeInTheDocument();
    for (const name of ['Publié', 'Brouillon', 'Hors ligne', 'Archivé']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('cocher « Hors ligne » isole les fiches dépubliées puis permet d’ajouter « Archivé »', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: true });
    });
    render(<FiltersPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Hors ligne' }));
    expect(useExplorerStore.getState().common.statuses).toEqual(['hidden']);
    fireEvent.click(screen.getByRole('button', { name: 'Archivé' }));
    expect(useExplorerStore.getState().common.statuses).toEqual(['hidden', 'archived']);
  });

  it('décocher le dernier statut laisse tous les boutons décochés et retire le filtre', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: true });
    });
    render(<FiltersPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Archivé' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archivé' }));
    expect(useExplorerStore.getState().common.statuses).toEqual([]);
    for (const name of ['Publié', 'Brouillon', 'Hors ligne', 'Archivé']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('permet de sélectionner les quatre statuts puis de tous les décocher', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: true });
    });
    render(<FiltersPanel />);
    const names = ['Publié', 'Brouillon', 'Hors ligne', 'Archivé'];
    for (const name of names) fireEvent.click(screen.getByRole('button', { name }));
    expect(useExplorerStore.getState().common.statuses).toEqual(['published', 'draft', 'hidden', 'archived']);
    for (const name of names) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(screen.getByRole('button', { name }));
    }
    expect(useExplorerStore.getState().common.statuses).toEqual([]);
  });

  it('includeArchivedStatus=false (Dashboard) : Publié/Brouillon restent, pas d’« Archivé »', () => {
    act(() => {
      useSessionStore.setState({ canEditObjects: true });
    });
    render(<FiltersPanel includeArchivedStatus={false} />);
    expect(screen.getByRole('button', { name: 'Publié' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Brouillon' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archivé' })).not.toBeInTheDocument();
  });
});
