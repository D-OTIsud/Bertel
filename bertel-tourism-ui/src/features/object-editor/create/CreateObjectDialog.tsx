'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  BedDouble,
  UtensilsCrossed,
  Mountain,
  Route,
  PartyPopper,
  Landmark,
  Store,
  Check,
  Loader2,
  Info,
  ChevronRight,
  Plus,
  type LucideProps,
} from 'lucide-react';
import { getArchetypeMeta, type ArchetypeCode } from '../archetypes';
import { TYPE_COLORS } from '../../../config/type-colors';
import { useObjectSearch } from '../useObjectSearch';
import { assignObjectTaxonomy, createObject } from '../../../services/rpc';
import {
  buildCreateTypeOptions,
  buildCreateTypeTaxonomyLabels,
  validateCreateObjectInput,
  createTypeLabel,
  MAX_OBJECT_NAME_LENGTH,
  type CreateTypeOption,
} from './create-object-options';
import {
  buildCreateAccommodationFamilies,
  findAccommodationNature,
  resolveAccommodationTechnicalType,
} from './accommodation-create-flow';
import { splitDuplicateMatches } from './duplicate-hint';
import { listAccommodationFamilies, listTaxonomyReferences } from '../../../services/explorer-reference';
import {
  accommodationFamilyDescription,
  accommodationNatureDescription,
} from '../../../utils/accommodation-help';
import { strictErrorMessage } from '../../../lib/strict-error-message';
import { listCreationCommunes, type CreationCommune } from '../../../services/commune-reference';
import { useSessionStore } from '../../../store/session-store';
import { sessionQueryScopeKey } from '../../../app/session-query-cache';
import type { CreationOutcome } from './creation-notice';

interface CreateObjectDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called with the new object id once creation succeeds (caller navigates to the editor). */
  onCreated: (id: string, outcome?: CreationOutcome) => void;
  /** Called when the user opens an existing similar fiche from the duplicate hint. */
  onOpenExisting?: (id: string) => void;
}

type ArchetypeVisual = { color: string; Icon: ComponentType<LucideProps> };

/**
 * Pictogramme et teinte de chaque archétype (config/type-colors). La teinte reste sur le
 * pictogramme ; la sélection et « Créer » prennent la couleur de l'organisation.
 */
const ARCHETYPE_VISUAL: Record<ArchetypeCode, ArchetypeVisual> = {
  HEB: { color: TYPE_COLORS.HEB, Icon: BedDouble },
  RES: { color: TYPE_COLORS.RES, Icon: UtensilsCrossed },
  ASC: { color: TYPE_COLORS.ASC, Icon: Mountain },
  ITI: { color: TYPE_COLORS.ITI, Icon: Route },
  FMA: { color: TYPE_COLORS.FMA, Icon: PartyPopper },
  VIS: { color: TYPE_COLORS.VIS, Icon: Landmark },
  SRV: { color: TYPE_COLORS.SRV, Icon: Store },
};

/** Pictogramme d'un code de type brut, via son archétype. */
function TypeMark({ type }: { type: string }) {
  const archetype = getArchetypeMeta(type)?.archetype;
  const { color, Icon } = archetype ? ARCHETYPE_VISUAL[archetype] : { color: '#8a857c', Icon: Store };
  return <Icon aria-hidden className="h-3.5 w-3.5 flex-none" style={{ color }} />;
}

type TooltipPosition = { left: number; top: number };

const TAXONOMY_PREVIEW_LIMIT = 3;

interface InfoTooltipButtonProps {
  ariaLabel: string;
  tooltipId?: string;
  /** Recalcule la position quand le contenu change après un chargement. */
  contentKey?: string;
  children: ReactNode;
}

/** Bouton d'aide compact partagé par les types, familles et natures. */
function InfoTooltipButton({ ariaLabel, tooltipId: explicitTooltipId, contentKey = '', children }: InfoTooltipButtonProps) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [position, setPosition] = useState<TooltipPosition | null>(null);
  const generatedId = useId().replace(/:/g, '');
  const tooltipId = explicitTooltipId ?? `create-info-${generatedId}`;

  useLayoutEffect(() => {
    if (!tooltipOpen) {
      setPosition(null);
      return;
    }

    const updatePosition = () => {
      const anchor = anchorRef.current;
      const tooltip = tooltipRef.current;
      if (!anchor || !tooltip) return;

      const margin = 12;
      const gap = 8;
      const anchorRect = anchor.getBoundingClientRect();
      const tooltipRect = tooltip.getBoundingClientRect();
      const maxLeft = Math.max(margin, window.innerWidth - tooltipRect.width - margin);
      const left = Math.min(
        Math.max(anchorRect.left + (anchorRect.width - tooltipRect.width) / 2, margin),
        maxLeft,
      );
      const below = anchorRect.bottom + gap;
      const above = anchorRect.top - gap - tooltipRect.height;
      const top = below + tooltipRect.height <= window.innerHeight - margin
        ? below
        : Math.max(margin, above);

      setPosition({ left, top });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [contentKey, tooltipOpen]);

  const tooltip = tooltipOpen && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={tooltipRef}
          id={tooltipId}
          role="tooltip"
          className="pointer-events-none fixed z-[1000] w-72 max-w-[calc(100vw-24px)] rounded-lg bg-ink px-3 py-2.5 text-left text-[12px] font-normal leading-[1.4] text-ink-foreground shadow-xl"
          style={{
            left: position?.left ?? 0,
            top: position?.top ?? 0,
            visibility: position ? 'visible' : 'hidden',
          }}
        >
          {children}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-label={ariaLabel}
        aria-describedby={tooltipOpen ? tooltipId : undefined}
        aria-expanded={tooltipOpen}
        onClick={() => setTooltipOpen(true)}
        onMouseEnter={() => setTooltipOpen(true)}
        onMouseLeave={() => setTooltipOpen(false)}
        onFocus={() => setTooltipOpen(true)}
        onBlur={() => setTooltipOpen(false)}
        className="mx-1 grid h-11 w-11 sm:h-8 sm:w-8 flex-none place-items-center rounded-lg text-current transition-colors hover:bg-ink/5"
      >
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
      {tooltip}
    </>
  );
}

