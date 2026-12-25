import type { AccessibilityDisabilityTypeCode, ExplorerBucketKey, ExplorerStatusFilter } from '../../types/domain';
import type { useExplorerStore } from '../../store/explorer-store';
import { useProviderScopeStore } from '../../store/provider-scope-store';
import type { ActiveChip } from './explorer-active-chips';

/** Retire uniquement le filtre porté par une pastille, via le setter approprié. */
export function removeExplorerChip(useStore: typeof useExplorerStore, chip: ActiveChip) {
  const state = useStore.getState();
  const { common } = state;
  switch (chip.group) {
    case 'providerOnly':
      void useProviderScopeStore.getState().setEnabled(false);
      break;
    case 'search':
      state.setSearch('');
      break;
    case 'bucket':
      state.toggleBucket(chip.value as ExplorerBucketKey);
      break;
    case 'city':
      state.setCities((common.cities ?? []).filter((city) => city !== chip.value));
      break;
    case 'lieuDit':
      state.setLieuDit('');
      break;
    case 'pmr':
      state.setPmr(false);
      break;
    case 'pets':
      state.setPetsAccepted(false);
      break;
    case 'openNow':
      state.setOpenNow(false);
      break;
    case 'sustainable':
      state.setSustainable(false);
      break;
    case 'tag':
      state.toggleTag({ slug: chip.value, name: chip.value });
      break;
    case 'status':
      state.toggleStatus(chip.value as ExplorerStatusFilter);
      break;
    // §204 — retrait UNITAIRE : on enlève la seule valeur cliquée, pas tout
    // le groupe. Une puce qui viderait ses voisines serait un piège.
    case 'missingEssentialsBuckets':
      state.setMissingEssentialsBuckets(common.missingEssentialsBuckets.filter((code) => code !== chip.value));
      break;
    case 'missingEssentialsAny':
      state.setMissingEssentialsAny(common.missingEssentialsAny.filter((code) => code !== chip.value));
      break;
    case 'rankedLabel':
      state.setRankedLabelScheme(null);
      break;
    case 'rankedLabelExact':
      state.setRankedLabelIncludeEquivalents(true);
      break;
    case 'rankedLabelValues':
      state.setRankedLabelValueCodes([]);
      break;
    // D23 — retraits des filtres jusqu'ici invisibles. Les chips « compteur »
    // (valeur '*') retirent l'ensemble de leur groupe via les toggles unitaires.
    case 'zone':
      state.resetSpatialFilter();
      break;
    case 'environment':
      state.setEnvironmentTags([]);
      break;
    case 'accommodationUnitTypes':
      state.setAccommodationUnitTypes([]);
      break;
    case 'accommodationPositionings':
      state.setAccommodationPositionings([]);
      break;
    case 'openAt':
      state.setOpenAt(null);
      break;
    case 'amenityFamilies':
      state.setAmenityFamilies([]);
      break;
    case 'resCuisine':
      state.setResCuisineTypes([]);
      break;
    case 'evtDates':
      state.setEvtEventRange(null, null);
      break;
    case 'accessDisability':
      state.toggleAccessibilityDisabilityType(chip.value as AccessibilityDisabilityTypeCode);
      break;
    case 'accessAmenities':
      for (const code of common.accessibilityAmenityCodesAny ?? []) {
        useStore.getState().toggleAccessibilityAmenity(code);
      }
      break;
    case 'sustCategories':
      for (const code of common.sustainabilityCategoryCodesAny ?? []) {
        useStore.getState().toggleSustainabilityCategory(code);
      }
      break;
    case 'sustActions':
      for (const code of common.sustainabilityActionCodesAny ?? []) {
        useStore.getState().toggleSustainabilityAction(code);
      }
      break;
    case 'taxonomy':
      for (const item of common.taxonomyAny ?? []) {
        useStore.getState().toggleTaxonomy(item.domain, item.code);
      }
      break;
    // Un set vide remet le bucket sur « tous ses types » (cf. setXxxSubtypes).
    case 'hotSubtypes':
      state.setHotSubtypes([]);
      break;
    case 'visSubtypes':
      state.setVisSubtypes([]);
      break;
    case 'srvSubtypes':
      state.setSrvSubtypes([]);
      break;
    case 'meetingRoom':
      state.setHotMeetingRoom({
        minCount: undefined,
        minAreaM2: undefined,
        minCapTheatre: undefined,
        minCapClassroom: undefined,
      });
      break;
    case 'hotCapacity':
      state.setHotCapacityFilter(chip.value, undefined, undefined);
      break;
    case 'resCapacity':
      state.setResCapacityFilter(chip.value, undefined, undefined);
      break;
    case 'itiLoop':
      state.setItiIsLoop(null);
      break;
    case 'itiDifficulty':
      state.setItiDifficulty(undefined, undefined);
      break;
    case 'itiDistance':
      state.setItiDistance(undefined, undefined);
      break;
    case 'itiDuration':
      state.setItiDuration(undefined, undefined);
      break;
    case 'itiPractices':
      for (const code of state.iti.practicesAny ?? []) {
        useStore.getState().toggleItiPractice(code);
      }
      break;
  }
}
