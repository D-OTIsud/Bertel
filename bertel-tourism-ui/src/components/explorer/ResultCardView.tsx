'use client';

import type { ComponentType } from 'react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Accessibility, Award, BadgeCheck, Leaf, MapPin, Star } from 'lucide-react';
import type { ExplorerTagFilter, ObjectCard } from '../../types/domain';
import { tagChipStyle } from '../../utils/explorer-card';
import { cardClassementRating, cardLabelLogos, cardTypeDisplay } from '../../utils/explorer-card-display';
import type { ClassementUnit } from '../../utils/explorer-card-display';
import { CLASSEMENT_ICON } from './classement-icons';
import { defaultMarkerStyles, markerIconCatalog } from '../../config/map-markers';
import { normalizeExplorerObjectType } from '../../utils/facets';
import { remplissageDetail, remplissageTone } from '../../utils/remplissage';
import { cn } from '@/lib/utils';
import { PhotoVariantImage } from '@/components/common/PhotoVariantImage';

/** Pictos lucide des pastilles-logo de label (impl. 3.1, primitives Phase 1). */
const LABEL_LOGO_ICON: Record<string, ComponentType<{ 'aria-hidden'?: boolean }>> = {
  'lbl-clef-verte': Leaf,
  'lbl-ecolabel': Leaf,
  'lbl-th': Accessibility,
  'lbl-qualite': BadgeCheck,
  'lbl-excellence': Award,
};

/** Libellé FR (singulier, pluriel) de la cocarde par unité de classement. */
const RATING_UNIT_LABEL: Record<ClassementUnit, readonly [string, string]> = {
  etoile: ['étoile', 'étoiles'],
  epi: ['épi', 'épis'],
  cle: ['clé', 'clés'],
};

/**
 * §204 — pastille « N manquants » de la liste de travail (éditeurs seulement :
 * le RPC n'émet `missing_essentials` qu'à eux).
 *
 * L'ABSENCE du champ ne signifie PAS « fiche complète » — elle signifie
 * « appelant non éditeur » ou « champ non demandé ». Une fiche complète porte un
 * tableau VIDE. On ne rend donc rien dans les deux cas, mais surtout jamais un
 * signal positif sur une absence.
 */
function RemplissagePastille({ missing }: { missing?: string[] }) {
  if (!missing) return null;
  const tone = remplissageTone(missing.length);
  if (!tone) return null;
  return (
    <span
      data-testid="remplissage-pastille"
      className={cn('badge shrink-0', {
        'badge--muted': tone === 'neutral',
        'badge--warn': tone === 'warning',
        'badge--danger': tone === 'danger',
      })}
      title={remplissageDetail(missing)}
    >
      {missing.length} manquant{missing.length > 1 ? 's' : ''}
    </span>
  );
}

/**
 * Cocarde de classement « à cheval » en haut-gauche de la miniature : N pictos de l'unité réelle
 * (étoiles, épis Gîtes de France, clés Clévacances), jamais des étoiles par défaut.
 */
function RatingCockade({ count, unit, typeLabel }: { count: number; unit: ClassementUnit; typeLabel: string }) {
  const Icon = CLASSEMENT_ICON[unit];
  const [singular, plural] = RATING_UNIT_LABEL[unit];
  return (
    <span className="thumb__rating" title={`${typeLabel} ${count} ${count > 1 ? plural : singular}`} aria-hidden>
      {Array.from({ length: count }).map((_, i) => (
        <Icon key={i} />
      ))}
    </span>
  );
}

/**
 * Pure presentational Explorer result card (128px tall, grows on demand). Single source of truth
 * shared by the Explorer results list AND the §09 "Tags & étiquettes" editor preview (interactive=
 * false) so the preview shows EXACTLY what the live card renders. Owns no store/selection/drawer
 * state — the container passes data (an already-normalizeExplorerCard'd card) + interaction handlers.
 *
 * Chip row: classements/labels (neutral) FIRST, then the colored §09 tags. Each pill shows its FULL
 * label (no truncation); the row greedily fits as many whole pills as the width allows and rolls the
 * rest into a "+N" badge. Hovering "+N" expands the card height to reveal the remaining pills on a
 * 2nd/3rd line.
 */