interface CreateTypeTileProps {
  option: CreateTypeOption;
  selected: boolean;
  subcategories: string[];
  taxonomyLoading: boolean;
  taxonomyError: boolean;
  onSelect: () => void;
  category: string;
  errorProps: ChoiceErrorProps;
}

type ChoiceErrorProps = { 'aria-invalid'?: boolean; 'aria-describedby'?: string };

/**
 * Type tile with a deliberately compact taxonomy preview. The preview is opened
 * only from the info affordance (not from the whole selection tile) and is
 * portalled to escape the dialog's scrollable region.
 */
function CreateTypeTile({
  option,
  selected,
  subcategories,
  taxonomyLoading,
  taxonomyError,
  onSelect,
  category,
  errorProps,
}: CreateTypeTileProps) {
  const previewKey = `${taxonomyLoading}:${taxonomyError}:${subcategories.join('|')}`;

  return (
    <div
      className={[
        'relative flex items-center rounded-xl border text-[13.5px] font-medium transition-[transform,background-color,border-color,box-shadow,color] duration-150 will-change-transform active:scale-[0.98]',
        'has-[input:focus-visible]:outline has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-ring',
        selected
          ? 'shadow-sm'
          : 'border-line bg-surface text-ink-2 hover:-translate-y-px hover:border-ink-3/40 hover:bg-surface2 hover:text-ink hover:shadow-sm',
      ].join(' ')}
      style={
        selected
          ? {
              borderColor: 'var(--teal)',
              backgroundColor: 'var(--teal-tint)',
              color: 'var(--ink)',
              boxShadow: '0 0 0 3px rgb(var(--theme-primary-rgb) / 0.14)',
            }
          : undefined
      }
    >
      <label className="create-type-choice flex min-w-0 flex-1 cursor-pointer items-center py-2.5 pl-3">
        <input
          type="radio"
          name="create-object-type"
          value={option.code}
          checked={selected}
          onChange={onSelect}
          onFocus={(event) => {
            // Le navigateur ne révèle normalement que le pixel du radio masqué.
            const input = event.currentTarget;
            // Après la sélection, la coche peut renvoyer le libellé à la ligne.
            requestAnimationFrame(() => {
              if (input.matches(':focus-visible')) input.parentElement?.scrollIntoView?.({ block: 'nearest' });
            });
          }}
          aria-label={option.label}
          data-type-choice={category}
          {...errorProps}
          className="sr-only"
        />
        <span className="min-w-0 leading-5">{option.label}</span>
        {selected ? (
          <Check className="ml-auto h-4 w-4 flex-none text-teal" strokeWidth={3} />
        ) : null}
      </label>
      <InfoTooltipButton
        ariaLabel={`Voir des exemples de sous-catégories pour ${option.label}`}
        tooltipId={`create-type-${option.code}-tooltip`}
        contentKey={previewKey}
      >
          <span className="block text-[12px] font-semibold">
            {subcategories.length > 0
              ? `${subcategories.length} sous-catégorie${subcategories.length > 1 ? 's' : ''} disponible${subcategories.length > 1 ? 's' : ''}`
              : 'Sous-catégories disponibles'}
          </span>
          {taxonomyLoading ? (
            <span className="mt-1 block">Chargement du catalogue…</span>
          ) : taxonomyError ? (
            <span className="mt-1 block">Catalogue momentanément indisponible.</span>
          ) : subcategories.length > 0 ? (
            <p className="mt-1">
              Ex. {subcategories.slice(0, TAXONOMY_PREVIEW_LIMIT).join(', ')}
              {subcategories.length > TAXONOMY_PREVIEW_LIMIT ? (
                <span className="ml-1 whitespace-nowrap">
                  +{subcategories.length - TAXONOMY_PREVIEW_LIMIT} autres
                </span>
              ) : null}
            </p>
          ) : (
            <span className="mt-1 block">Aucune sous-catégorie active.</span>
          )}
      </InfoTooltipButton>
    </div>
  );
}

// Each list owns its request. Resolving or retrying one cannot cancel the other.
function useCreationCatalog<T>(load: () => Promise<T[]>) {
  const [items, setItems] = useState<T[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    // React can batch A → B → A into one render. Retire only outstanding
    // requests and offer a retry without discarding the user's existing choice.
    const unsubscribe = useSessionStore.subscribe((next, previous) => {
      if (!next.canCreateObjects || next.authAuthority?.epoch !== previous.authAuthority?.epoch
        || sessionQueryScopeKey(next) !== sessionQueryScopeKey(previous)) {
        fail();
      }
    });
    function stop() {
      active = false;
      unsubscribe();
    }
    function fail() {
      if (!active) return;
      stop();
      setFailed(true);
    }
    load().then((rows) => {
      if (!active) return;
      stop();
      setItems(rows);
    }, fail);
    return stop;
  }, [load, attempt]);
  function retry() {
    setFailed(false);
    setAttempt((value) => value + 1);
  }
  return { items, failed, retry };
}

const COMPACT_QUERY = '(max-width: 639px)';