type DisplayChip = { key: string; label: string; color?: string; tagSlug?: string };

function pickTaxonomyLabel(card: ObjectCard): string | null {
  const first = card.taxonomy?.[0];
  if (!first) return null;
  const leaf = first.path?.[first.path.length - 1]?.name?.trim();
  if (leaf) return leaf;
  const fallback = first.name?.trim();
  return fallback || null;
}

const CHIP_BASE =
  'inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-[5px] px-1.5 text-[11px] font-semibold tracking-wide';
const NEUTRAL_CHIP = cn(CHIP_BASE, 'border border-line bg-surface2 text-ink-2');

function ChipPill({
  chip,
  interactive,
  onToggleTag,
}: {
  chip: DisplayChip;
  interactive: boolean;
  onToggleTag?: (tag: ExplorerTagFilter) => void;
}) {
  if (chip.color) {
    // A colored §09 tag: clickable filter button when the surface is interactive and a tag handler
    // is wired (cards + map). The §09 editor preview (interactive=false) keeps tags as inert spans.
    if (interactive && onToggleTag && chip.tagSlug) {
      const slug = chip.tagSlug;
      return (
        <button
          type="button"
          data-chip="1"
          title={chip.label}
          aria-label={`Filtrer par le tag ${chip.label}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggleTag({ slug, name: chip.label, color: chip.color });
          }}
          className={cn(CHIP_BASE, 'min-h-6 min-w-6 cursor-pointer transition hover:opacity-90 focus-visible:-outline-offset-2')}
          style={tagChipStyle(chip.color)}
        >
          {chip.label}
        </button>
      );
    }
    return (
      <span data-chip="1" className={CHIP_BASE} style={tagChipStyle(chip.color)} title={chip.label}>
        {chip.label}
      </span>
    );
  }
  // Pastille neutre (classement, label, taxonomie) : INERTE. Elle a longtemps été un bouton
  // qui alimentait `common.labelsAny` — un filtre que ni le RPC ni le client n'ont jamais
  // appliqué en production (seul le chemin démo le lisait). Le filtrage par label passe par
  // « Distinctions » (`label_scheme_ranked`), qui porte le rang et les équivalences.
  return (
    <span data-chip="1" className={NEUTRAL_CHIP} title={chip.label}>
      {chip.label}
    </span>
  );
}

const CHIP_GAP = 4; // gap-1
const PLUS_BADGE_WIDTH = 38; // reserved width for the "+N" badge

/**
 * Renders the chip row: greedily fits whole pills on one line (measuring real widths), rolls the
 * rest into a "+N" badge, and reveals everything (wrapped) when `expanded`.
 */
function CardChipRow({
  chips,
  expanded,
  onToggleExpanded,
  interactive,
  onToggleTag,
}: {
  chips: DisplayChip[];
  expanded: boolean;
  onToggleExpanded: () => void;
  interactive: boolean;
  onToggleTag?: (tag: ExplorerTagFilter) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const sig = chips.map((c) => c.key).join('|');
  const [fit, setFit] = useState<number | null>(null);
  const [measuredSig, setMeasuredSig] = useState('');

  // While the chip set is unmeasured (new sig) or expanded, render every pill so the measure pass
  // sees them all; otherwise show the fitted slice.
  const measuring = fit === null || sig !== measuredSig;

  useLayoutEffect(() => {
    if (expanded) return;
    const row = rowRef.current;
    if (!row) return;
    const items = Array.from(row.querySelectorAll<HTMLElement>('[data-chip="1"]'));
    const avail = row.clientWidth;
    let used = 0;
    let count = 0;
    for (let i = 0; i < items.length; i += 1) {
      const w = items[i].offsetWidth + (i > 0 ? CHIP_GAP : 0);
      if (used + w <= avail) {
        used += w;
        count += 1;
      } else {
        break;
      }
    }
    // Reserve room for the "+N" badge when there is an overflow.
    if (count < items.length) {
      while (count > 0 && used + CHIP_GAP + PLUS_BADGE_WIDTH > avail) {
        used -= items[count - 1].offsetWidth + (count > 1 ? CHIP_GAP : 0);
        count -= 1;
      }
    }
    setFit(count);
    setMeasuredSig(sig);
  }, [sig, expanded]);

  const showAll = expanded || measuring;
  const visible = showAll ? chips : chips.slice(0, fit ?? chips.length);
  const overflow = measuring ? 0 : chips.length - (fit ?? chips.length);

  return (
    <div
      ref={rowRef}
      className={cn('flex min-w-0 items-center gap-1', expanded ? 'flex-wrap' : 'flex-nowrap overflow-hidden')}
    >
      {visible.map((chip) => (
        <ChipPill key={chip.key} chip={chip} interactive={interactive} onToggleTag={onToggleTag} />
      ))}
      {overflow > 0 && interactive ? (
        <button
          type="button"
          aria-label={expanded ? 'Réduire les étiquettes' : `Afficher ${overflow} étiquette(s) de plus`}
          aria-expanded={expanded}
          onClick={onToggleExpanded}
          className="inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-[5px] border border-line px-1.5 text-[11px] font-semibold text-ink-3 hover:bg-surface2 focus-visible:-outline-offset-2"
        >
          {expanded ? 'Réduire' : `+${overflow}`}
        </button>
      ) : overflow > 0 ? <span className={NEUTRAL_CHIP}>+{overflow}</span> : null}
    </div>
  );
}

interface ResultCardViewProps {
  /** A card already passed through normalizeExplorerCard (labels + tagChips populated). */
  card: ObjectCard;
  domId?: string;
  imageLoading?: 'eager' | 'lazy';
  /** When false (the §09 preview), the card is inert: no navigation, label filtering or star. */
  interactive?: boolean;
  isSelected?: boolean;
  /** D20 : surbrillance croisée liste↔carte (survol du marqueur correspondant). */
  isHovered?: boolean;
  inSelection?: boolean;
  onOpen?: () => void;
  /** D20 : signale l'entrée/sortie du pointeur pour surligner le marqueur carte. */
  onHoverChange?: (hovered: boolean) => void;
  onFocusChange?: (focused: boolean) => void;
  /** Click-to-filter for a colored §09 tag chip (cards + map). Inert when omitted or interactive=false. */
  onToggleTag?: (tag: ExplorerTagFilter) => void;
  onToggleSelect?: (event: React.MouseEvent<HTMLButtonElement>) => void;
}

export function ResultCardView({
  card,
  domId,
  imageLoading = 'eager',
  interactive = true,
  isSelected = false,
  isHovered = false,
  inSelection = false,
  onOpen,
  onHoverChange,
  onFocusChange,
  onToggleTag,
  onToggleSelect,
}: ResultCardViewProps) {
  const [expanded, setExpanded] = useState(false);
  const titleId = useId();
  const titleButtonRef = useRef<HTMLButtonElement>(null);

  const display = cardTypeDisplay(card);
  const rating = cardClassementRating(card);
  // Picto + couleur du type : repris EXACTEMENT de la légende carte (même table marqueur), donc la
  // carte résultat ne peut pas diverger des pins ni de MapLegend.
  const markerStyle = defaultMarkerStyles[normalizeExplorerObjectType(card.type)];
  const typeGlyph = markerIconCatalog[markerStyle.icon].glyph;
  const labelLogos = cardLabelLogos(card);
  const city = card.location?.city?.trim() || 'Lieu non renseigné';
  const taxonomyLabel = pickTaxonomyLabel(card);
  const capacityLine = card.render?.capacity?.trim();

  const tagChips = card.tagChips ?? [];
  const neutralLabels = Array.isArray(card.labels) ? card.labels : [];
  // Classements / labels (neutral) FIRST, then the colored §09 tags.
  const chips: DisplayChip[] = [
    ...neutralLabels.map((label, index) => ({ key: `l${index}-${label}`, label })),
    ...tagChips.map((tag, index) => ({ key: `t${index}-${tag.slug || tag.label}`, label: tag.label, color: tag.color, tagSlug: tag.slug })),
  ];

  const containerInteractive = interactive && Boolean(onOpen);

  return (
    <article
      id={domId}
      aria-labelledby={titleId}
      data-result-card-id={card.id}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onFocusChange?.(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onFocusChange?.(false);
      }}
      onClick={containerInteractive ? (event) => {
        // Keep the pointer shortcut on the card's free area without putting
        // its actions inside another interactive control or covering its text.
        if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('button, a'))) return;
        const selection = window.getSelection();
        if (selection?.anchorNode && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
        titleButtonRef.current?.focus({ preventScroll: true });
        onOpen?.();
      } : undefined}
      className={cn(
        // shrink-0: the card is a flex child of the overflowing results scroll list. Without it,
        // flexbox shrinks an expanded card below its wrapped-chip content (min-h overrides the flex
        // default min-height:auto), so the extra chip rows spill onto the next card. See ResultCardView.test.tsx.
        // `explorer-result-card` : classe stable pour l'anneau :focus-visible (D8).
        // PAS `result-card` — cette classe legacy existe dans styles.css (grille 2
        // colonnes, padding, radius 28px) et cassait la mise en page (étoile éjectée
        // en 2e rangée clippée, révélée au survol via l'expansion).
        'explorer-result-card grid shrink-0 grid-cols-[96px_minmax(0,1fr)_28px] items-stretch gap-3 rounded-shellMd border border-line bg-surface p-2.5 text-left shadow-s',
        // A minimum lets a narrow card grow for its title, badges and metadata.
        // A fixed height makes flexbox shrink the title to zero on rich cards.
        'min-h-[128px]',
        containerInteractive && 'cursor-pointer transition hover:-translate-y-px hover:border-lineStrong hover:shadow-m',
        isSelected && 'border-teal shadow-[0_0_0_3px_rgba(23,107,106,0.14),var(--shadow-s)]',
        isHovered && !isSelected && 'border-lineStrong shadow-m',
      )}
    >
      {/* Miniature + signet « à cheval » (impl. 3.1) : cocarde de classement (HEB) en
          haut-gauche, pastilles-logo de label en bas-droite. Le wrapper autorise le débordement. */}
      <div className="thumb relative h-24 w-24 flex-none">
        <div className="h-full w-full overflow-hidden rounded-[10px] bg-surface2">
          {card.image && (
            <PhotoVariantImage
              src={card.image}
              size="small"
              width={96}
              height={96}
              alt=""
              className="h-full w-full object-cover"
              loading={imageLoading}
              decoding="async"
            />
          )}
        </div>
        {rating != null ? (
          <RatingCockade count={rating.count} unit={rating.unit} typeLabel={display.typeLabel} />
        ) : null}
        {labelLogos.length > 0 ? (
          <span className="thumb__labels">
            {labelLogos.slice(0, 3).map((logo) => {
              const Icon = LABEL_LOGO_ICON[logo.logoClass] ?? BadgeCheck;
              return (
                <span key={logo.key} className={`label-logo ${logo.logoClass}`} title={logo.title}>
                  <Icon aria-hidden />
                </span>
              );
            })}
          </span>
        ) : null}
      </div>

      <div
        className={cn(
          'flex min-w-0 flex-col gap-2 py-0.5',
          expanded ? 'justify-start' : 'justify-center',
        )}
      >
        {/* DES-01 — le nom vivait sur la même ligne qu'un statut `shrink-0` et un
            96px d'image : il partait en ellipse à quelques lettres. Le titre a
            maintenant sa propre ligne (2 lignes garanties) ; les pastilles vivent
            en dessous, sur une ligne qui s'enroule (pas de dépendance à un seul
            breakpoint : ça reste robuste aux cartes étroites de la vue Split). */}
        <h3
          id={titleId}
          title={card.name}
          className="m-0 break-words font-display text-[14px] font-semibold leading-tight tracking-tight text-ink"
        >
          {containerInteractive ? (
            <button
              ref={titleButtonRef}
              type="button"
              className="explorer-result-card__open line-clamp-2 w-full bg-transparent text-left"
              onClick={onOpen}
            >
              {card.name}
            </button>
          ) : <span className="line-clamp-2">{card.name}</span>}
        </h3>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {/* Pastille « ouvert/fermé » — TRI-ÉTAT (§133) piloté par la DONNÉE, pour TOUS les types :
              open_now null/undefined = aucune donnée d'ouverture → AUCUNE pastille ;
              true = Ouvert (dont « ouvert sans horaire », §93) ; false = Fermé. */}
          {card.open_now == null ? null : card.open_now ? (
            <span className="badge badge--ok shrink-0" title="Ouvert">
              <span className="dot dot--ok" />
              Ouvert
            </span>
          ) : (
            <span className="badge badge--muted shrink-0" title="Fermé">
              <span className="dot dot--off" />
              Fermé
            </span>
          )}
          <RemplissagePastille missing={card.missing_essentials} />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-3">
          <span className="inline-flex shrink-0 items-center gap-1" title={display.typeLabel}>
            {/*
              Picto de type : glyphe + couleur du marqueur (cf. MapLegend / map-markers), affiché
              comme un simple picto en ligne — même traitement que la commune, plus de pastille. Le
              glyphe vient d'une constante interne de confiance (markerIconCatalog), jamais d'une
              entrée utilisateur.
            */}
            <svg
              viewBox="0 0 24 24"
              className="h-3 w-3 shrink-0"
              fill="none"
              stroke={markerStyle.color}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              dangerouslySetInnerHTML={{ __html: typeGlyph }}
            />
            {display.typeLabel}
          </span>
          <span className="text-ink-4" aria-hidden>
            ·
          </span>
          <span className="inline-flex min-w-0 items-center gap-1 truncate">
            <MapPin className="h-3 w-3 shrink-0 text-ink-4" aria-hidden />
            {city}
          </span>
          {/* D19 : les fiches sans coordonnées sont silencieusement absentes de la carte —
              on le dit sur la carte-résultat au lieu de laisser chercher l'épingle. */}
          {interactive && (card.location?.lat == null || card.location?.lon == null) ? (
            <span className="badge badge--muted shrink-0" title="Sans coordonnées — n'apparaît pas sur la carte">
              non localisé
            </span>
          ) : null}
          {taxonomyLabel ? (
            <>
              <span className="text-ink-4">·</span>
              <span className="max-w-[12rem] shrink-0 truncate" title={taxonomyLabel}>
                {taxonomyLabel}
              </span>
            </>
          ) : null}
          {capacityLine ? (
            <>
              <span className="text-ink-4">·</span>
              <span className="shrink-0">{capacityLine}</span>
            </>
          ) : null}
        </div>
        <CardChipRow
          chips={chips}
          expanded={expanded}
          onToggleExpanded={() => setExpanded((value) => !value)}
          interactive={containerInteractive}
          onToggleTag={onToggleTag}
        />
      </div>

      <div className="flex flex-col items-end self-start py-0.5">
        {containerInteractive ? (
          <button
            type="button"
            className={cn(
              'grid h-7 w-7 place-items-center rounded-[8px] transition',
              inSelection ? 'bg-orange-soft text-ink' : 'text-ink-3 hover:bg-orange-soft hover:text-ink',
            )}
            aria-label={inSelection ? 'Retirer de la sélection' : 'Ajouter à la sélection'}
            aria-pressed={inSelection}
            title={inSelection ? 'Retirer de la sélection' : 'Ajouter à la sélection'}
            onClick={onToggleSelect}
          >
            <Star className={cn('h-4 w-4', inSelection && 'fill-current')} />
          </button>
        ) : null}
      </div>
    </article>
  );
}