/** Below 640px the type comes first (compact selects), then name and place; wider screens keep one page. */
function useCompactLayout() {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.(COMPACT_QUERY)?.matches));
  useEffect(() => {
    const query = window.matchMedia?.(COMPACT_QUERY);
    if (!query) return;
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return compact;
}

const COMPACT_SELECT = 'h-11 w-full rounded-xl border border-input bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-ink-3 focus:ring-2 focus:ring-lineStrong';

/**
 * Object-creation dialog: name and locate the fiche, pick a type, then create the
 * object and its INSEE-backed main location atomically through the live RPC. As the name is
 * typed, existing fiches with a close name are surfaced (type + location) so an
 * accidental duplicate is caught early; a same name elsewhere stays legitimate.
 */
export function CreateObjectDialog(props: CreateObjectDialogProps) {
  const session = useSessionStore((state) => state.canCreateObjects
    ? sessionQueryScopeKey(state) : null);
  // A new dialog session must never reuse pending results or choices from another identity.
  return props.open && session ? <CreateObjectForm key={session} {...props} /> : null;
}

function CreateObjectForm({ open, onClose, onCreated, onOpenExisting }: CreateObjectDialogProps) {
  const groups = useMemo(() => buildCreateTypeOptions(), []);
  const [type, setType] = useState('');
  const [name, setName] = useState('');
  const [postcode, setPostcode] = useState('');
  const [communeCode, setCommuneCode] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [postcodeEditing, setPostcodeEditing] = useState(false);
  const [communes, setCommunes] = useState<CreationCommune[] | null>(null);
  const [communesError, setCommunesError] = useState(false);
  const [communesRetry, setCommunesRetry] = useState(0);
  const nameRef = useRef<HTMLInputElement>(null);
  const postcodeRef = useRef<HTMLInputElement>(null);
  const communeRef = useRef<HTMLSelectElement>(null);
  const typeAreaRef = useRef<HTMLDivElement>(null);
  const communesRetryRef = useRef<HTMLButtonElement>(null);
  const compact = useCompactLayout();
  // Audit 3.3 : sur téléphone, deux étapes. Les champs restent montés, seul l'affichage change.
  const [step, setStep] = useState<'type' | 'details'>('type');
  const [typeAttempted, setTypeAttempted] = useState(false);
  const showType = !compact || step === 'type';
  const showDetails = !compact || step === 'details';
  const [pickedCategory, setPickedCategory] = useState('');
  const creationInFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  // The server message sits at the end of the scroll area: bring its beginning into view.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: 'start' });
  }, [error]);
  const sessionGeneration = useRef(0);
  useLayoutEffect(() => {
    // A logout and re-login can be batched in one render, including for the same user.
    const unsubscribe = useSessionStore.subscribe((next, previous) => {
      if (!next.canCreateObjects || next.authAuthority?.epoch !== previous.authAuthority?.epoch
        || sessionQueryScopeKey(next) !== sessionQueryScopeKey(previous)) {
        sessionGeneration.current++;
      }
    });
    return () => { sessionGeneration.current++; unsubscribe(); };
  }, []);
  const [justCreated, setJustCreated] = useState(false);
  const { items: taxonomies, failed: taxonomyError, retry: retryTaxonomies } = useCreationCatalog(listTaxonomyReferences);
  const { items: accommodationFamilyRefs, failed: familiesError, retry: retryFamilies } = useCreationCatalog(listAccommodationFamilies);
  /** §201 — parcours hébergement : famille ouverte + nature (ou sous-type) retenue. */
  const [guided, setGuided] = useState(false);
  const [familyCode, setFamilyCode] = useState<string | null>(null);
  const [natureSelection, setNatureSelection] = useState<{ domain: string; code: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCommunes(null);
    setCommunesError(false);
    listCreationCommunes()
      .then((items) => { if (!cancelled) setCommunes(items); })
      .catch(() => { if (!cancelled) setCommunesError(true); });
    return () => { cancelled = true; };
  }, [open, communesRetry]);

  const matchingCommunes = (communes ?? []).filter((commune) => commune.postcodes.includes(postcode.trim()));
  const selectedCommune = matchingCommunes.find((commune) => commune.code === communeCode);
  useEffect(() => {
    // A late catalogue response also resolves a postal code entered while loading.
    if (!communes) return;
    const candidates = communes.filter((commune) => commune.postcodes.includes(postcode.trim()));
    setCommuneCode((current) => candidates.length === 1 ? candidates[0].code
      : candidates.some((commune) => commune.code === current) ? current : '');
  }, [communes, postcode]);

  const accommodationFamilies = useMemo(
    () => (taxonomies ? buildCreateAccommodationFamilies(taxonomies, accommodationFamilyRefs ?? []) : []),
    [taxonomies, accommodationFamilyRefs],
  );
  const openFamily = accommodationFamilies.find((family) => family.code === familyCode) ?? null;
  const selectedNature = findAccommodationNature(accommodationFamilies, natureSelection);
  // Le type technique n'est JAMAIS saisi : il se déduit du domaine de la nature.
  const guidedType = guided ? resolveAccommodationTechnicalType(accommodationFamilies, natureSelection) : null;
  const effectiveType = guided ? (guidedType ?? '') : type;

  const subcategoriesByType = useMemo(() => {
    const result: Record<string, string[]> = {};
    if (!taxonomies) return result;
    for (const group of groups) {
      for (const option of group.types) {
        result[option.code] = buildCreateTypeTaxonomyLabels(taxonomies, option.code);
      }
    }
    return result;
  }, [groups, taxonomies]);

  const validation = validateCreateObjectInput({ type: effectiveType, name });
  // Chantier 2026-08-28 n°4, lot B — `validation.errors` n'était JAMAIS lu : les trois messages
  // français de `create-object-options.ts` étaient du code mort, et l'agent voyait un bouton
  // grisé sans savoir quel champ manquait. On les rend, mais pas trop tôt : AUCUN champ
  // n'est reproché avant une tentative de création, même après l'avoir quitté.
  const nameError = submitted ? validation.errors.name : undefined;
  const typeError = submitted || typeAttempted ? validation.errors.type : undefined;
  const postcodeIssue = !postcode.trim() ? 'Le code postal est obligatoire.'
    : !/^\d{5}$/.test(postcode.trim()) ? 'Saisissez un code postal à 5 chiffres.'
      : communes && matchingCommunes.length === 0 ? 'Aucune commune disponible pour ce code postal.' : undefined;
  const communeIssue = communes && !selectedCommune ? 'Choisissez une commune correspondant au code postal.' : undefined;
  // After an attempt, typing again hides only the postcode reproach until blur or resubmit.
  const postcodeError = submitted && !postcodeEditing ? postcodeIssue : undefined;
  const communeError = submitted ? communeIssue : undefined;
  const selectedArchetype = groups.find((g) => g.types.some((t) => t.code === effectiveType))?.archetype ?? null;

  const { results: similar, loading: searching, error: searchError, retry: retrySearch } = useObjectSearch(name, { debounceMs: 300, limit: 6 });
  const matches = splitDuplicateMatches(name, similar);
  const showMatches = name.trim().length >= 2 && matches.length > 0;

  function reset() {
    setType('');
    setName('');
    setPostcode('');
    setCommuneCode('');
    setSubmitted(false);
    setPostcodeEditing(false);
    setStep('type');
    setTypeAttempted(false);
    creationInFlight.current = false;
    setError(null);
    setJustCreated(false);
    setBusy(false);
    setGuided(false);
    setFamilyCode(null);
    setNatureSelection(null);
    setPickedCategory('');
  }

  const category: string = guided ? 'HEB' : selectedArchetype ?? pickedCategory;

  function selectCategory(code: string) {
    selectPlainType('');
    setPickedCategory(code);
  }

  function selectFamily(code: string) {
    setGuided(true);
    setType('');
    setFamilyCode(code);
    setNatureSelection(null);
    setPickedCategory('HEB');
  }

  /** Control answering the missing choice; a retry only counts for accommodation. */
  function typeTarget(): HTMLElement | null {
    const find = (selector: string) => typeAreaRef.current?.querySelector<HTMLElement>(selector) ?? null;
    const needed = (category === 'HEB' ? find('[data-catalog-retry]') : null)
      ?? (guided ? find('[data-nature-choice]') : null);
    if (needed) return needed;
    if (compact) return find('[data-type-select]:not(:disabled)') ?? find('[data-category-select]');
    return (category ? find(`[data-type-choice="${category}"]`) : null) ?? find('[data-type-choice]');
  }

  const typeSelectDisabled = !category || (category === 'HEB' && accommodationFamilies.length === 0);
  const typeErrorProps: ChoiceErrorProps = typeError
    ? { 'aria-invalid': true, 'aria-describedby': 'create-object-type-error' }
    : {};
  const choiceError: ChoiceErrorProps = guided ? {} : typeErrorProps;
  const natureError: ChoiceErrorProps = guided ? typeErrorProps : {};
  const typeErrorMessage = typeError ? (
    <p id="create-object-type-error" role="alert" className="mt-1.5 text-[12px] font-semibold text-red-600">
      {typeError}
    </p>
  ) : null;
  // Business help under the compact selects, the counterpart of the desktop tooltips.
  const plainExamples = subcategoriesByType[type] ?? [];
  const compactHelp = guided
    ? (openFamily ? accommodationFamilyDescription(openFamily.code) ?? openFamily.description : null)
    : !type ? null
      : taxonomyError ? 'Catalogue momentanément indisponible.'
        : !taxonomies ? 'Chargement du catalogue…'
          : plainExamples.length > 0 ? `Ex. ${plainExamples.slice(0, TAXONOMY_PREVIEW_LIMIT).join(', ')}` : 'Aucune sous-catégorie active.';

  /** Choisir un type hors hébergement quitte le parcours guidé — jamais d'état mixte. */
  function selectPlainType(code: string) {
    setGuided(false);
    setFamilyCode(null);
    setNatureSelection(null);
    setType(code);
  }

  function handleClose() {
    if (busy) return;
    reset();
    onClose();
  }

  function handleOpenExisting(id: string) {
    if (busy) return;
    reset();
    onOpenExisting?.(id);
  }

  /** Étape 1 (téléphone) : seul le type est vérifié, puis le nom reçoit le focus. */
  function goToDetails() {
    setTypeAttempted(Boolean(validation.errors.type));
    if (!validation.errors.type) setStep('details');
    requestAnimationFrame(() => (validation.errors.type ? typeTarget() : nameRef.current)?.focus());
  }

  function goBack() {
    setStep('type');
    requestAnimationFrame(() => {
      const area = typeAreaRef.current;
      (area?.querySelector<HTMLElement>('[data-type-select]:not(:disabled)') ?? area?.querySelector<HTMLElement>('[data-category-select]'))?.focus();
    });
  }

  async function handleCreate() {
    if (creationInFlight.current || busy) return;
    setSubmitted(true);
    setPostcodeEditing(false);
    if (!validation.ok || postcodeIssue || communeIssue || !selectedCommune || !communes) {
      const invalid = () => validation.errors.name ? nameRef.current
        : postcodeIssue ? postcodeRef.current
          : communesError ? communesRetryRef.current
            : communeIssue || !communes || !selectedCommune ? communeRef.current : typeTarget();
      // Seul le type manque (changement de largeur) : revenir à son étape pour le montrer.
      if (compact && !validation.errors.name && !postcodeIssue && !communeIssue && selectedCommune && communes) setStep('type');
      // Let React mount the associated error before moving screen-reader focus.
      requestAnimationFrame(() => invalid()?.focus());
      return;
    }
    creationInFlight.current = true;
    const generation = sessionGeneration.current;
    setBusy(true);
    setError(null);
    const pendingNature = guided ? natureSelection : null;
    let id: string;
    try {
      id = await createObject({ type: effectiveType, name: name.trim(), city: selectedCommune.name, postcode: postcode.trim() });
    } catch (err) {
      if (generation !== sessionGeneration.current) {
        reset();
        return;
      }
      setError(strictErrorMessage(err, 'Création impossible pour le moment.'));
      setBusy(false);
      creationInFlight.current = false;
      return;
    }

    // La fiche EXISTE désormais. Un échec d'affectation de la nature ne doit pas
    // être présenté comme un échec de création — ce serait pousser l'agent à
    // recommencer et à créer un doublon.
    let outcome: CreationOutcome | undefined;
    if (pendingNature) {
      try {
        await assignObjectTaxonomy({ objectId: id, domain: pendingNature.domain, code: pendingNature.code });
      } catch {
        outcome = 'nature-unconfirmed';
      }
    }

    // Batched permission loss and restoration can leave this form mounted.
    // Release both locks once settled, without forwarding a stale outcome.
    reset();
    if (generation !== sessionGeneration.current) return;
    setJustCreated(true);
    if (outcome) onCreated(id, outcome);
    else onCreated(id);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) handleClose(); }}>
      <DialogContent showClose={!busy} overlayClassName="bg-[var(--modal-backdrop)]" className="flex max-h-[calc(100dvh-2rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 space-y-1 border-b border-line/70 py-3 pl-4 pr-14 text-left sm:py-5 sm:pl-6">
          <DialogDescription aria-live="polite" className="text-[12px] font-semibold text-teal">
            {compact ? `Étape ${step === 'type' ? 1 : 2} sur 2 · ` : ''}Tous les champs sont obligatoires
          </DialogDescription>
          <DialogTitle className="font-display text-[19px] font-bold tracking-tight text-ink">
            Créer une fiche
          </DialogTitle>
        </DialogHeader>

        <form method="post" noValidate aria-label="Créer une fiche" className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => {
          event.preventDefault();
          if (compact && step === 'type') goToDetails();
          else void handleCreate();
        }}>

        {/* Single scroll area for every field; header and actions stay outside it. */}
        <div data-create-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {/* 1 · Name and place (second step on phones) */}
        <div hidden={!showDetails} className={['px-4 pt-4 sm:px-6', compact ? 'pb-4' : ''].join(' ')}>
          <label htmlFor="create-object-name" className="mb-1.5 block text-[13px] font-semibold text-ink">
            Nom de la fiche
          </label>
          <input
            id="create-object-name"
            name="name"
            ref={nameRef}
            type="text"
            required
            value={name}
            maxLength={MAX_OBJECT_NAME_LENGTH}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? 'create-object-name-error' : undefined}
            placeholder="ex. Hôtel des Cimes"
            autoComplete="off"
            autoFocus
            className={
              'h-11 w-full rounded-xl border bg-surface px-3.5 text-[14px] text-ink outline-none transition-shadow focus:ring-2 focus:ring-lineStrong ' +
              (nameError ? 'border-red-500 focus:border-red-500' : 'border-input focus:border-ink-3')
            }
          />
          {nameError ? (
            <p id="create-object-name-error" role="alert" className="mt-1.5 text-[12px] font-semibold text-red-600">
              {nameError}
            </p>
          ) : null}

          {showMatches ? (
            <details
              className="mt-2.5 overflow-hidden rounded-xl border"
              style={{ borderColor: '#ecd9ad', backgroundColor: '#fdf7ea' }}
            >
              <summary className="min-h-11 cursor-pointer px-3 py-3 text-[12.5px] font-semibold text-warn-ink [overflow-wrap:anywhere]">
                {matches.length} fiche{matches.length > 1 ? 's' : ''} au nom proche · {matches[0].name}
              </summary>
              <p className="px-3 pb-1 text-[12px] text-warn-ink">même nom ailleurs = OK</p>
              <ul className="px-1.5 pb-1.5">
                {matches.map((match) => (
                  <li key={match.id}>
                    <button
                      type="button"
                      onClick={() => handleOpenExisting(match.id)}
                      className="group/dup flex min-h-11 w-full flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/70"
                    >
                      <TypeMark type={match.type} />
                      <span className="flex-none text-[12px] font-medium text-warn-ink">
                        {createTypeLabel(match.type)}
                      </span>
                      <span className="min-w-0 text-[13px] font-medium text-warn-ink [overflow-wrap:anywhere]">{match.name}</span>
                      {match.exact ? (
                        <span
                          className="flex-none rounded-md px-1.5 py-0.5 text-[12px] font-bold uppercase tracking-wide"
                          style={{ backgroundColor: '#f1e0ad', color: '#7a5e12' }}
                        >
                          identique
                        </span>
                      ) : null}
                      {match.city ? (
                        <span className="ml-auto min-w-0 text-[12px] text-warn-ink [overflow-wrap:anywhere]">{match.city}</span>
                      ) : null}
                      <ChevronRight className="h-3.5 w-3.5 flex-none text-warn-ink transition-transform group-hover/dup:translate-x-0.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ) : searching && name.trim().length >= 2 ? (
            <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-3">
              <Loader2 className="h-3 w-3 animate-spin" /> Vérification des fiches existantes…
            </p>
          ) : searchError ? (
            <p className="mt-2 text-sm text-ink-3" role="status">
              Vérification des fiches indisponible.{' '}
              <button type="button" className="font-semibold text-teal underline" onClick={retrySearch}>Réessayer</button>
            </p>
          ) : null}

          <div className="mt-3 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="create-object-postcode" className="mb-1.5 block text-[13px] font-semibold text-ink">Code postal</label>
              <input
                id="create-object-postcode"
                name="postcode"
                ref={postcodeRef}
                type="text"
                inputMode="numeric"
                autoComplete="postal-code"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                pattern="[0-9]{5}"
                maxLength={5}
                required
                value={postcode}
                onChange={(event) => { setPostcode(event.target.value); setPostcodeEditing(true); }}
                onBlur={() => setPostcodeEditing(false)}
                aria-invalid={Boolean(postcodeError)}
                aria-describedby={postcodeError ? 'create-object-postcode-error' : undefined}
                className={'h-11 w-full rounded-xl border bg-surface px-3.5 text-[14px] text-ink outline-none transition-shadow focus:ring-2 focus:ring-lineStrong ' + (postcodeError ? 'border-red-500 focus:border-red-500' : 'border-input focus:border-ink-3')}
              />
              {postcodeError ? <p id="create-object-postcode-error" className="mt-1.5 text-[12px] font-semibold text-red-600">{postcodeError}</p> : null}
            </div>
            <div>
              <label htmlFor="create-object-commune" className="mb-1.5 block text-[13px] font-semibold text-ink">Commune</label>
              <select
                id="create-object-commune"
                name="commune"
                ref={communeRef}
                required
                autoComplete="address-level2"
                value={communeCode}
                onChange={(event) => setCommuneCode(event.target.value)}
                aria-invalid={Boolean(communeError)}
                aria-describedby={communeError ? 'create-object-commune-error' : undefined}
                aria-busy={communes === null && !communesError}
                style={{ paddingBlock: 0, lineHeight: '20px' }}
                className={'h-11 w-full rounded-xl border bg-surface px-3.5 text-[14px] text-ink outline-none transition-shadow focus:ring-2 focus:ring-lineStrong ' + (communeError ? 'border-red-500 focus:border-red-500' : 'border-input focus:border-ink-3')}
              >
                <option value="">{communes === null && !communesError ? 'Chargement…' : 'Choisir la commune'}</option>
                {matchingCommunes.map((commune) => <option key={commune.code} value={commune.code}>{commune.name}</option>)}
              </select>
              {communeError ? <p id="create-object-commune-error" className="mt-1.5 text-[12px] font-semibold text-red-600">{communeError}</p> : null}
            </div>
          </div>
          <p aria-live="polite" className="sr-only">{postcodeError || communeError ? `Erreur : ${postcodeError || communeError}` : ''}</p>
          {communesError ? (
            <p role="alert" className="mt-2 text-[12px] text-red-600">
              Impossible de charger les communes.{' '}
              <button ref={communesRetryRef} type="button" className="min-h-11 font-semibold underline underline-offset-2" onClick={() => setCommunesRetry((value) => value + 1)}>Réessayer</button>
            </p>
          ) : communes?.length === 0 ? (
            <p role="status" className="mt-2 text-[12px] text-ink-3">Aucune commune disponible. Contactez votre administrateur.</p>
          ) : communes === null ? (
            <p role="status" className="mt-2 text-[12px] text-ink-3">Chargement du référentiel des communes…</p>
          ) : null}

        </div>

        {/* 2 · Type — selects below 640px (first step), tiles above. Both drive the same state. */}
        <div ref={typeAreaRef} hidden={!showType}>
          {compact ? (
            <div className="space-y-3 px-4 pt-3">
              <div>
                <label htmlFor="create-object-category" className="mb-1.5 block text-[13px] font-semibold text-ink">Catégorie</label>
                <select
                  id="create-object-category"
                  data-category-select
                  required
                  value={category}
                  onChange={(event) => selectCategory(event.target.value)}
                  aria-invalid={Boolean(typeError && !category)}
                  aria-describedby={typeError && (!category || typeSelectDisabled) ? 'create-object-type-error' : undefined}
                  style={{ paddingBlock: 0, lineHeight: '20px' }}
                  className={COMPACT_SELECT + (typeError && !category ? ' border-red-500' : '')}
                >
                  <option value="">Choisir une catégorie…</option>
                  {groups.map((group) => <option key={group.archetype} value={group.archetype}>{group.codeName}</option>)}
                </select>
                {!category ? typeErrorMessage : null}
              </div>
              <div>
                <label htmlFor="create-object-type" className="mb-1.5 block text-[13px] font-semibold text-ink">Type de fiche</label>
                <select
                  id="create-object-type"
                  data-type-select
                  required
                  disabled={typeSelectDisabled}
                  value={category === 'HEB' ? (guided ? familyCode ?? '' : '') : type}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (category !== 'HEB') {
                      // Keep the category when the type goes back to the empty choice.
                      setPickedCategory(category);
                      selectPlainType(value);
                    } else if (value) selectFamily(value);
                    else selectCategory('HEB');
                  }}
                  aria-invalid={Boolean(typeError && category && !guided)}
                  aria-describedby={typeError && category && !guided ? 'create-object-type-error' : undefined}
                  aria-busy={category === 'HEB' && ((taxonomies === null && !taxonomyError) || (accommodationFamilyRefs === null && !familiesError))}
                  style={{ paddingBlock: 0, lineHeight: '20px' }}
                  className={COMPACT_SELECT + ' disabled:opacity-60' + (typeError && category && !guided ? ' border-red-500' : '')}
                >
                  <option value="">Choisir un type…</option>
                  {category === 'HEB'
                    ? accommodationFamilies.map((family) => <option key={family.code} value={family.code}>{family.name}</option>)
                    : groups.find((group) => group.archetype === category)?.types
                      .map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
                </select>
                {category && !(guided && openFamily) ? typeErrorMessage : null}
                {compactHelp ? <p className="mt-1.5 break-words text-[12px] text-ink-3">{compactHelp}</p> : null}
                {guided && openFamily ? typeErrorMessage : null}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-6 pt-4">
              <p className="text-[13px] font-semibold text-ink">Catégorie de fiche</p>
              {typeErrorMessage}
            </div>
          )}
          <div className={compact ? 'px-4 pb-4 pt-2' : 'space-y-5 px-6 pb-6 pt-2.5'}>
            {groups.filter((group) => !compact || (group.archetype === 'HEB' && category === 'HEB')).map((group) => {
              const v = ARCHETYPE_VISUAL[group.archetype];
              const Icon = v.Icon;
              return (
                <section key={group.archetype}>
                  <div className={compact ? 'hidden' : 'mb-2.5 flex items-center gap-2.5'}>
                    <span
                      className="grid h-7 w-7 flex-none place-items-center rounded-lg"
                      style={{ backgroundColor: `color-mix(in srgb, ${v.color} 12%, white)`, color: v.color }}
                    >
                      <Icon className="h-[15px] w-[15px]" strokeWidth={2.25} />
                    </span>
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                      <h3 className="text-[13.5px] font-semibold tracking-tight text-ink">{group.codeName}</h3>
                      {group.archetype !== 'HEB' ? (
                        <span className="truncate text-[12px] text-ink-3">{group.family}</span>
                      ) : null}
                    </div>
                  </div>

                  {/* §201 — les cinq familles métier sont les choix de premier
                      niveau. Aucune étape générique « Hébergement » ni aucun code
                      HOT/HLO/RVA/CAMP/HPA n'est présenté à l'agent. */}
                  {group.archetype === 'HEB' ? (
                    <div className="space-y-2.5">
                      {familiesError && (
                        <p role="alert" className="text-[12.5px] text-ink-2">
                          Libellés des familles indisponibles.{' '}
                          <button type="button" className="min-h-11 font-semibold underline underline-offset-2" onClick={retryFamilies}
                            aria-label="Réessayer le chargement des familles">Réessayer</button>
                        </p>
                      )}
                      {taxonomyError ? (
                        <p role="alert" className="text-[12.5px] text-ink-2">
                          Natures d’hébergement indisponibles.{' '}
                          <button type="button" data-catalog-retry className="min-h-11 font-semibold underline underline-offset-2" onClick={retryTaxonomies}
                            aria-label="Réessayer le chargement des natures">Réessayer</button>
                        </p>
                      ) : !taxonomies ? (
                        <p className="text-[12.5px] text-ink-3">Chargement des familles d&apos;hébergement…</p>
                      ) : accommodationFamilies.length === 0 ? (
                        <p className="text-[12.5px] text-ink-3">Aucune nature d’hébergement disponible.</p>
                      ) : compact ? null : (
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Familles d'hébergement"
                          aria-busy={accommodationFamilyRefs === null && !familiesError}>
                          {accommodationFamilies.map((family) => {
                            const selected = guided && familyCode === family.code;
                            const explanation = accommodationFamilyDescription(family.code) ?? family.description;
                            return (
                              <div
                                key={family.code}
                                className={[
                                  'flex min-h-10 items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[13.5px] font-medium transition',
                                  selected
                                    ? 'shadow-sm'
                                    : 'border-line bg-surface text-ink-2 hover:-translate-y-px hover:border-ink-3/40 hover:bg-surface2 hover:text-ink',
                                ].join(' ')}
                                style={selected ? { borderColor: 'var(--teal)', backgroundColor: 'var(--teal-tint)', color: 'var(--ink)' } : undefined}
                              >
                                <button
                                  type="button"
                                  onClick={() => selectFamily(family.code)}
                                  data-type-choice="HEB"
                                  {...choiceError}
                                  aria-pressed={selected}
                                  className="flex min-w-0 flex-1 items-center self-stretch text-left"
                                >
                                  <span className="min-w-0 flex-1">{family.name}</span>
                                  {selected ? <Check className="h-4 w-4 flex-none text-teal" strokeWidth={3} /> : null}
                                </button>
                                {explanation ? (
                                  <InfoTooltipButton ariaLabel={`Comprendre la famille ${family.name}`} contentKey={explanation}>
                                    <span className="block text-[12px] font-semibold">{family.name}</span>
                                    <p className="mt-1">{explanation}</p>
                                  </InfoTooltipButton>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {openFamily ? (
                        <div className="space-y-2 rounded-xl border border-line bg-surface2/60 p-3">
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2" role="group" aria-label={`Choix dans ${openFamily.name}`}>
                            {openFamily.natures.map((nature) => {
                              const natureSelected = natureSelection?.domain === nature.domain
                                && natureSelection?.code === nature.code;
                              const childSelected = nature.children
                                .some((child) => natureSelection?.domain === child.domain && natureSelection?.code === child.code);
                              const explanation = accommodationNatureDescription(nature.domain, nature.code);
                              return (
                                <div key={`${nature.domain}:${nature.code}`} className="min-w-0">
                                  <div className={[
                                    'flex w-full items-center rounded-lg border text-[13px] transition',
                                    natureSelected || childSelected
                                      ? 'border-ink-3 bg-surface text-ink'
                                      : 'border-line bg-surface text-ink-2 hover:border-ink-3/40 hover:text-ink',
                                  ].join(' ')}>
                                    <button
                                      type="button"
                                      onClick={() => setNatureSelection({ domain: nature.domain, code: nature.code })}
                                      data-nature-choice
                                      {...natureError}
                                      aria-pressed={natureSelected}
                                      className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left"
                                    >
                                      <span className="min-w-0 flex-1 font-medium">{nature.name}</span>
                                      {natureSelected ? <Check className="h-3.5 w-3.5 flex-none" strokeWidth={3} /> : null}
                                    </button>
                                    {explanation ? (
                                      <InfoTooltipButton ariaLabel={`Comprendre ${nature.name}`} contentKey={explanation}>
                                        <span className="block text-[12px] font-semibold">{nature.name}</span>
                                        <p className="mt-1">{explanation}</p>
                                      </InfoTooltipButton>
                                    ) : null}
                                  </div>
                                  {nature.children.length > 0 && (natureSelected || childSelected) ? (
                                    <div className="ml-3 mt-1.5 space-y-1 border-l border-line pl-3">
                                      {nature.children.map((child) => {
                                        const active = natureSelection?.domain === child.domain
                                          && natureSelection?.code === child.code;
                                        const childExplanation = accommodationNatureDescription(child.domain, child.code);
                                        return (
                                          <div
                                            key={`${child.domain}:${child.code}`}
                                            className={[
                                              'flex w-full items-center rounded-lg border text-[12.5px] transition',
                                              active
                                                ? 'border-ink-3 bg-surface text-ink'
                                                : 'border-line bg-surface text-ink-2 hover:border-ink-3/40 hover:text-ink',
                                            ].join(' ')}
                                          >
                                            <button
                                              type="button"
                                              onClick={() => setNatureSelection({ domain: child.domain, code: child.code })}
                                              aria-pressed={active}
                                              className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left"
                                            >
                                              <span className="min-w-0 flex-1 font-medium">{child.name}</span>
                                              {active ? <Check className="h-3.5 w-3.5 flex-none" strokeWidth={3} /> : null}
                                            </button>
                                            {childExplanation ? (
                                              <InfoTooltipButton ariaLabel={`Comprendre ${child.name}`} contentKey={childExplanation}>
                                                <span className="block text-[12px] font-semibold">{child.name}</span>
                                                <p className="mt-1">{childExplanation}</p>
                                              </InfoTooltipButton>
                                            ) : null}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                          {selectedNature ? (
                            <span className="sr-only" aria-live="polite">
                              Catégorie sélectionnée.
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={group.codeName} {...choiceError}>
                      {group.types.map((option) => (
                        <CreateTypeTile
                          key={option.code}
                          option={option}
                          selected={!guided && type === option.code}
                          subcategories={subcategoriesByType[option.code] ?? []}
                          taxonomyLoading={!taxonomies && !taxonomyError}
                          taxonomyError={taxonomyError}
                          onSelect={() => selectPlainType(option.code)}
                          category={group.archetype}
                          errorProps={choiceError}
                        />
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
        {/* Server error scrolls with the fields, so a long message never pushes the actions away. */}
        {error ? (
          <div className="px-4 pb-4 sm:px-6">
            <p
              ref={errorRef}
              role="alert"
              className="rounded-xl border px-3.5 py-2.5 text-[13px] [overflow-wrap:anywhere]"
              style={{ borderColor: '#e6b8b0', backgroundColor: '#fbf1ef', color: '#9a3b2a' }}
            >
              {error}
            </p>
          </div>
        ) : null}
        </div>

        {/* 3 · Footer */}
        <div className="shrink-0 border-t border-line/70 px-4 py-3 sm:px-6 sm:pb-6 sm:pt-4">
          <div className="flex items-center justify-end gap-2.5">
            <button
              key={compact && step === 'details' ? 'back' : 'cancel'}
              type="button"
              onClick={compact && step === 'details' ? goBack : handleClose}
              disabled={busy}
              className="h-11 flex-none rounded-xl px-3 text-[13.5px] font-semibold text-teal transition-colors hover:bg-surface2 disabled:opacity-50 sm:border sm:border-line sm:bg-surface sm:px-4 sm:text-ink-2 sm:hover:text-ink"
            >
              {compact && step === 'details' ? 'Retour' : 'Annuler'}
            </button>
            <button
              key={compact && step === 'type' ? 'next' : 'create'}
              type="submit"
              disabled={busy}
              className="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap sm:flex-none rounded-xl bg-teal px-2 sm:px-5 text-[13.5px] font-semibold text-white shadow-sm transition-[transform,box-shadow,background-color,color] duration-150 hover:-translate-y-px hover:shadow-md active:scale-[0.98] active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {compact && step === 'type' ? (
                <>Continuer<ChevronRight className="h-4 w-4" aria-hidden /></>
              ) : (
                <>
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : justCreated ? (
                    <Check className="h-4 w-4 motion-pop" aria-hidden />
                  ) : (
                    <Plus className="h-4 w-4" aria-hidden />
                  )}
                  {busy ? 'Création…' : justCreated ? 'Créée' : 'Créer la fiche'}
                </>
              )}
            </button>
          </div>
        </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
