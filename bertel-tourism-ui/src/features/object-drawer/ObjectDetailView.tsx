import { useQuery } from '@tanstack/react-query';
import { PNA_ACCESS_OPTIONS } from '../../lib/pna-site-access';
import { stripCombiningMarks } from '../../lib/text-fold';
import { PhotoVariantImage } from '@/components/common/PhotoVariantImage';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  Archive,
  Award,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  FileText,
  Pencil,
  Leaf,
  ExternalLink,
  Globe,
  Info,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MapPinned,
  Navigation,
  Download,
  Pin,
  Phone,
  Plus,
  Play,
  ShieldCheck,
  Tag,
  Trash2,
} from 'lucide-react';
import { buildLegalMentions } from './legal-mentions';
import { LegalMentionsCard } from './LegalMentionsCard';
import { formatDifficulty } from '../../utils/french-units';
import { Map, Marker, NavigationControl } from 'react-map-gl/maplibre';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { csvCell } from '@/lib/safe-output';
import { cn } from '@/lib/utils';
import { buildEventDisplayData, eventRangeLabels, type EventDateRange, type EventDisplayData, businessTimeZone } from './event-occurrences';
import { formatRoomSleepDetails } from './room-sleep-details';
import { buildRestaurantMenuData } from './restaurant-menu';
import { buildItineraryStages, type ItineraryStageRow } from './itinerary-stages';
import { ItineraryHeroMap } from './ItineraryHeroMap';
import { ItineraryMetrics } from './ItineraryMetrics';
import { DetailMediaLightbox } from './DetailMediaLightbox';
import { buildActivityFacts } from './activity-facts';
import { CopyButton } from '../../components/common/CopyButton';
import { MarkdownContent } from '../../components/markdown/MarkdownContent';
import { getMarkerImageId } from '../../config/map-markers';
import { visibleNavItems } from '../../config/nav-items';
import {
  useAddObjectPrivateNoteMutation,
  useDeleteObjectPrivateNoteMutation,
  useObjectPrivateNoteWriteAccessQuery,
  useUpdateObjectPrivateNoteMutation,
} from '../../hooks/useExplorerQueries';
import { DEFAULT_APP_MAP_STYLE } from '../../lib/map-style';
import {
  type PrivateNoteEntry,
  contactComparisonKey,
  parseObjectDetail,
  type ParsedAmenityItem,
  type ParsedLocation,
  type ParsedObjectDetail,
} from '../../services/object-detail-parser';
import { useSessionStore } from '../../store/session-store';
import { getObjectItineraryGpx, getPnaSiteAccess } from '../../services/rpc';
import type { ObjectDetail } from '../../types/domain';
import {
  getNoteAuthorDisplayName,
  getNoteAuthorEmail,
  getNoteAuthorFullName,
  getNoteAuthorShortLabel,
} from './note-author-display';
import {
  type ActorItem,
  type CapacityItem,
  type ContactItem,
  type ItineraryProfilePoint,
  type ItinerarySummary,
  type MediaItem,
  type MembershipItem,
  type MeetingRoomItem,
  type OpeningItem,
  type OrganizationItem,
  parseWebChannels,
  type PetPolicyItem,
  type GroupPolicyItem,
  type PriceItem,
  type RelatedObjectItem,
  type RoomTypeItem,
  type TaxonomyGroup,
  type TaxonomyItem,
} from './utils';
import { measureAmenitiesLineClamp } from './amenities-line-clamp';
import { getArchetypeMeta, TYPE_LABEL, type ArchetypeCode } from '../object-editor/archetypes';
import { isPeriodActiveOn } from '../object-editor/sections/opening-recurrence';
import { usePrinting } from '../object-editor/primitives/usePrinting';
import { MapPrintStill, useMapPrintStill } from '../object-editor/widgets/MapPrintStill';
import { ObjectDocumentsCard } from './ObjectDocumentsCard';
import { strictErrorMessage } from '../../lib/strict-error-message';

// §48: FMA is no longer rendered as an itinerary — events fall through to GenericDetailView
// (no trail/GPX panels); the editor gives them BlockFMA (object_fma dates/occurrences).

interface DetailViewProps {
  data: ObjectDetail;
  raw: Record<string, unknown>;
  /** Fourni par le tiroir pour qui peut modifier la fiche : ouvre l’éditeur sur une section. */
  onEditSection?: (section: string) => void;
}

interface StatDef {
  value: string;
  label: string;
}

type DetailLocation = ParsedLocation;

interface PreviewData {
  typeCode: string;
  summary: string;
  description: string;
  adaptedDescription: string;
  /** Raw Markdown siblings of the three rendered fields; '' when the field has no `*_md`. */
  summaryMd: string;
  descriptionMd: string;
  adaptedDescriptionMd: string;
  location: DetailLocation | null;
  amenities: ParsedAmenityItem[];
  capacities: CapacityItem[];
  media: MediaItem[];
  prices: PriceItem[];
  openings: OpeningItem[];
  contacts: ContactItem[];
  webChannels: ContactItem[];
  actors: ActorItem[];
  organizations: OrganizationItem[];
  memberships: MembershipItem[];
  roomTypes: RoomTypeItem[];
  meetingRooms: MeetingRoomItem[];
  taxonomyGroups: TaxonomyGroup[];
  petPolicy: PetPolicyItem | null;
  groupPolicy: GroupPolicyItem | null;
  relatedObjects: RelatedObjectItem[];
  itinerary: ItinerarySummary | null;
  privateNotes: PrivateNoteEntry[];
  /** Server state, sent for published records only. Null = unknown: the hours card works it out. */
  openNow: boolean | null;
  /** Venue time zone: today and the week are read there, not in the browser. */
  timeZone: string;
}


export interface DetailTabItem {
  id: string;
  label: string;
  count?: number;
}

/** Where a resolved section renders. */
type DrawerSectionPlacement = 'main' | 'aside';

/**
 * PLAN 5 — ONE resolved descriptor per drawer section. A single ordered
 * `ResolvedDrawerSection[]` (built in ConfigDrivenDetailView) is the single source
 * for BOTH the tab bar AND the rendered sections — no independent count-inference.
 * A descriptor with a non-empty `label` contributes a tab whose `aria-controls`
 * equals its `id`; that `id` is the id of exactly one rendered element (the §8.5
 * integrity contract). Descriptors with an empty `label`/`id` render as untabbed
 * content (rooms, contact, map, …). `placement` decides the column.
 */
interface ResolvedDrawerSection {
  key: string;
  id: string;
  label: string;
  placement: DrawerSectionPlacement;
  count?: number;
  render: (openGallery: (index: number) => void) => ReactNode;
}

// Onglet actif = section qu'on lit : la dernière passée sous la barre. En haut de fiche, le premier.
function readingSectionId(scrollRoot: HTMLElement, nav: HTMLElement, items: DetailTabItem[], picked: string | null): string {
  const first = items[0]?.id ?? '';
  if (scrollRoot.scrollTop <= 4) return first;
  const rootBottom = scrollRoot.getBoundingClientRect().bottom;
  const atBottom = scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 2;
  const tops = items.flatMap((item) => {
    const element = document.getElementById(item.id);
    return element ? [{ id: item.id, top: element.getBoundingClientRect().top }] : [];
  });
  // Au bas de la fiche, une courte section n'atteint pas la barre : l'onglet cliqué reste le bon.
  if (atBottom && tops.some((entry) => entry.id === picked && entry.top < rootBottom)) return picked as string;
  const limit = atBottom ? rootBottom : nav.getBoundingClientRect().bottom + 24;
  const passed = tops.filter((entry) => entry.top <= limit);
  return passed.reduce((best, entry) => (entry.top > best.top ? entry : best), passed[0])?.id ?? first;
}

function DetailTabs({ items, objectId }: { items: DetailTabItem[]; objectId: string }) {
  const [activeId, setActiveId] = useState(items[0]?.id ?? '');
  const itemsKey = items.map((it) => it.id).join('|');
  const navRef = useRef<HTMLElement>(null);
  const pickedRef = useRef<string | null>(null);

  // §9 : ré-amorce l'onglet actif quand l'objet OU la liste d'onglets change
  // (l'ancien useState ne s'amorçait qu'au montage → onglet actif obsolète après
  // un changement d'objet). Le défilement le re-cale ensuite.
  useEffect(() => {
    setActiveId(items[0]?.id ?? '');
    pickedRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectId, itemsKey]);

  useEffect(() => {
    const nav = navRef.current;
    const scrollRoot = nav?.closest<HTMLElement>('.drawer__content');
    if (!nav || !scrollRoot || items.length === 0) {
      return undefined;
    }
    const follow = () => setActiveId(readingSectionId(scrollRoot, nav, items, pickedRef.current));
    scrollRoot.addEventListener('scroll', follow, { passive: true });
    return () => scrollRoot.removeEventListener('scroll', follow);
  }, [items]);

  // Sur téléphone la barre défile en largeur : l'onglet actif y reste visible.
  useEffect(() => {
    const row = navRef.current?.firstElementChild as HTMLElement | null;
    const active = row?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!row || !active) return;
    if (active.offsetLeft < row.scrollLeft) row.scrollLeft = active.offsetLeft;
    else if (active.offsetLeft + active.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = active.offsetLeft + active.offsetWidth - row.clientWidth;
    }
  }, [activeId]);

  const scrollTo = useCallback((id: string) => {
    pickedRef.current = id;
    setActiveId(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  return (
    <nav ref={navRef} className="drawer-detail-tabs" aria-label="Sections de la fiche">
      <div className="drawer-detail-tabs__inner">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cn('drawer-detail-tab', activeId === item.id && 'drawer-detail-tab--active')}
            aria-controls={item.id}
            aria-current={activeId === item.id ? 'true' : undefined}
            data-target={item.id}
            onClick={() => scrollTo(item.id)}
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' && item.count > 0 ? (
              <span className="drawer-detail-tab__count">{item.count}</span>
            ) : null}
          </button>
        ))}
      </div>
    </nav>
  );
}

interface PracticalFact {
  label: string;
  value?: string;
  items?: string[];
}

interface DistinctionGroupMeta {
  title: string;
  icon: typeof Award;
  tone: 'classifications' | 'sustainability' | 'labels' | 'badges';
  priority: number;
}

interface NoteCategoryMeta {
  label: string;
  tone: 'neutral' | 'important' | 'urgent' | 'internal' | 'followup';
}

const DISTINCTION_GROUPS: Record<string, DistinctionGroupMeta> = {
  classifications: {
    title: 'Classements',
    icon: Award,
    tone: 'classifications',
    priority: 0,
  },
  sustainability: {
    title: 'Engagements durables',
    icon: Leaf,
    tone: 'sustainability',
    priority: 1,
  },
  labels: {
    title: 'Labels',
    icon: ShieldCheck,
    tone: 'labels',
    priority: 2,
  },
  badges: {
    title: 'Badges',
    icon: Tag,
    tone: 'badges',
    priority: 3,
  },
};

const NOTE_CATEGORY_META: Record<PrivateNoteEntry['category'], NoteCategoryMeta> = {
  general: { label: 'Général', tone: 'neutral' },
  important: { label: 'Important', tone: 'important' },
  urgent: { label: 'Urgent', tone: 'urgent' },
  internal: { label: 'Interne', tone: 'internal' },
  followup: { label: 'Suivi', tone: 'followup' },
};

function buildPreviewData(data: ObjectDetail, parsed: ParsedObjectDetail): PreviewData {
  const typeCode = (parsed.identity.type || data.type || '').toUpperCase();
  return {
    typeCode,
    summary:
      parsed.text.chapo ||
      parsed.text.description ||
      parsed.text.adaptedDescription ||
      parsed.text.mobileDescription ||
      parsed.text.editorialDescription,
    description: parsed.text.description || parsed.text.chapo,
    adaptedDescription:
      parsed.text.adaptedDescription ||
      parsed.text.mobileDescription ||
      parsed.text.editorialDescription,
    summaryMd:
      parsed.text.chapoMd ||
      parsed.text.descriptionMd ||
      parsed.text.adaptedDescriptionMd ||
      parsed.text.mobileDescriptionMd ||
      parsed.text.editorialDescriptionMd,
    descriptionMd: parsed.text.descriptionMd || parsed.text.chapoMd,
    adaptedDescriptionMd:
      parsed.text.adaptedDescriptionMd ||
      parsed.text.mobileDescriptionMd ||
      parsed.text.editorialDescriptionMd,
    location: parsed.location,
    amenities: parsed.taxonomy.amenityItems,
    capacities: parsed.operations.capacities,
    media: parsed.media.items,
    prices: parsed.operations.prices,
    openings: parsed.operations.openings,
    contacts: parsed.contacts.public,
    webChannels: parseWebChannels(parsed.raw),
    actors: parsed.relations.actors,
    organizations: parsed.relations.organizations,
    memberships: parsed.relations.memberships,
    roomTypes: parsed.operations.roomTypes,
    meetingRooms: parsed.operations.meetingRooms,
    taxonomyGroups: parsed.taxonomy.groups,
    petPolicy: parsed.operations.petPolicy,
    groupPolicy: parsed.operations.groupPolicy,
    relatedObjects: parsed.relations.all,
    itinerary: parsed.itinerary.summary,
    privateNotes: parsed.text.privateNotes,
    openNow: typeof data.raw.open_now === 'boolean' ? data.raw.open_now : null,
    timeZone: businessTimeZone(data.raw.business_timezone),
  };
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function canRevealActors(params: {
  role: string | null;
  email: string;
  organizations: OrganizationItem[];
}): boolean {
  const { role, email, organizations } = params;

  if (role === 'super_admin' || role === 'owner') {
    return true;
  }

  if (role !== 'tourism_agent') {
    return false;
  }

  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    return false;
  }

  const organizationEmails = organizations.flatMap((organization) => organization.emails.map(normalizeEmail));
  return organizationEmails.includes(normalizedEmail);
}

function getGoogleMapsSearchUrl(location: DetailLocation): string {
  if (location.googleMapsUrl) {
    return location.googleMapsUrl;
  }
  const query = location.latitude != null && location.longitude != null
    ? `${location.latitude},${location.longitude}`
    : location.label;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function getGoogleMapsDirectionsUrl(location: DetailLocation): string {
  if (location.directionsUrl) {
    return location.directionsUrl;
  }
  const destination = location.latitude != null && location.longitude != null
    ? `${location.latitude},${location.longitude}`
    : location.label;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

function getContactIcon(kindCode: string, value = '') {
  const normalized = kindCode.trim().toLowerCase();
  const normalizedValue = value.trim();
  const digits = normalizedValue.replace(/[^\d]/g, '');
  const isLikelyPhone = digits.length >= 6 && /^[+()\d\s.-]+$/.test(normalizedValue);
  const isPhoneKind = ['phone', 'mobile', 'fax', 'tel', 'telephone', 'telephone_fixe', 'telephone_mobile', 'whatsapp'].includes(normalized)
    || /(^|[_-])(phone|mobile|fax|tel)([_-]|$)/.test(normalized);

  if (['email', 'mail', 'e-mail', 'courriel'].includes(normalized) || (!normalized && normalizedValue.includes('@'))) {
    return Mail;
  }
  if (isPhoneKind || (!normalized && isLikelyPhone)) {
    return Phone;
  }
  if (
    ['website', 'booking', 'facebook', 'instagram', 'linkedin', 'youtube', 'tiktok'].includes(normalized)
  ) {
    return Globe;
  }

  return ExternalLink;
}

function sortAmenities(amenities: ParsedAmenityItem[]) {
  return [...amenities].sort((left, right) => Number(Boolean(right.iconUrl)) - Number(Boolean(left.iconUrl)));
}

function getGroup(groups: TaxonomyGroup[], key: string): TaxonomyGroup | null {
  return groups.find((group) => group.key === key) ?? null;
}

function pickGroups(groups: TaxonomyGroup[], keys: string[]): TaxonomyGroup[] {
  return keys
    .map((key) => getGroup(groups, key))
    .filter((group): group is TaxonomyGroup => group !== null);
}

function getDistinctionGroupMeta(key: string): DistinctionGroupMeta {
  return DISTINCTION_GROUPS[key] ?? DISTINCTION_GROUPS.labels;
}

function toCapacityStats(capacities: CapacityItem[]): StatDef[] {
  return capacities.slice(0, 5).map((item) => ({
    value: item.value,
    label: item.label,
  }));
}

function getWrappedIndex(index: number, total: number): number {
  if (total <= 0) {
    return 0;
  }

  return ((index % total) + total) % total;
}

function buildPracticalFacts(preview: PreviewData): PracticalFact[] {
  const languages = getGroup(preview.taxonomyGroups, 'languages');
  const payments = getGroup(preview.taxonomyGroups, 'payments');
  const childLine = preview.petPolicy?.details.find((d) => /enfant/i.test(d));
  const facts: Array<PracticalFact | null> = [
    languages?.items.length ? { label: 'Langues', items: languages.items.map((item) => item.label) } : null,
    payments?.items.length ? { label: 'Paiements', items: payments.items.map((item) => item.label) } : null,
    preview.petPolicy
      ? {
          label: 'Animaux',
          items: [preview.petPolicy.label, ...preview.petPolicy.details].filter(Boolean),
        }
      : null,
    // §07 review: object_group_policy was emitted then dropped — surface it here.
    preview.groupPolicy
      ? {
          label: 'Groupes',
          items: [
            preview.groupPolicy.minSize && preview.groupPolicy.maxSize
              ? `${preview.groupPolicy.minSize}–${preview.groupPolicy.maxSize} pers.`
              : preview.groupPolicy.minSize
                ? `À partir de ${preview.groupPolicy.minSize} pers.`
                : preview.groupPolicy.maxSize
                  ? `Jusqu'à ${preview.groupPolicy.maxSize} pers.`
                  : '',
            preview.groupPolicy.groupOnly ? 'Réservé aux groupes' : '',
            preview.groupPolicy.notes,
          ].filter(Boolean),
        }
      : null,
    childLine ? { label: 'Enfants', value: childLine } : null,
  ];

  return facts.filter((item): item is PracticalFact => item !== null);
}

function extractCheckInLine(openings: OpeningItem[]): string | null {
  for (const o of openings) {
    const label = o.label.toLowerCase();
    const haystack = `${label} ${o.details.join(' ')}`.toLowerCase();
    if (/(check|arriv|accueil|remise|cle|key)/.test(haystack)) {
      const slot = o.slots.filter(Boolean).join(' · ');
      if (slot) {
        return slot;
      }
      const fromDetails = o.details.filter(Boolean).join(' · ');
      if (fromDetails) {
        return fromDetails;
      }
      if (o.weekdays.length) {
        return o.weekdays.join(' · ');
      }
    }
  }
  return null;
}

function useActorVisibility(organizations: OrganizationItem[]): boolean {
  const role = useSessionStore((state) => state.role);
  const email = useSessionStore((state) => state.email);

  return canRevealActors({
    role,
    email,
    organizations,
  });
}

function membershipTone(item: MembershipItem): string {
  const status = item.status.toLowerCase();
  const invoice = item.invoiceStatus.toLowerCase();
  const impact = item.visibilityImpact.toLowerCase();

  if (status.includes('lapsed') || status.includes('expire') || impact.includes('masquee')) {
    return 'red';
  }
  if (invoice.includes('retard') || invoice.includes('pending') || status.includes('renew')) {
    return 'orange';
  }
  if (status.includes('active') || status.includes('valide')) {
    return 'green';
  }

  return 'neutral';
}

function sortNotesByRecency(notes: PrivateNoteEntry[]): PrivateNoteEntry[] {
  return [...notes].sort((left, right) => {
    if (left.isPinned !== right.isPinned) {
      return Number(right.isPinned) - Number(left.isPinned);
    }

    const leftTime = left.createdAt ? Date.parse(left.createdAt) : Number.NaN;
    const rightTime = right.createdAt ? Date.parse(right.createdAt) : Number.NaN;

    if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
      return rightTime - leftTime;
    }

    return left.id.localeCompare(right.id);
  });
}

function dedupeNotes(notes: PrivateNoteEntry[]): PrivateNoteEntry[] {
  const seen = new Set<string>();
  const items: PrivateNoteEntry[] = [];

  for (const note of notes) {
    const key = note.id;
    if (!note.body || seen.has(key)) {
      continue;
    }
    seen.add(key);
    items.push(note);
  }

  return sortNotesByRecency(items);
}

function formatNoteDate(value: string): string {
  if (!value) {
    return '';
  }

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return '';
  }

  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(timestamp));
}

function formatNoteDateTime(value: string): string {
  if (!value) {
    return '';
  }

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return '';
  }

  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

function TeamNoteAuthorByline({
  note,
  className,
}: {
  note: PrivateNoteEntry;
  className?: string;
}) {
  const shortLabel = getNoteAuthorShortLabel(note);
  const fullName = getNoteAuthorFullName(note);
  const email = getNoteAuthorEmail(note);
  const tooltipTitle = fullName || shortLabel;
  const tooltipContent =
    tooltipTitle || email ? (
      <span className="detail-tooltip__stack">
        {tooltipTitle ? <strong>{tooltipTitle}</strong> : null}
        {email ? <span>{email}</span> : null}
      </span>
    ) : undefined;

  return (
    <DetailTooltip content={tooltipContent}>
      <span className={cn('detail-team-note__author', className)}>{shortLabel}</span>
    </DetailTooltip>
  );
}

function getNoteExcerpt(note: PrivateNoteEntry): string {
  const value = note.body.trim();
  if (value.length <= 120) {
    return value;
  }
  return `${value.slice(0, 117).trimEnd()}...`;
}

function isNoteExcerptTruncated(note: PrivateNoteEntry): boolean {
  return note.body.trim().length > 120;
}

function TeamNoteDetailDialog({
  note,
  open,
  onOpenChange,
}: {
  note: PrivateNoteEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!note) {
    return null;
  }

  const categoryMeta = NOTE_CATEGORY_META[note.category];
  const NoteIcon = getNoteCategoryIcon(note.category);
  const metaParts = [
    categoryMeta.label,
    note.isPinned ? 'Epinglee' : '',
    note.isArchived ? 'Archivee' : '',
  ].filter(Boolean);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="detail-team-note-dialog max-w-lg">
        <DialogTitle>Note interne</DialogTitle>
        <DialogDescription className="sr-only">
          Contenu complet de la note interne de l equipe.
        </DialogDescription>
        <div className="detail-team-note-dialog__content">
          <div className="detail-team-note-dialog__header">
            <span
              className={`detail-team-note__avatar detail-team-note__avatar--${categoryMeta.tone}`}
              aria-hidden="true"
            >
              <NoteIcon size={14} />
            </span>
            <div className="detail-team-note-dialog__meta">
              <TeamNoteAuthorByline note={note} className="detail-team-note-dialog__author" />
              {metaParts.length > 0 && (
                <p className="detail-team-note-dialog__tags">{metaParts.join(' · ')}</p>
              )}
              {formatNoteDateTime(note.createdAt) && (
                <time className="detail-team-note-dialog__date" dateTime={note.createdAt}>
                  {formatNoteDateTime(note.createdAt)}
                </time>
              )}
            </div>
          </div>
          <p className="detail-team-note-dialog__body">{note.body}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function getNoteCategoryIcon(category: PrivateNoteEntry['category']) {
  switch (category) {
    case 'important':
      return Info;
    case 'urgent':
      return AlertTriangle;
    case 'internal':
      return ShieldCheck;
    case 'followup':
      return CornerDownRight;
    case 'general':
    default:
      return FileText;
  }
}

// SEC-8 soldée (§208) : csvCell partagé = garde anti-formule (= + - @) que la
// copie locale avait perdue. Effet assumé : les \n DANS une note deviennent des
// espaces (csvCell aplatit) — le CSV reste RFC-4180 mais mono-ligne par cellule.
function buildNotesCsv(notes: PrivateNoteEntry[]): string {
  const rows = [
    ['date', 'author', 'category', 'pinned', 'archived', 'note'],
    ...notes.map((note) => [
      note.createdAt,
      getNoteAuthorDisplayName(note),
      NOTE_CATEGORY_META[note.category].label,
      note.isPinned ? 'yes' : 'no',
      note.isArchived ? 'yes' : 'no',
      note.body,
    ]),
  ];

  return rows.map((row) => row.map((cell) => csvCell(cell)).join(',')).join('\n');
}

function DetailTooltip({
  content,
  children,
  block = false,
  bubbleClassName,
}: {
  content?: ReactNode;
  children: ReactNode;
  block?: boolean;
  bubbleClassName?: string;
}) {
  if (!content) {
    return <>{children}</>;
  }

  const Tag = block ? 'div' : 'span';

  return (
    <Tag className={`detail-tooltip${block ? ' detail-tooltip--block' : ''}`}>
      {children}
      <span className={`detail-tooltip__bubble${bubbleClassName ? ` ${bubbleClassName}` : ''}`} role="tooltip">
        {content}
      </span>
    </Tag>
  );
}

function Section({
  title,
  kicker,
  description,
  children,
  aside = false,
  restricted = false,
  id,
  headerExtra,
}: {
  title: string;
  kicker?: string;
  description?: string;
  children: ReactNode;
  aside?: boolean;
  restricted?: boolean;
  id?: string;
  headerExtra?: ReactNode;
}) {
  return (
    <article
      id={id}
      className={cn('detail-section', aside && 'detail-section--aside', restricted && 'detail-section--restricted')}
    >
      <div className="detail-section__header">
        <div className="detail-section__heading">
          {kicker && <span className="detail-section__eyebrow">{kicker}</span>}
          <h3 className="detail-section__title">{title}</h3>
          {description && <p className="detail-section__description">{description}</p>}
        </div>
        <div className="detail-section__header-tools">
          {headerExtra}
          {restricted && (
            <span className="detail-section__scope">
              <Lock size={12} aria-hidden="true" />
              Accès réservé
            </span>
          )}
        </div>
      </div>
      <div className="detail-section__body">{children}</div>
    </article>
  );
}

/** KPI row matching fiche-detail mockup (label kicker above value). */
function KpiStrip({
  stats,
  fiveColumns,
}: {
  stats: StatDef[];
  fiveColumns?: boolean;
}) {
  if (!stats.length) {
    return null;
  }

  return (
    <div className={cn('detail-kpi-strip', fiveColumns && 'detail-kpi-strip--five')}>
      {stats.map((stat) => {
        const valueMatch = stat.value.trim().match(/^(\S+)(?:\s+(.+))?$/);
        const num = valueMatch?.[1] ?? stat.value;
        const unit = valueMatch?.[2] ?? '';
        return (
          <div key={`${stat.label}-${stat.value}`} className="detail-kpi">
            <span className="detail-kpi__label">{stat.label}</span>
            <strong className="detail-kpi__value">
              {num}
              {unit ? <small>{unit}</small> : null}
            </strong>
          </div>
        );
      })}
    </div>
  );
}

function HeroBlock({
  data,
  preview,
  activeIndex,
  onChange,
  onOpenGallery,
  onAddPhoto,
}: {
  data: ObjectDetail;
  preview: PreviewData;
  activeIndex: number;
  onChange: (index: number) => void;
  onOpenGallery: () => void;
  onAddPhoto?: () => void;
}) {
  const totalMedia = preview.media.length;
  const mainMedia = totalMedia > 0 ? preview.media[getWrappedIndex(activeIndex, totalMedia)] : null;
  const loc = preview.location;
  const locationPill =
    loc && (loc.city || loc.lieuDit) ? [loc.city, loc.lieuDit].filter(Boolean).join(' · ') : '';

  const thumbSlots = 3;
  const thumbSlotsData: Array<{ item: MediaItem; index: number }> = [];
  if (totalMedia > 1) {
    for (let i = 0; i < thumbSlots; i++) {
      const idx = getWrappedIndex(activeIndex + 1 + i, totalMedia);
      thumbSlotsData.push({ item: preview.media[idx], index: idx });
    }
  }

  const extrasOverlay = totalMedia > 4 ? totalMedia - 4 : 0;
  const hasThumbs = thumbSlotsData.length > 0;

  // Audit 3.4 : sans photo, une ligne (et le lien d'ajout) plutôt qu'un grand bloc gris.
  if (!mainMedia) {
    return (
      <section id="detail-section-hero" className="detail-photo-missing">
        {locationPill ? (
          <span className="detail-photo-missing__place">
            <MapPin size={12} aria-hidden />
            {locationPill}
          </span>
        ) : null}
        <span>Aucune photo</span>
        {onAddPhoto ? (
          <button type="button" className="detail-section__link" onClick={onAddPhoto} aria-label="Ajouter une photo">
            Ajouter
          </button>
        ) : null}
      </section>
    );
  }

  const openGalleryAt = (index: number) => {
    onChange(index);
    onOpenGallery();
  };

  return (
    <section
      id="detail-section-hero"
      className="detail-hero detail-hero--mosaic"
    >
      <div className={cn('detail-hero__mosaic', !hasThumbs && 'detail-hero__mosaic--single')}>
        <div className="detail-hero__main-cell">
          {mainMedia.url ? (
            mainMedia.typeCode === 'video' ? (
              <video className="detail-hero__img" src={mainMedia.url} controls preload="metadata" />
            ) : (
              <PhotoVariantImage
                className="detail-hero__img"
                src={mainMedia.url}
                size="large"
                alt={mainMedia.description || mainMedia.title || data.name}
                decoding="async"
              />
            )
          ) : null}
          {locationPill ? (
            <div className="detail-hero__location-pill">
              <MapPin size={12} aria-hidden />
              <span>{locationPill}</span>
            </div>
          ) : null}
          <div className="detail-hero__veil detail-hero__veil--light" aria-hidden="true" />
          {mainMedia.credit ? (
            <p className="detail-hero__credit detail-hero__credit--overlay">Photo {mainMedia.credit}</p>
          ) : null}
          <button
            type="button"
            className={cn('detail-hero__gallery-trigger', mainMedia.typeCode === 'video' && 'detail-hero__gallery-trigger--video')}
            aria-label="Ouvrir la galerie photo"
            onClick={onOpenGallery}
          >
            {mainMedia.typeCode === 'video' ? 'Galerie' : null}
          </button>
        </div>
        {thumbSlotsData.length > 0 ? (
          <div className="detail-hero__thumbs">
            {thumbSlotsData.map((slot, slotIdx) => {
              const showOverlay = slotIdx === thumbSlots - 1 && extrasOverlay > 0;
              return (
                <button
                  key={`${slot.item.id}-thumb-${slotIdx}`}
                  type="button"
                  className="detail-hero__thumb"
                  onClick={() => openGalleryAt(slot.index)}
                  aria-label={`Miniature ${slotIdx + 1} — ouvrir la photo ${slot.index + 1} dans la galerie`}
                >
                  {slot.item.url ? (
                    slot.item.typeCode === 'video' ? (
                      <video src={slot.item.url} className="detail-hero__thumb-img" preload="metadata" muted />
                    ) : (
                      <PhotoVariantImage
                        src={slot.item.url}
                        size="small"
                        alt=""
                        className="detail-hero__thumb-img"
                        width={320}
                        height={180}
                        decoding="async"
                      />
                    )
                  ) : null}
                  {showOverlay ? <span className="detail-hero__thumb-more">+{extrasOverlay}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      <p className="detail-hero__media-count">{totalMedia} photos</p>
    </section>
  );
}

function selectItineraryVisualMedia(media: MediaItem[]): MediaItem[] {
  return media.flatMap((item) => {
    const url = item.url.trim();
    if (!url) return [];
    const type = item.typeCode.trim().toLowerCase();
    const isVideo = type === 'video' || type.startsWith('video/')
      || (!type && /\.(mp4|webm|ogv|mov)(\?|#|$)/i.test(url));
    const isPhoto = type === 'photo' || type === 'image' || type.startsWith('image/')
      || (!type && /\.(jpe?g|png|webp|gif|avif|svg)(\?|#|$)/i.test(url));
    return isVideo || isPhoto ? [{ ...item, url, typeCode: isVideo ? 'video' : 'photo' }] : [];
  });
}

function ItineraryMediaGallery({ media, onOpen }: { media: MediaItem[]; onOpen: (index: number) => void }) {
  if (!media.length) return null;

  return (
    <section className="detail-section detail-itinerary-gallery" aria-label="Photos et vidéos">
      <div className="detail-section__header">
        <div className="detail-section__heading">
          <h3 className="detail-section__title">Photos et vidéos</h3>
        </div>
      </div>
      <div className="detail-section__body detail-itinerary-gallery__grid">
        {media.map((item, index) => {
          const isVideo = item.typeCode === 'video';
          const mediaLabel = isVideo ? 'la vidéo' : 'la photo';
          return (
            <button
              key={`${item.id}-${index}`}
              type="button"
              className="detail-itinerary-gallery__item"
              aria-label={`Ouvrir ${mediaLabel} ${index + 1}${item.title ? ` : ${item.title}` : ''}`}
              onClick={() => onOpen(index)}
            >
              {isVideo ? (
                <>
                  <video className="detail-itinerary-gallery__image" src={item.url} preload="none" muted playsInline aria-hidden="true" />
                  <span className="detail-itinerary-gallery__video-badge" aria-hidden="true"><Play size={16} /> Vidéo</span>
                </>
              ) : (
                <PhotoVariantImage
                  className="detail-itinerary-gallery__image"
                  src={item.url}
                  size="medium"
                  alt={item.description || item.title || ''}
                  loading="lazy"
                  decoding="async"
                />
              )}
              {item.title ? <span className="detail-itinerary-gallery__caption">{item.title}</span> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function OverviewSection({ preview }: { preview: PreviewData }) {
  const [expanded, setExpanded] = useState(false);
  // Sur papier, rien ne reste replié.
  const printing = usePrinting();
  const open = expanded || printing;
  const summary = preview.summary || preview.description || preview.adaptedDescription;
  const fullText = preview.description || summary;
  const alternateText =
    preview.adaptedDescription &&
      preview.adaptedDescription !== fullText &&
      preview.adaptedDescription !== summary
      ? preview.adaptedDescription
      : '';
  const canRevealFull = Boolean(summary && fullText && summary !== fullText);
  const canClamp = !canRevealFull && summary.length > 340;
  const showToggle = canRevealFull || canClamp;
  const hasOverview = Boolean(summary || alternateText);
  const showExtendedText = open && canRevealFull;

  // S12 : plus de contrôle « Voir versions » désactivé-en-permanence (fausse
  // affordance) sur la surface read-only — l'historique des versions vit dans
  // l'éditeur (§98), pas dans le drawer.

  if (!hasOverview) {
    return null;
  }

  // Render the Markdown sibling (*_md) when present, else plain text. The md is passed explicitly
  // per call site (no fragile reverse-mapping by string equality). When a field has no *_md (it was
  // never Markdown-authored), md is '' and the plain text renders as a <p>.
  const renderCopy = (text: string, md: string, className: string) =>
    md
      ? <MarkdownContent markdown={md} className={className} />
      : <p className={className}>{text}</p>;

  return (
    <Section title="Description">
      <div className="detail-overview">
        <div className="detail-overview__copy">
          {summary && renderCopy(
            summary, preview.summaryMd,
            `detail-overview__lead${!open && showToggle ? ' detail-overview__lead--clamped' : ''}`,
          )}
          {showExtendedText && (
            <>
              <span className="detail-overview__separator" aria-hidden="true" />
              {renderCopy(fullText, preview.descriptionMd, 'detail-overview__body')}
            </>
          )}
          {open && alternateText && renderCopy(alternateText, preview.adaptedDescriptionMd, 'detail-overview__support')}
        </div>
        {showToggle && !printing && (
          <button
            type="button"
            className="detail-expand-button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
          >
            {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            {expanded ? 'Voir moins' : 'Lire la suite'}
          </button>
        )}
      </div>
    </Section>
  );
}

function TeamNotesSection({
  objectId,
  notes,
}: {
  objectId: string;
  notes: PrivateNoteEntry[];
}) {
  const addNoteMutation = useAddObjectPrivateNoteMutation(objectId);
  const updateNoteMutation = useUpdateObjectPrivateNoteMutation(objectId);
  const deleteNoteMutation = useDeleteObjectPrivateNoteMutation(objectId);
  const writeAccessQuery = useObjectPrivateNoteWriteAccessQuery(objectId);
  const sessionUserName = useSessionStore((state) => state.userName);
  const sessionUserId = useSessionStore((state) => state.userId);
  const sessionEmail = useSessionStore((state) => state.email);
  const sessionRole = useSessionStore((state) => state.role);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftCategory, setDraftCategory] = useState<PrivateNoteEntry['category']>('general');
  const [draftPinned, setDraftPinned] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [createdNotes, setCreatedNotes] = useState<PrivateNoteEntry[]>([]);
  const [editedNotes, setEditedNotes] = useState<Record<string, PrivateNoteEntry>>({});
  const [deletedNoteIds, setDeletedNoteIds] = useState<Set<string>>(new Set());
  const [showAllNotes, setShowAllNotes] = useState(false);
  const [openMenuNoteId, setOpenMenuNoteId] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editCategory, setEditCategory] = useState<PrivateNoteEntry['category']>('general');
  const [editPinned, setEditPinned] = useState(false);
  const [editErrorMessage, setEditErrorMessage] = useState('');
  const [viewingNote, setViewingNote] = useState<PrivateNoteEntry | null>(null);

  useEffect(() => {
    setComposerOpen(false);
    setDraft('');
    setDraftCategory('general');
    setDraftPinned(false);
    setErrorMessage('');
    setCreatedNotes([]);
    setEditedNotes({});
    setDeletedNoteIds(new Set());
    setShowAllNotes(false);
    setOpenMenuNoteId(null);
    setEditingNoteId(null);
    setEditDraft('');
    setEditCategory('general');
    setEditPinned(false);
    setEditErrorMessage('');
    setViewingNote(null);
  }, [objectId]);

  const mergedNotes = useMemo(() => {
    const deletedIds = deletedNoteIds;
    const baseNotes = [...createdNotes, ...notes]
      .filter((note) => !deletedIds.has(note.id))
      .map((note) => editedNotes[note.id] ?? note);

    return dedupeNotes(baseNotes);
  }, [createdNotes, deletedNoteIds, editedNotes, notes]);
  const totalNoteCount = mergedNotes.length;
  const displayedNotes = showAllNotes ? mergedNotes.slice(0, 10) : mergedNotes.slice(0, 3);
  const hiddenNoteCount = Math.max(totalNoteCount - displayedNotes.length, 0);

  const hasContent = mergedNotes.length > 0;
  const canWriteNotes = writeAccessQuery.data === true;
  const noteAccessKnown = writeAccessQuery.isSuccess || writeAccessQuery.isError;

  if (noteAccessKnown && !canWriteNotes && !hasContent) {
    return null;
  }

  const canEditNote = (note: PrivateNoteEntry) =>
    note.canEdit
    || note.createdById === sessionUserId
    || sessionRole === 'super_admin'
    || sessionRole === 'owner';

  const canDeleteNote = (note: PrivateNoteEntry) =>
    note.canDelete
    || sessionRole === 'super_admin'
    || sessionRole === 'owner';

  const handleExport = () => {
    if (!mergedNotes.length || typeof window === 'undefined') {
      return;
    }

    const csv = buildNotesCsv(mergedNotes);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeObjectId = objectId.replace(/[^a-zA-Z0-9_-]+/g, '-');
    link.href = url;
    link.download = `notes-internes-${safeObjectId}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const startEditingNote = (note: PrivateNoteEntry) => {
    setEditingNoteId(note.id);
    setOpenMenuNoteId(null);
    setEditDraft(note.body);
    setEditCategory(note.category);
    setEditPinned(note.isPinned);
    setEditErrorMessage('');
  };

  const cancelEditingNote = () => {
    setEditingNoteId(null);
    setEditDraft('');
    setEditCategory('general');
    setEditPinned(false);
    setEditErrorMessage('');
  };

  const handleSubmit = async () => {
    const value = draft.trim();
    if (!value) {
      return;
    }

    setErrorMessage('');

    try {
      const createdNote = await addNoteMutation.mutateAsync({
        body: value,
        category: draftCategory,
        isPinned: draftPinned,
      });
      setCreatedNotes((current) =>
        dedupeNotes([
          {
            id: createdNote.id,
            body: createdNote.body,
            audience: createdNote.audience,
            category: createdNote.category,
            isPinned: createdNote.is_pinned,
            isArchived: createdNote.is_archived,
            canEdit: true,
            canDelete: sessionRole === 'super_admin' || sessionRole === 'owner',
            language: createdNote.lang ?? '',
            createdAt: createdNote.created_at,
            updatedAt: createdNote.updated_at,
            createdById: createdNote.created_by?.id ?? sessionUserId ?? '',
            createdByName: createdNote.created_by?.display_name ?? sessionUserName ?? '',
            createdByEmail: createdNote.created_by?.email ?? sessionEmail ?? '',
            createdByAvatarUrl: createdNote.created_by?.avatar_url ?? '',
          },
          ...current,
        ]),
      );
      setDraft('');
      setDraftCategory('general');
      setDraftPinned(false);
      setComposerOpen(false);
    } catch (error) {
      const message = strictErrorMessage(error, "Impossible d'enregistrer cette note pour le moment.");
      setErrorMessage(message);
    }
  };

  const handleSaveNote = async (note: PrivateNoteEntry) => {
    const value = editDraft.trim();
    if (!value) {
      return;
    }

    setEditErrorMessage('');

    try {
      const updatedNote = await updateNoteMutation.mutateAsync({
        noteId: note.id,
        body: value,
        category: editCategory,
        isPinned: editPinned,
        isArchived: note.isArchived,
      });

      setEditedNotes((current) => ({
        ...current,
        [note.id]: {
          ...note,
          body: updatedNote.body,
          category: updatedNote.category,
          isPinned: updatedNote.is_pinned,
          isArchived: updatedNote.is_archived,
          updatedAt: updatedNote.updated_at,
          audience: updatedNote.audience,
          canEdit: note.canEdit,
          canDelete: note.canDelete,
        },
      }));
      cancelEditingNote();
    } catch (error) {
      const message = strictErrorMessage(error, "Impossible de modifier cette note pour le moment.");
      setEditErrorMessage(message);
    }
  };

  const handleArchiveToggle = async (note: PrivateNoteEntry) => {
    setEditErrorMessage('');
    setOpenMenuNoteId(null);

    try {
      const updatedNote = await updateNoteMutation.mutateAsync({
        noteId: note.id,
        body: note.body,
        category: note.category,
        isPinned: note.isPinned,
        isArchived: !note.isArchived,
      });

      setEditedNotes((current) => ({
        ...current,
        [note.id]: {
          ...note,
          isArchived: updatedNote.is_archived,
          updatedAt: updatedNote.updated_at,
        },
      }));
    } catch (error) {
      const message = strictErrorMessage(error, "Impossible d'archiver cette note pour le moment.");
      setEditErrorMessage(message);
    }
  };

  const handleDeleteNote = async (note: PrivateNoteEntry) => {
    if (typeof window !== 'undefined' && !window.confirm('Supprimer cette note interne ?')) {
      return;
    }

    setEditErrorMessage('');
    setOpenMenuNoteId(null);

    try {
      await deleteNoteMutation.mutateAsync(note.id);
      setDeletedNoteIds((current) => new Set([...current, note.id]));
      setEditedNotes((current) => {
        if (!(note.id in current)) {
          return current;
        }

        const next = { ...current };
        delete next[note.id];
        return next;
      });
      if (editingNoteId === note.id) {
        cancelEditingNote();
      }
    } catch (error) {
      const message = strictErrorMessage(error, "Impossible de supprimer cette note pour le moment.");
      setEditErrorMessage(message);
    }
  };

  return (
    <Section id="detail-section-notes" title="Informations équipe" restricted>
      <div className="detail-team-notes">
        {!noteAccessKnown && !hasContent ? (
          <span className="detail-team-notes__hint">Chargement des notes internes...</span>
        ) : null}
        {hasContent ? (
          <>
            <div className="detail-team-notes__toolbar">
              {totalNoteCount > 3 ? (
                <button
                  type="button"
                  className="detail-team-notes__utility"
                  onClick={() => setShowAllNotes((value) => !value)}
                >
                  {showAllNotes ? 'Voir moins' : `Voir plus (${hiddenNoteCount})`}
                </button>
              ) : <span />}
            </div>
            <div className="detail-team-notes__list">
              {displayedNotes.map((note) => (
              <article
                key={`${note.id}-${note.createdAt}`}
                className={`detail-team-note${note.isArchived ? ' detail-team-note--archived' : ''}${openMenuNoteId === note.id ? ' detail-team-note--menu-open' : ''}`}
              >
                <div className="detail-team-note__row">
                  <button
                    type="button"
                    className="detail-team-note__preview"
                    aria-label="Afficher la note complete"
                    onClick={() => {
                      setOpenMenuNoteId(null);
                      setViewingNote(note);
                    }}
                  >
                    <span
                      className={`detail-team-note__avatar detail-team-note__avatar--${NOTE_CATEGORY_META[note.category].tone}`}
                      aria-hidden="true"
                    >
                      {(() => {
                        const NoteIcon = getNoteCategoryIcon(note.category);
                        return <NoteIcon size={14} />;
                      })()}
                    </span>
                    <p className="detail-team-note__line">
                      {note.isPinned && (
                        <DetailTooltip content="Note epinglee">
                          <span className="detail-team-note__pin">
                            <Pin size={10} />
                          </span>
                        </DetailTooltip>
                      )}
                      {formatNoteDate(note.createdAt) && (
                        <time className="detail-team-note__date" dateTime={note.createdAt}>
                          {formatNoteDate(note.createdAt)}
                        </time>
                      )}
                      <span className="detail-team-note__separator" aria-hidden="true">-</span>
                      <TeamNoteAuthorByline note={note} />
                      <span className="detail-team-note__separator" aria-hidden="true">-</span>
                      <span className="detail-team-note__excerpt">{getNoteExcerpt(note)}</span>
                      {isNoteExcerptTruncated(note) && (
                        <span className="detail-team-note__more" aria-hidden="true">Voir plus</span>
                      )}
                    </p>
                  </button>
                    {(canEditNote(note) || canDeleteNote(note)) && (
                      <div className="detail-team-note__menu-shell">
                        <button
                          type="button"
                          className="detail-team-note__menu-trigger"
                          aria-label="Actions de la note"
                          aria-expanded={openMenuNoteId === note.id}
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpenMenuNoteId((current) => (current === note.id ? null : note.id));
                          }}
                        >
                          ...
                        </button>
                        {openMenuNoteId === note.id && (
                          <div className="detail-team-note__menu">
                            {canEditNote(note) && (
                              <button
                                type="button"
                                className="detail-team-note__menu-item"
                                onClick={() => startEditingNote(note)}
                              >
                                <Pencil size={14} />
                                Modifier
                              </button>
                            )}
                            {canEditNote(note) && (
                              <button
                                type="button"
                                className="detail-team-note__menu-item"
                                onClick={() => handleArchiveToggle(note)}
                              >
                                <Archive size={14} />
                                {note.isArchived ? 'Restaurer' : 'Archiver'}
                              </button>
                            )}
                            {canDeleteNote(note) && (
                              <button
                                type="button"
                                className="detail-team-note__menu-item detail-team-note__menu-item--danger"
                                onClick={() => handleDeleteNote(note)}
                                disabled={deleteNoteMutation.isPending}
                              >
                                {deleteNoteMutation.isPending ? (
                                  <Loader2 size={14} className="detail-team-notes__spinner" />
                                ) : (
                                  <Trash2 size={14} />
                                )}
                                Supprimer
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                </div>
                {editingNoteId === note.id && (
                  <div className="detail-team-note__content">
                    <div className="detail-team-note__editor">
                      <div className="detail-team-notes__controls">
                        <select
                          className="detail-team-notes__select"
                          value={editCategory}
                          onChange={(event) => setEditCategory(event.target.value as PrivateNoteEntry['category'])}
                          aria-label="Importance de la note"
                        >
                          {Object.entries(NOTE_CATEGORY_META).map(([key, meta]) => (
                            <option key={key} value={key}>
                              {meta.label}
                            </option>
                          ))}
                        </select>
                        <label className="detail-team-notes__checkbox">
                          <input
                            type="checkbox"
                            checked={editPinned}
                            onChange={(event) => setEditPinned(event.target.checked)}
                          />
                          <span>Epingler</span>
                        </label>
                      </div>
                      <textarea
                        className="detail-team-notes__input detail-team-notes__input--compact"
                        value={editDraft}
                        onChange={(event) => {
                          setEditDraft(event.target.value);
                          if (editErrorMessage) {
                            setEditErrorMessage('');
                          }
                        }}
                        rows={4}
                        placeholder="Modifier cette note interne."
                      />
                      {editErrorMessage && <p className="detail-team-notes__error">{editErrorMessage}</p>}
                      <div className="detail-team-note__actions">
                        <button
                          type="button"
                          className="detail-team-notes__utility"
                          onClick={cancelEditingNote}
                        >
                          Annuler
                        </button>
                        <button
                          type="button"
                          className="detail-team-notes__utility detail-team-notes__utility--primary"
                          onClick={() => handleSaveNote(note)}
                          disabled={!editDraft.trim() || updateNoteMutation.isPending}
                        >
                          {updateNoteMutation.isPending && editingNoteId === note.id ? (
                            <Loader2 size={14} className="detail-team-notes__spinner" />
                          ) : (
                            <Pencil size={14} />
                          )}
                          Enregistrer
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </article>
              ))}
            </div>
            {showAllNotes && totalNoteCount > 10 && (
              <p className="detail-team-notes__hint">10 notes les plus recentes affichees.</p>
            )}
            {editErrorMessage && !editingNoteId && (
              <p className="detail-team-notes__error">{editErrorMessage}</p>
            )}
          </>
        ) : noteAccessKnown ? (
          <p className="detail-team-notes__empty">Aucune information interne pour le moment.</p>
        ) : null}

        <div className="detail-team-notes__composer">
          {composerOpen && canWriteNotes ? (
            <div className="detail-team-notes__editor">
              <div className="detail-team-notes__controls">
                <select
                  className="detail-team-notes__select"
                  value={draftCategory}
                  onChange={(event) => setDraftCategory(event.target.value as PrivateNoteEntry['category'])}
                  aria-label="Importance de la note"
                >
                  {Object.entries(NOTE_CATEGORY_META).map(([key, meta]) => (
                    <option key={key} value={key}>
                      {meta.label}
                    </option>
                  ))}
                </select>
                <label className="detail-team-notes__checkbox">
                  <input
                    type="checkbox"
                    checked={draftPinned}
                    onChange={(event) => setDraftPinned(event.target.checked)}
                  />
                  <span>Epingler</span>
                </label>
              </div>
              <textarea
                className="detail-team-notes__input"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (errorMessage) {
                    setErrorMessage('');
                  }
                }}
                placeholder="Ajouter une information utile pour l'equipe."
                rows={4}
              />
              {errorMessage && <p className="detail-team-notes__error">{errorMessage}</p>}
              <div className="detail-team-notes__actions">
                <button
                  type="button"
                  className="detail-team-notes__button detail-team-notes__button--ghost"
                  onClick={() => {
                    setComposerOpen(false);
                    setDraft('');
                    setErrorMessage('');
                  }}
                >
                  Annuler
                </button>
                <button
                  type="button"
                  className="detail-team-notes__button detail-team-notes__button--primary"
                  onClick={handleSubmit}
                  disabled={!draft.trim() || addNoteMutation.isPending}
                >
                  {addNoteMutation.isPending ? (
                    <Loader2 size={16} className="detail-team-notes__spinner" />
                  ) : (
                    <Plus size={16} />
                  )}
                  Enregistrer
                </button>
              </div>
            </div>
          ) : canWriteNotes ? (
            <div className="detail-team-notes__footer">
              <button
                type="button"
                className="detail-team-notes__button detail-team-notes__button--inline"
                onClick={() => setComposerOpen(true)}
              >
                <Plus size={16} />
                Ajouter une note
              </button>
              {hasContent && (
                <DetailTooltip content="Exporter les notes">
                  <button
                    type="button"
                    className="detail-team-notes__utility detail-team-notes__utility--icon"
                    onClick={handleExport}
                    aria-label="Exporter les notes"
                  >
                    <Download size={15} />
                  </button>
                </DetailTooltip>
              )}
            </div>
          ) : hasContent ? (
            <div className="detail-team-notes__footer detail-team-notes__footer--end">
              <DetailTooltip content="Exporter les notes">
                <button
                  type="button"
                  className="detail-team-notes__utility detail-team-notes__utility--icon"
                  onClick={handleExport}
                  aria-label="Exporter les notes"
                >
                  <Download size={15} />
                </button>
              </DetailTooltip>
            </div>
          ) : null}
        </div>
      </div>
      <TeamNoteDetailDialog
        note={viewingNote}
        open={viewingNote !== null}
        onOpenChange={(open) => {
          if (!open) {
            setViewingNote(null);
          }
        }}
      />
    </Section>
  );
}

/**
 * Logo d'un label, rendu DEVANT son libelle — jamais a la place. Trois raisons
 * de ne pas basculer en logo-seul : les classements par etoiles n'ont pas de
 * logo par nature, les labels dont le kit officiel manque encore non plus, et
 * un logo est muet pour un lecteur d'ecran. Le libelle porte donc toujours le
 * sens ; l'image est purement decorative (`alt=""`).
 *
 * Un 404 sur le fichier (lien casse, bucket purge) retire l'image et laisse le
 * libelle seul : la chip reste lisible au lieu d'afficher une icone brisee.
 */
function DistinctionLogo({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return null;
  }

  return (
    <img
      className="detail-chip__logo"
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

interface DistinctionDetail {
  label: string;
  meta: string;
  lines: string[];
  entries?: Array<{ id: string; label: string; lines: string[] }>;
}

function splitLines(text: string | undefined): string[] {
  return (text ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
}

function DistinctionDetailDialog({
  detail,
  onOpenChange,
}: {
  detail: DistinctionDetail | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={detail !== null} onOpenChange={onOpenChange}>
      <DialogContent className="detail-distinction-dialog max-w-md">
        <DialogTitle>{detail?.label ?? ''}</DialogTitle>
        <DialogDescription className="sr-only">{detail?.meta || 'Détail de la distinction.'}</DialogDescription>
        {detail ? (
          <div className="detail-distinction-dialog__body">
            {detail.meta ? <p className="detail-distinction-dialog__meta">{detail.meta}</p> : null}
            {detail.entries ? (
              <ul className="detail-distinction-dialog__list">
                {detail.entries.map((entry) => (
                  <li key={entry.id}>
                    <span>{entry.label}</span>
                    {entry.lines.map((line) => (
                      <p key={line} className="detail-distinction-dialog__sub">{line}</p>
                    ))}
                  </li>
                ))}
              </ul>
            ) : null}
            {detail.lines.length > 1 ? (
              <ul className="detail-distinction-dialog__list">
                {detail.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : detail.lines.length === 1 ? (
              <p className="detail-distinction-dialog__text">{detail.lines[0]}</p>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function TaxonomySection({ groups }: { groups: TaxonomyGroup[] }) {
  const [detail, setDetail] = useState<DistinctionDetail | null>(null);

  if (!groups.length) {
    return null;
  }

  const sortedGroups = [...groups].sort((left, right) => {
    const leftPriority = getDistinctionGroupMeta(left.key).priority;
    const rightPriority = getDistinctionGroupMeta(right.key).priority;

    if (leftPriority !== rightPriority) {
      return leftPriority - rightPriority;
    }

    return left.title.localeCompare(right.title, 'fr', { sensitivity: 'base' });
  });

  const openDetail = (item: TaxonomyItem) => {
    setDetail({ label: item.label, meta: item.meta, lines: splitLines(item.description) });
  };

  const openTheme = (theme: string, actions: TaxonomyItem[]) => {
    setDetail({
      label: theme,
      meta: `${actions.length} engagement${actions.length > 1 ? 's' : ''}`,
      lines: [],
      entries: actions.map((action) => ({ id: action.id, label: action.label, lines: splitLines(action.description) })),
    });
  };

  return (
    <Section title="Distinctions">
      {/*
        Compact, single-altitude layout: every distinction is a chip grouped by
        family. Long sustainability-action prose lives behind a detail modal
        (`detail-chip--has-detail`), never dumped inline — keeps the section light.
      */}
      <div className="detail-distinction-grid">
        {sortedGroups.map((group) => {
          const meta = getDistinctionGroupMeta(group.key);
          const Icon = meta.icon;
          // Audit 3.4 : les actions durables se comptent par thème, leur détail s'ouvre au clic.
          const themes = new globalThis.Map<string, TaxonomyItem[]>();
          group.items.forEach((item) => {
            if (item.theme) themes.set(item.theme, [...(themes.get(item.theme) ?? []), item]);
          });

          return (
            <div key={group.key} className={`detail-distinction-group detail-distinction-group--${meta.tone}`}>
              <div className="detail-distinction-group__header">
                <span className={`detail-distinction-group__icon detail-distinction-group__icon--${meta.tone}`} aria-hidden="true">
                  <Icon size={14} />
                </span>
                <span className="detail-distinction-group__title">{meta.title}</span>
              </div>
              <div className="detail-chip-strip">
                {group.items.filter((item) => !item.theme).map((item) => {
                  const chipClass = `detail-chip detail-chip--distinction detail-chip--distinction-${meta.tone}`;

                  if (item.description) {
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`${chipClass} detail-chip--has-detail`}
                        onClick={() => openDetail(item)}
                      >
                        <DistinctionLogo src={item.iconUrl} />
                        <span>{item.label}</span>
                        <Info size={12} aria-hidden="true" />
                        <span className="sr-only">, voir le détail</span>
                      </button>
                    );
                  }

                  // Short-meta chips (labels/classifications): focusable + named so the
                  // meta (status/dates) reaches keyboard and screen-reader users, not only hover.
                  if (item.meta) {
                    return (
                      <DetailTooltip key={item.id} content={item.meta}>
                        <span className={chipClass} tabIndex={0} aria-label={`${item.label}, ${item.meta}`}>
                          <DistinctionLogo src={item.iconUrl} />
                          {item.label}
                        </span>
                      </DetailTooltip>
                    );
                  }

                  return (
                    <span key={item.id} className={chipClass}>
                      <DistinctionLogo src={item.iconUrl} />
                      {item.label}
                    </span>
                  );
                })}
                {[...themes].map(([theme, actions]) => (
                  <button
                    key={theme}
                    type="button"
                    className={`detail-chip detail-chip--distinction detail-chip--distinction-${meta.tone} detail-chip--has-detail detail-chip--theme`}
                    onClick={() => openTheme(theme, actions)}
                  >
                    <span>{theme}</span>
                    <span className="detail-chip__count">{actions.length}</span>
                    <Info size={12} aria-hidden="true" />
                    <span className="sr-only">, voir le détail</span>
                  </button>
                ))}
              </div>
              {themes.size > 0 ? (
                // Sur papier, rien ne s'ouvre au clic : la liste complète s'imprime.
                <ul className="detail-theme-print">
                  {[...themes].map(([theme, actions]) => (
                    <li key={theme}>
                      {theme} : {actions.map((action) => action.label).join(' · ')}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>
      <DistinctionDetailDialog
        detail={detail}
        onOpenChange={(open) => {
          if (!open) {
            setDetail(null);
          }
        }}
      />
    </Section>
  );
}

function organizationInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) {
    return '?';
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0]!}${parts[1]![0]!}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

/** Rôles d'organisation (ref_org_role) en français ; un autre lien garde son libellé. */
const ORG_ROLE_LABEL: Record<string, string> = { publisher: 'Éditeur', contributor: 'Contributeur', reader: 'Lecteur' };

function LocationMapSection({ preview }: { preview: PreviewData }) {
  const location = preview.location;
  const { still, capture } = useMapPrintStill(location?.latitude != null && location.longitude != null
    ? [[location.longitude, location.latitude]] : []);

  if (!location || location.latitude == null || location.longitude == null) {
    return null;
  }

  const markerSrc = `/markers/${getMarkerImageId(preview.typeCode)}.png`;
  const mapsHref = getGoogleMapsSearchUrl(location);
  const addressLine = [location.address, location.lieuDit, [location.postcode, location.city].filter(Boolean).join(' ')]
    .filter((part) => Boolean(part?.trim()))
    .join(', ')
    || location.label;

  return (
    <Section
      title="Plan d’accès"
      aside
      headerExtra={(
        <a className="detail-section__link" href={mapsHref} target="_blank" rel="noreferrer">
          Ouvrir &gt;
        </a>
      )}
    >
      <div className="detail-map-card detail-map-card--compact">
        <div className="detail-map-card__canvas detail-map-card__canvas--short">
          {/* Sans reuseMaps : une carte recyclée garde les options de qui l’a créée, sans son image. */}
          <Map
            mapStyle={DEFAULT_APP_MAP_STYLE}
            canvasContextAttributes={{ preserveDrawingBuffer: true }}
            onIdle={(event) => capture(event.target)}
            initialViewState={{
              longitude: location.longitude,
              latitude: location.latitude,
              zoom: 15,
            }}
            attributionControl={false}
            scrollZoom
            dragPan
            dragRotate={false}
            doubleClickZoom
            touchZoomRotate
            keyboard
            style={{ width: '100%', height: '100%' }}
          >
            <Marker longitude={location.longitude} latitude={location.latitude} anchor="bottom">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="detail-map-pin" src={markerSrc} alt="" aria-hidden="true" />
            </Marker>
            <NavigationControl position="bottom-right" showCompass={false} visualizePitch={false} />
          </Map>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <MapPrintStill still={still} renderPoint={() => <img className="detail-map-pin" src={markerSrc} alt="" />} />
        </div>
        <div className="detail-map-card__body detail-map-card__body--stacked">
          <div className="detail-map-card__address detail-map-card__address--muted">
            <p className="detail-map-card__address-line">{addressLine}</p>
          </div>
          <div className="detail-map-card__actions detail-map-card__actions--row">
            <a
              className="detail-map-link"
              href={mapsHref}
              target="_blank"
              rel="noreferrer"
              aria-label="Ouvrir dans Google Maps"
            >
              <MapPinned size={16} />
              Google Maps
            </a>
            <a
              className="detail-map-link detail-map-link--accent"
              href={getGoogleMapsDirectionsUrl(location)}
              target="_blank"
              rel="noreferrer"
            >
              <Navigation size={16} />
              Itinéraire
            </a>
          </div>
        </div>
      </div>
    </Section>
  );
}

function CapacitySection({ capacities }: { capacities: CapacityItem[] }) {
  return <KpiStrip stats={toCapacityStats(capacities).slice(0, 4)} />;
}

function AmenitiesSection({
  amenities,
  environmentGroup,
}: {
  amenities: ParsedAmenityItem[];
  environmentGroup: TaxonomyGroup | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const printing = usePrinting();
  const open = expanded || printing;
  const amenitiesRootRef = useRef<HTMLDivElement>(null);
  const featureMeasureRef = useRef<HTMLDivElement>(null);
  const chipMeasureRef = useRef<HTMLDivElement>(null);
  const [lineClamp, setLineClamp] = useState({
    featureVisibleCount: 0,
    chipVisibleCount: 0,
    showToggle: false,
  });
  const hasEnvironment = Boolean(environmentGroup?.items.length);
  const sortedAmenities = sortAmenities(amenities);
  const featuredAmenities = sortedAmenities.filter((item) => item.iconUrl);
  const plainAmenities = sortedAmenities.filter((item) => !item.iconUrl);
  const amenitySignature = sortedAmenities.map((item) => item.id).join('|');

  const remeasureLineClamp = useCallback(() => {
    setLineClamp(
      measureAmenitiesLineClamp(featureMeasureRef.current, chipMeasureRef.current),
    );
  }, []);

  useLayoutEffect(() => {
    remeasureLineClamp();
  }, [amenitySignature, remeasureLineClamp]);

  useLayoutEffect(() => {
    const root = amenitiesRootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver(() => {
      remeasureLineClamp();
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [amenitySignature, remeasureLineClamp]);

  useEffect(() => {
    setExpanded(false);
  }, [amenitySignature]);

  if (!amenities.length && !hasEnvironment) {
    return null;
  }

  const showToggle = lineClamp.showToggle;
  const visibleFeatured =
    open || !showToggle
      ? featuredAmenities
      : featuredAmenities.slice(0, lineClamp.featureVisibleCount);
  const visiblePlain =
    open || !showToggle ? plainAmenities : plainAmenities.slice(0, lineClamp.chipVisibleCount);

  return (
    <Section id="detail-section-amenities" title="Équipements">
      {amenities.length > 0 ? (
        <div className="detail-amenities" ref={amenitiesRootRef}>
          <div className="detail-amenities__measure" aria-hidden="true">
            {featuredAmenities.length > 0 ? (
              <div ref={featureMeasureRef} className="detail-feature-grid">
                {featuredAmenities.map((amenity) => (
                  <div key={`measure-feature-${amenity.id}`} className="detail-feature-card">
                    <span className="detail-feature-card__icon" aria-hidden="true">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={amenity.iconUrl} alt="" />
                    </span>
                    <strong>{amenity.label}</strong>
                  </div>
                ))}
              </div>
            ) : null}
            {plainAmenities.length > 0 ? (
              <div ref={chipMeasureRef} className="detail-chip-strip detail-chip-strip--compact">
                {plainAmenities.map((amenity) => (
                  <span
                    key={`measure-chip-${amenity.id}`}
                    className="detail-chip detail-chip--soft detail-chip--equipment"
                  >
                    {amenity.label}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          {visibleFeatured.length > 0 && (
            <div className="detail-feature-grid">
              {visibleFeatured.map((amenity) => (
                <div key={amenity.id} className="detail-feature-card">
                  <span className="detail-feature-card__icon" aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={amenity.iconUrl} alt="" />
                  </span>
                  <strong>{amenity.label}</strong>
                </div>
              ))}
            </div>
          )}
          {visiblePlain.length > 0 && (
            <div className="detail-chip-strip detail-chip-strip--compact">
              {visiblePlain.map((amenity) => (
                <span key={amenity.id} className="detail-chip detail-chip--soft detail-chip--equipment">
                  {amenity.label}
                </span>
              ))}
            </div>
          )}
          {showToggle && !printing ? (
            <button
              type="button"
              className="detail-expand-button"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
            >
              {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              {expanded ? 'Voir moins' : 'Voir tous les équipements'}
            </button>
          ) : null}
        </div>
      ) : null}
      {hasEnvironment ? (
        <div className="detail-cadre-env">
          <h4 className="detail-cadre-env__title">Cadre & environnement</h4>
          <div className="detail-chip-strip detail-chip-strip--compact">
            {environmentGroup!.items.map((item) => (
              <span key={item.id} className="detail-chip detail-chip--soft detail-chip--practical">
                {item.label}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </Section>
  );
}

function RoomList({ rooms, sleepDetails }: { rooms: RoomTypeItem[]; sleepDetails: string[] }) {
  if (!rooms.length) {
    return null;
  }

  const hasAnyDetail = sleepDetails.some(Boolean);
  const hasAnyQty = rooms.some((r) => r.quantity && r.quantity !== 'n/a');

  return (
    <Section title="Chambres">
      <table className="detail-rooms-table">
        <thead>
          <tr>
            <th scope="col">Type</th>
            {hasAnyDetail ? <th scope="col">Couchages</th> : null}
            {hasAnyQty ? <th scope="col" className="detail-rooms-table__num">Unités</th> : null}
            <th scope="col">Équipements</th>
          </tr>
        </thead>
        <tbody>
          {rooms.map((room, index) => {
            return (
              <tr key={`${room.id}-${index}`}>
                <td>
                  <strong>{room.name}</strong>
                </td>
                {hasAnyDetail ? <td data-label="Couchages">{sleepDetails[index] || '—'}</td> : null}
                {hasAnyQty ? (
                  <td data-label="Unités" className="detail-rooms-table__num">
                    {room.quantity && room.quantity !== 'n/a' ? room.quantity : '—'}
                  </td>
                ) : null}
                <td data-label="Équipements">
                  {room.amenities.length > 0 ? (
                    <div className="detail-chip-strip">
                      {room.amenities.slice(0, 4).map((amenity) => (
                        <span key={`${room.id}-${amenity}`} className="detail-chip detail-chip--soft">
                          {amenity}
                        </span>
                      ))}
                      {room.amenities.length > 4 ? (
                        <span className="detail-chip detail-chip--soft">+{room.amenities.length - 4}</span>
                      ) : null}
                    </div>
                  ) : (
                    <span className="detail-rooms-table__dim">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Section>
  );
}

function MeetingRoomList({ rooms }: { rooms: MeetingRoomItem[] }) {
  if (!rooms.length) {
    return null;
  }

  return (
    <Section title="Réunions et événements">
      <div className="detail-mice-grid">
        {rooms.map((room) => {
          const caps: Array<{ label: string; value: string }> = [];
          if (room.areaM2 !== 'n/a') caps.push({ label: 'Surface', value: `${room.areaM2} m²` });
          if (room.capacityTheatre !== 'n/a') caps.push({ label: 'Théâtre', value: room.capacityTheatre });
          if (room.capacityClassroom !== 'n/a') caps.push({ label: 'Classe', value: room.capacityClassroom });
          if (room.capacityBoardroom !== 'n/a') caps.push({ label: 'Conseil', value: room.capacityBoardroom });
          if (room.capacityU !== 'n/a') caps.push({ label: 'U', value: room.capacityU });

          return (
            <article key={room.id} className="detail-mice">
              <h4 className="detail-mice__name">{room.name}</h4>
              {caps.length > 0 ? (
                <div className="detail-mice__caps">
                  {caps.map((cap) => (
                    <span key={`${room.id}-${cap.label}`}>
                      {cap.label} <strong>{cap.value}</strong>
                    </span>
                  ))}
                </div>
              ) : null}
              {room.equipment.length > 0 ? (
                <div className="detail-chip-strip detail-mice__equip">
                  {room.equipment.slice(0, 4).map((equipment) => (
                    <span key={`${room.id}-${equipment}`} className="detail-chip detail-chip--soft">
                      {equipment}
                    </span>
                  ))}
                  {room.equipment.length > 4 ? (
                    <span className="detail-chip detail-chip--soft">+{room.equipment.length - 4}</span>
                  ) : null}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </Section>
  );
}

const OPENING_WEEKDAYS = [
  { key: 'monday', short: 'Lun' },
  { key: 'tuesday', short: 'Mar' },
  { key: 'wednesday', short: 'Mer' },
  { key: 'thursday', short: 'Jeu' },
  { key: 'friday', short: 'Ven' },
  { key: 'saturday', short: 'Sam' },
  { key: 'sunday', short: 'Dim' },
] as const;

type OpeningWeekdayKey = (typeof OPENING_WEEKDAYS)[number]['key'];

interface OpeningWeekRow {
  key: OpeningWeekdayKey;
  label: string;
  /** Open with no `slots` = open, times not given. */
  open: boolean;
  slots: string[];
}

function normalizeOpeningText(value: string): string {
  return stripCombiningMarks(value
    .trim()
    .toLowerCase());
}

function normalizeWeekdayKey(value: string): OpeningWeekdayKey | null {
  const normalized = normalizeOpeningText(value);
  const map: Record<string, OpeningWeekdayKey> = {
    monday: 'monday',
    mon: 'monday',
    lundi: 'monday',
    lun: 'monday',
    tuesday: 'tuesday',
    tue: 'tuesday',
    mardi: 'tuesday',
    mar: 'tuesday',
    wednesday: 'wednesday',
    wed: 'wednesday',
    mercredi: 'wednesday',
    mer: 'wednesday',
    thursday: 'thursday',
    thu: 'thursday',
    jeudi: 'thursday',
    jeu: 'thursday',
    friday: 'friday',
    fri: 'friday',
    vendredi: 'friday',
    ven: 'friday',
    saturday: 'saturday',
    sat: 'saturday',
    samedi: 'saturday',
    sam: 'saturday',
    sunday: 'sunday',
    sun: 'sunday',
    dimanche: 'sunday',
    dim: 'sunday',
  };

  return map[normalized] ?? null;
}

/** Date courante dans le fuseau de l'établissement, indépendante de celui du navigateur. */
function getBusinessNow(timeZone: string): { isoDate: string; weekday: OpeningWeekdayKey; dateLabel: string } {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? '';
  const isoDate = `${part('year')}-${part('month')}-${part('day')}`;
  const dayIndex = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  const dateLabel = new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);

  return {
    isoDate,
    weekday: OPENING_WEEKDAYS[(dayIndex + 6) % 7].key,
    dateLabel: `${dateLabel.charAt(0).toUpperCase()}${dateLabel.slice(1)}`,
  };
}

function normalizeSlotLabel(slot: string): string {
  return slot
    .trim()
    .replace(/\s*->\s*/g, '–')
    .replace(/(\d{1,2}:\d{2})(?::\d{2})?\s*[-–]\s*(\d{1,2}:\d{2})(?::\d{2})?/g, (_, start, end) => `${start}–${end}`);
}

function formatSlots(slots: string[]): string {
  return slots
    .map((slot) => normalizeSlotLabel(slot)
      .replace(/(\d{1,2}):(\d{2})(?::\d{2})?/g, (_, hour: string, minute: string) => (
        `${hour.replace(/^0(?=[1-9])/, '')} h${minute === '00' ? '' : ` ${minute}`}`
      ))
      .replace(/\s*–\s*/g, ' – '))
    .join(' · ');
}

function dedupeStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function getOpeningRows(opening: OpeningItem): OpeningWeekRow[] {
  const slotsByDay = new globalThis.Map<OpeningWeekdayKey, string[]>();
  const addSlots = (key: OpeningWeekdayKey, slots: string[]) => {
    slotsByDay.set(key, dedupeStrings([...(slotsByDay.get(key) ?? []), ...slots.map(normalizeSlotLabel)]));
  };

  if (opening.weekdaySlots?.length) {
    for (const entry of opening.weekdaySlots) {
      const key = normalizeWeekdayKey(entry.weekday);
      if (key) {
        addSlots(key, entry.slots);
      }
    }
  } else {
    for (const weekday of opening.weekdays) {
      const key = normalizeWeekdayKey(weekday);
      if (key) {
        addSlots(key, opening.slots);
      }
    }
  }

  return OPENING_WEEKDAYS.map((weekday) => ({
    key: weekday.key,
    label: weekday.short,
    open: slotsByDay.has(weekday.key),
    slots: slotsByDay.get(weekday.key) ?? [],
  }));
}

function parseOpeningDate(value: string): string | null {
  const day = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(value ?? '')?.[1];
  if (!day) {
    return null;
  }

  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day) ? day : null;
}

/** Sans date, une période vaut toute l'année ; une saison annuelle porte `recurrence: 'cyclic'`. */
function getOpeningValidity(opening: OpeningItem, today: string) {
  const cyclic = opening.recurrence === 'cyclic';
  const start = parseOpeningDate(opening.startDate);
  const end = parseOpeningDate(opening.endDate);
  // Une saison annuelle peut passer le nouvel an : sa fin « précède » alors son début.
  const inverted = !cyclic && start !== null && end !== null && start > end;
  const invalid = Boolean((opening.startDate && !start) || (opening.endDate && !end));
  const dated = start !== null && end !== null && !inverted;
  // Dates illisibles ou inversées : on ne sait pas quand la période vaut.
  const unreadable = invalid || inverted;
  const outside = !unreadable
    && !isPeriodActiveOn({ ...opening, startDate: start ?? '', endDate: end ?? '' }, today);
  const format = (day: string) => new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    ...(cyclic ? {} : { year: 'numeric' as const }),
  }).format(new Date(`${day}T00:00:00Z`));

  let label = '';
  if (dated) {
    label = `Du ${format(start)} au ${format(end)}`;
  } else if (!inverted && start) {
    label = `À partir du ${format(start)}`;
  } else if (!inverted && end) {
    label = `Jusqu’au ${format(end)}`;
  }
  if (label && cyclic) label += ', chaque année';

  return { start, end, dated, outside, unreadable, label };
}

interface OpeningPlage {
  opening: OpeningItem;
  rows: OpeningWeekRow[];
  closed: Set<OpeningWeekdayKey>;
  validity: ReturnType<typeof getOpeningValidity>;
}

/** Une fermeture ne ferme que si ses dates se lisent et couvrent aujourd'hui (sans date : toujours). */
function isClosureInForce({ opening, validity }: OpeningPlage): boolean {
  return opening.isClosure && !validity.unreadable && !validity.outside;
}

/** Deux plages de même nature se croisent. Une date fixe dans une saison annuelle est une priorité voulue. */
function validitiesOverlap(left: OpeningPlage, right: OpeningPlage): boolean {
  if (!left.validity.dated || !right.validity.dated || left.opening.recurrence !== right.opening.recurrence) return false;
  const covers = (plage: OpeningPlage, day: string) =>
    isPeriodActiveOn({ ...plage.opening, startDate: plage.validity.start!, endDate: plage.validity.end! }, day);
  return covers(left, right.validity.start!) || covers(right, left.validity.start!);
}

function getClosedWeekdays(opening: OpeningItem): Set<OpeningWeekdayKey> {
  return new Set((opening.closedDays ?? [])
    .map(normalizeWeekdayKey)
    .filter((key): key is OpeningWeekdayKey => key !== null));
}

/** Un jour absent d'une plage n'est pas une fermeture : seuls les jours marqués fermés se lisent « Fermé ». */
function formatOpeningDay(row: OpeningWeekRow, closed: Set<OpeningWeekdayKey>, format: (slots: string[]) => string): string {
  if (row.open) return row.slots.length ? format(row.slots) : 'Ouvert';
  return closed.has(row.key) ? 'Fermé' : 'Pas de créneau';
}

function getOpeningTodayLine(plage: OpeningPlage, weekday: OpeningWeekdayKey, closureToday: boolean): string {
  const { opening, rows, closed, validity } = plage;
  if (validity.outside) return 'Hors période';
  if (opening.isClosure) return isClosureInForce(plage) ? 'Fermé' : 'Dates à vérifier';
  if (closureToday) return 'Fermé (fermeture en cours)';
  const row = rows.find((entry) => entry.key === weekday);
  if (row?.open) return row.slots.length ? formatSlots(row.slots) : 'Ouvert, horaires non précisés';
  // Créneaux sans aucun jour renseigné : on les montre sans les attribuer à un jour.
  if (!opening.weekdays.length && !opening.weekdaySlots?.length && opening.slots.length) return formatSlots(opening.slots);
  if (closed.has(weekday)) return 'Fermé';
  return closed.size || rows.some((entry) => entry.open) ? 'Pas de créneau ce jour' : 'Horaires non précisés';
}

function formatOpeningDaysLine({ rows, closed }: OpeningPlage): string {
  const list = (days: OpeningWeekRow[]) => days.map((row) => `${row.label}.`).join(' · ');
  const open = rows.filter((row) => row.open);
  if (open.length === 7) return 'Tous les jours';
  if (open.length) return list(open);
  return closed.size ? `Fermé : ${list(rows.filter((row) => closed.has(row.key)))}` : 'Jours non précisés';
}

function OpeningWeekTable({ plage, todayKey, label }: { plage: OpeningPlage; todayKey: OpeningWeekdayKey; label: string }) {
  return (
    <table className="detail-opening-week" aria-label={`Horaires de la semaine · ${label}`}>
      <tbody>
        {plage.rows.map((row) => (
          <tr key={row.key} className={cn('detail-opening-day', row.key === todayKey && 'detail-opening-day--today')}>
            <th scope="row">{row.label}</th>
            <td>{formatOpeningDay(row, plage.closed, formatSlots)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function OpeningStatusLine({ status }: { status: { open: boolean; label: string } }) {
  return (
    <p className="detail-opening-hero">
      <span className={cn('detail-opening-hero__pulse', !status.open && 'detail-opening-hero__pulse--closed')} aria-hidden="true" />
      <span className="detail-opening-hero__status">{status.label}</span>
    </p>
  );
}

function OpeningsAsideSection({
  id,
  openings,
  openNow,
  timeZone,
  callHref,
  onAddHours,
}: {
  id?: string;
  openings: OpeningItem[];
  openNow: boolean | null;
  timeZone: string;
  callHref?: string;
  onAddHours?: () => void;
}) {
  if (!openings.length) {
    return null;
  }

  // §5 : reste dans l'aside, mais porte désormais l'ancre `detail-section-hours`
  // vers laquelle pointe l'onglet « Horaires ».
  return (
    <Section id={id} title="Horaires" aside>
      <OpeningPeriodsCard openings={openings} openNow={openNow} timeZone={timeZone} callHref={callHref} onAddHours={onAddHours} />
    </Section>
  );
}

function OpeningPeriodsCard({ openings, openNow, timeZone, callHref, onAddHours }: {
  openings: OpeningItem[];
  openNow: boolean | null;
  timeZone: string;
  callHref?: string;
  onAddHours?: () => void;
}) {
  const now = getBusinessNow(timeZone);
  // Le papier ne se déplie pas : la semaine de chaque plage s'ouvre pour l'impression.
  const printing = usePrinting();
  const plages: OpeningPlage[] = openings.map((opening) => ({
    opening,
    rows: getOpeningRows(opening),
    closed: getClosedWeekdays(opening),
    validity: getOpeningValidity(opening, now.isoDate),
  }));
  // Une fermeture n'est pas une plage d'ouverture : ni « en cours », ni chevauchement.
  const services = plages.filter(({ opening }) => !opening.isClosure);
  const closureToday = plages.some(isClosureInForce);
  const hasUnknown = services.some(({ validity }) => !validity.dated);
  const hasOverlap = services.some((plage) => services.some((other) => other !== plage && validitiesOverlap(plage, other)));
  // Courante seulement si elle est datée et seule à pouvoir s'appliquer aujourd'hui.
  const applicable = services.filter(({ validity }) => !validity.outside);
  const current = applicable.length === 1 && applicable[0].validity.dated ? applicable[0] : null;
  // Aucune heure saisie pour un jour ouvert (ou aucun jour du tout) : on propose de vérifier.
  const timesMissing = !closureToday && applicable.length > 0
    && applicable.every(({ rows, opening }) => !opening.slots.length && rows.every((row) => !row.slots.length))
    && applicable.some(({ rows, closed }) => rows.some((row) => row.open) || closed.size === 0);

  return (
    <div className="detail-opening-card">
      <p className="detail-opening-date">
        <CalendarDays size={16} aria-hidden />
        <span>{now.dateLabel}</span>
      </p>
      {/* `open_now` porte sur le lieu : aucune heure d'une plage ne lui est attribuée. */}
      {openNow !== null ? (
        <OpeningStatusLine status={{ open: openNow, label: openNow ? 'Ouvert actuellement' : 'Fermé actuellement' }} />
      ) : null}
      {hasUnknown ? (
        <p className="detail-opening-info">
          Dates de validité non précisées pour {services.every(({ validity }) => !validity.dated) ? 'ces' : 'certains'} horaires.
        </p>
      ) : null}
      {hasOverlap ? <p className="detail-opening-info">Certaines plages de validité se chevauchent.</p> : null}

      {plages.map((plage, index) => {
        const { opening, rows, closed, validity } = plage;
        const label = opening.label || opening.season || `Plage ${index + 1}`;
        let chip = '';
        if (plage === current) chip = 'Période en cours';
        else if (isClosureInForce(plage)) chip = 'Fermeture en cours';

        return (
          <article key={`${label}-${index}`} className="detail-opening-period">
            <div className="detail-opening-period__header">
              <strong>{label}</strong>
              {chip ? <span>{chip}</span> : null}
            </div>
            {validity.label ? <p className="detail-opening-period__meta">{validity.label}</p> : null}
            <p className="detail-opening-period__today">{getOpeningTodayLine(plage, now.weekday, closureToday)}</p>
            {opening.isClosure ? null : <p className="detail-opening-period__meta">{formatOpeningDaysLine(plage)}</p>}
            {!opening.isClosure && (closed.size > 0 || rows.some((row) => row.open)) ? (
              <details className="detail-opening-period__week" open={printing || undefined}>
                <summary>{`Semaine · ${label}`}</summary>
                <OpeningWeekTable plage={plage} todayKey={now.weekday} label={label} />
              </details>
            ) : null}
          </article>
        );
      })}
      {timesMissing && (callHref || onAddHours) ? (
        <div className="detail-opening-actions">
          {callHref ? <a className="detail-gpx-action__button" href={callHref}>Appeler pour confirmer</a> : null}
          {onAddHours ? <button type="button" className="detail-section__link" onClick={onAddHours}>Ajouter les horaires</button> : null}
        </div>
      ) : null}
    </div>
  );
}

/** `12.5` → « 12,50 » ; les montants entiers restent sans décimales. */
function frenchAmount(value: string): string {
  const amount = Number(value);
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);
}

function tariffAmount(price: PriceItem): ReactNode {
  if (price.amountLabel) return price.amountLabel;
  if (!Number.isFinite(Number(price.amount))) return 'Non renseigné';
  const range = price.amountMax ? `${frenchAmount(price.amount)} – ${frenchAmount(price.amountMax)}` : frenchAmount(price.amount);
  return <>{range}<small>{' '}{price.currency === 'EUR' ? '€' : price.currency}</small></>;
}

function PricingAndOpeningsSection({
  prices,
  sectionId,
}: {
  prices: PriceItem[];
  sectionId?: string;
}) {
  if (!prices.length) {
    return null;
  }

  return (
    <Section id={sectionId} title="Tarifs">
      <div className="detail-tariff-list">
        {prices.slice(0, 8).map((price, index) => (
          <div key={`${price.label}-${index}`} className="detail-tariff-row">
            <div className="detail-tariff-row__main">
              <span className="detail-tariff-row__label">{price.label}</span>
              {(price.periodLabel || price.details.length > 0) && (
                <span className="detail-tariff-row__sub">
                  {[price.periodLabel, price.details.join(' · ')].filter(Boolean).join(' · ')}
                </span>
              )}
            </div>
            <span className="detail-tariff-row__amount">{tariffAmount(price)}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

function WeekScheduleSection({ openings, timeZone }: { openings: OpeningItem[]; timeZone: string }) {
  const periodColumns = openings
    .filter((opening) => !opening.isClosure)
    .map((opening) => ({ opening, rows: getOpeningRows(opening), closed: getClosedWeekdays(opening) }))
    .filter(({ rows }) => rows.some((row) => row.open));

  if (periodColumns.length < 2) {
    return null;
  }

  const todayKey = getBusinessNow(timeZone).weekday;
  const gridTemplate = `72px repeat(${periodColumns.length}, minmax(7rem, 1fr))`;

  return (
    <Section title="Horaires par période">
      <div className="detail-week-grid" style={{ gridTemplateColumns: gridTemplate, overflowX: 'auto' }}>
        <div className="detail-week-grid__head">Jour</div>
        {periodColumns.map(({ opening }, index) => (
          <div key={`head-${index}`} className="detail-week-grid__head">
            {opening.label || opening.season || `Période ${index + 1}`}
          </div>
        ))}
        {OPENING_WEEKDAYS.map((weekday, dayIndex) => (
          <Fragment key={weekday.key}>
            <div
              className={cn('detail-week-grid__day', weekday.key === todayKey && 'detail-week-grid__day--today')}
            >
              {weekday.short}
            </div>
            {periodColumns.map(({ rows, closed }, periodIdx) => (
              <div
                key={`${weekday.key}-${periodIdx}`}
                className={cn('detail-week-grid__slot', !rows[dayIndex].open && 'detail-week-grid__slot--closed')}
              >
                {formatOpeningDay(rows[dayIndex], closed, (slots) => slots.join(' · '))}
              </div>
            ))}
          </Fragment>
        ))}
      </div>
    </Section>
  );
}

function NaturalSitePracticalSection({
  objectId,
  facts,
  openings,
}: {
  objectId: string;
  facts: PracticalFact[];
  openings: OpeningItem[];
}) {
  const { data: answer } = useQuery({
    queryKey: ['object-detail', objectId, 'pna-site-access'],
    queryFn: () => getPnaSiteAccess(objectId),
  });
  const access = PNA_ACCESS_OPTIONS.find(({ v }) => v === answer);
  const rows = access ? [{ label: 'Accès au site', value: access.l }, ...facts] : facts;
  return <PracticalSection facts={rows} openings={openings} />;
}

function PracticalSection({ facts, openings }: { facts: PracticalFact[]; openings: OpeningItem[] }) {
  const checkIn = extractCheckInLine(openings);
  const rows: PracticalFact[] = checkIn ? [...facts, { label: 'Check-in', value: checkIn }] : facts;

  if (!rows.length) {
    return null;
  }

  return (
    <Section title="À savoir" aside>
      <table className="detail-practical-table">
        <tbody>
          {rows.map((fact) => (
            <tr key={`${fact.label}-${fact.value ?? fact.items?.join('-') ?? ''}`}>
              <th scope="row" className="detail-practical-table__label">
                {fact.label}
              </th>
              <td className="detail-practical-table__value">
                {fact.items && fact.items.length > 0 ? (
                  <span>{fact.items.join(' · ')}</span>
                ) : (
                  <span>{fact.value}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

/** Nombre de cartes réellement rendues par « Contact ». Exporté au module parce que la dédup
 *  de « Équipe interne » doit comparer aux contacts VISIBLES, pas à la liste entière : masquer
 *  une ligne d'acteur à cause d'un contact que le lecteur ne voit pas serait un mensonge. */
const CONTACT_CARDS_SHOWN = 6;

function ContactSection({ contacts }: { contacts: ContactItem[] }) {
  if (!contacts.length) {
    return null;
  }

  return (
    <Section title="Contact" aside>
      <div className="detail-contact-list">
        <div className="detail-contact-card detail-contact-card--deck">
          {contacts.slice(0, CONTACT_CARDS_SHOWN).map((contact) => (
            <ContactCard key={contact.id} contact={contact} />
          ))}
        </div>
      </div>
    </Section>
  );
}

/** §90 — object-scoped réseaux sociaux + distribution (object_web_channel). Reuses ContactCard
 *  (platform favicon + href already resolved in parseWebChannels). Public rows only. */
function WebChannelsSection({ channels }: { channels: ContactItem[] }) {
  if (!channels.length) {
    return null;
  }

  return (
    <Section title="Réseaux sociaux & réservation" aside>
      <div className="detail-contact-list">
        <div className="detail-contact-card detail-contact-card--deck">
          {channels.slice(0, 8).map((channel) => (
            <ContactCard key={channel.id} contact={channel} />
          ))}
        </div>
      </div>
    </Section>
  );
}

function ContactCard({ contact }: { contact: ContactItem }) {
  const [iconFailed, setIconFailed] = useState(false);
  const Icon = getContactIcon(contact.kindCode, contact.value);

  // Favicon when available (resolved web platform or payload icon); on load error fall
  // back to the lucide icon so a broken image is never shown. Shared by both layouts.
  const iconNode = (
    <span className="detail-contact-card__icon" aria-hidden="true">
      {contact.iconUrl && !iconFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={contact.iconUrl}
          alt=""
          className="detail-contact-card__icon-image"
          onError={() => setIconFailed(true)}
        />
      ) : (
        <Icon size={18} />
      )}
    </span>
  );

  const body = (
    <span className="detail-contact-row__link-body">
      {iconNode}
      <span className="detail-contact-card__value">{contact.displayValue}</span>
    </span>
  );

  // Copie mutualisée (composant partagé avec le rail CRM) — même classe, même
  // aria-label qu'avant l'extraction : le style .detail-contact-row__copy ne bouge pas.
  const copyButton = <CopyButton value={contact.value} className="detail-contact-row__copy" />;

  if (contact.href) {
    return (
      <div className="detail-contact-row detail-contact-row--with-copy">
        <a
          className="detail-contact-row__link-body detail-contact-row--link"
          href={contact.href}
          target={contact.href.startsWith('http') ? '_blank' : undefined}
          rel={contact.href.startsWith('http') ? 'noreferrer' : undefined}
        >
          {iconNode}
          <span className="detail-contact-card__value">{contact.displayValue}</span>
        </a>
        {copyButton}
      </div>
    );
  }

  return (
    <div className="detail-contact-row detail-contact-row--with-copy">
      {body}
      {copyButton}
    </div>
  );
}

function RelatedObjectsSection({ items }: { items: RelatedObjectItem[] }) {
  if (!items.length) {
    return null;
  }

  return (
    <Section title="À voir aussi" aside>
      <div className="detail-list">
        {items.slice(0, 8).map((item) => (
          <div key={`${item.id}-${item.relationship}-${item.direction}`} className="detail-list-row detail-list-row--stacked">
            <div className="detail-mini-card__header">
              <strong>{item.name}</strong>
              {item.relationship ? <span className="detail-chip detail-chip--soft">{item.relationship}</span> : null}
            </div>
            <p>{TYPE_LABEL[item.type] ?? item.type}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

/**
 * Chantier 3a (2026-08-28) — un même numéro porté par la fiche ET par son exploitant s'affichait
 * DEUX FOIS d'affilée : une carte dans « Contact » (sans marqueur de provenance) et la ligne meta
 * de la carte d'acteur. On saute donc, sur la carte d'acteur, la première coordonnée déjà VISIBLE
 * dans « Contact », et on affiche la suivante.
 *
 * `shownContactKeys` vient des contacts réellement rendus par ContactSection — jamais de
 * `parsed.contacts.object`, qui contient aussi les contacts internes : masquer une ligne d'acteur
 * à cause d'un contact que le lecteur ne voit nulle part serait un mensonge, pas une dédup.
 * La dédup s'applique APRÈS la garde `canSeeActors` (le registre passe `[]` sinon) : elle ne peut
 * donc pas servir d'oracle sur des acteurs masqués.
 *
 * ponytail: la comparaison est par ACTEUR, pas globale — deux acteurs distincts portant la même
 * valeur absente de la fiche l'afficheront tous les deux. C'est voulu : cette valeur n'est alors
 * affichée nulle part ailleurs, et la masquer sur l'un des deux serait arbitraire.
 */
function TeamSection({
  actors,
  shownContactKeys,
  crmHrefFor,
}: {
  actors: ActorItem[];
  shownContactKeys: ReadonlySet<string>;
  crmHrefFor: (actor: ActorItem) => string | null;
}) {
  if (!actors.length) {
    return null;
  }

  return (
    <Section title="Équipe interne" aside restricted>
      <div className="detail-card-list">
        {actors.slice(0, 5).map((actor) => {
          const line = actor.contactEntries.find(
            (entry) => !shownContactKeys.has(contactComparisonKey(entry.kindCode, entry.value)),
          );
          const crmHref = crmHrefFor(actor);

          const header = (
            <div className="detail-mini-card__header">
              <strong>{actor.name}</strong>
              <span className="detail-mini-card__header-end">
                {actor.role && <span className="detail-chip detail-chip--soft">{actor.role}</span>}
                {crmHref && <ExternalLink size={14} aria-hidden className="detail-mini-card__crm-icon" />}
              </span>
            </div>
          );

          const meta = line ? (
            <p className="detail-mini-card__meta">{`${line.label}: ${line.value}`}</p>
          ) : (
            // §208 — contacts_restricted distingue « réservé » de « rien saisi » : ne jamais
            // laisser un vide silencieux quand la vraie raison est un refus d'accès serveur.
            // La condition porte sur ce que le SERVEUR a émis (contactEntries), jamais sur le
            // résultat de la dédup : un acteur dont toutes les coordonnées sont déjà visibles
            // n'est pas un refus d'accès, et le dire serait un mensonge sur la cause.
            actor.contactEntries.length === 0 &&
            actor.contactsRestricted && (
              <p className="detail-mini-card__meta">Coordonnées réservées à l&apos;organisation éditrice.</p>
            )
          );

          // Lien vers la fiche CRM (2026-08-28) : un vrai <a href>, pas un onClick — ⌘/ctrl-clic
          // et clic-milieu doivent marcher. `target="_blank"` préserve le tiroir, les filtres et
          // la sélection de l'Explorer : consulter le CRM d'un exploitant est une consultation
          // LATÉRALE, pas un abandon de la fiche en cours. L'aria-label est obligatoire : sans
          // lui le lecteur d'écran annonce le contenu concaténé de la carte, qui ne dit pas où
          // le lien mène.
          if (crmHref) {
            return (
              <a
                key={actor.id}
                href={crmHref}
                target="_blank"
                rel="noreferrer"
                // Chantier revue (2026-08-28, §215) : Chrome/Firefox démarrent un drag de lien
                // natif au mousedown sur un <a>, ce qui avale la sélection à la souris de la
                // coordonnée de l'acteur (mobile/e-mail dans `meta`) — exactement le persona
                // qui gagne ce lien (éditeur du périmètre CRM) est celui qui veut la copier.
                // `draggable={false}` coupe ce drag natif sans toucher au clic de navigation.
                draggable={false}
                className="detail-mini-card detail-mini-card--crm"
                aria-label={`Ouvrir la fiche CRM de ${actor.name}`}
              >
                {header}
                {meta}
              </a>
            );
          }

          return (
            <div key={actor.id} className="detail-mini-card">
              {header}
              {meta}
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function NetworkSection({
  organizations,
  memberships,
}: {
  organizations: OrganizationItem[];
  memberships: MembershipItem[];
}) {
  // Les fiches liées (parent_objects) sont déjà dans « À voir aussi ».
  const linked = organizations.filter((organization) => organization.source !== 'parent_object');
  if (!linked.length && !memberships.length) {
    return null;
  }

  return (
    <Section title="Réseau" aside>
      <div className="detail-network">
        {linked.length > 0 && (
          <div className="detail-network__group">
            <span className="detail-subtitle">Organisations</span>
            <div className="detail-network__list">
              {linked.slice(0, 5).map((organization) => {
                const role = ORG_ROLE_LABEL[organization.roleCode];
                const detail = (role ? '' : organization.linkType) || organization.contacts[0] || organization.note;
                return (
                <div key={organization.id} className="detail-network__card">
                  <div className="detail-network__avatar" aria-hidden>
                    {organizationInitials(organization.name)}
                  </div>
                  <div className="detail-network__text">
                    <strong className="detail-network__name">{organization.name}</strong>
                    {detail ? <span className="detail-network__subtitle">{detail}</span> : null}
                  </div>
                  {role ? <span className="detail-network__pill">{role}</span> : null}
                </div>
                );
              })}
            </div>
          </div>
        )}
        {memberships.length > 0 && (
          <div className="detail-network__group">
            <span className="detail-subtitle">Adhésions</span>
            <div className="detail-card-list">
              {memberships.slice(0, 5).map((membership) => (
                <div key={membership.id} className="detail-mini-card">
                  <div className="detail-mini-card__header">
                    <strong>{membership.name || membership.campaign}</strong>
                    <span className={`status-pill status-pill--${membershipTone(membership)}`}>
                      {membership.status}
                    </span>
                  </div>
                  <p className="detail-mini-card__meta">{[membership.tier, membership.expiresAt].filter(Boolean).join(' · ')}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}

/** Pure — faits « Avant de partir » d'un itinéraire. Réutilisé par le prédicat de
 *  disponibilité (§5) ET par le rendu, pour éviter toute dérive onglet↔section. */
function buildItineraryPracticalNotes(itinerary: ItinerarySummary | null): PracticalFact[] {
  if (!itinerary) {
    return [];
  }

  return ([
    itinerary.difficulty ? { label: 'Difficulté', value: formatDifficulty(itinerary.difficulty) } : null,
    itinerary.elevationGain ? { label: 'Dénivelé positif', value: `+${itinerary.elevationGain} m` } : null,
    itinerary.practices.length > 0 ? { label: 'Pratiques', value: itinerary.practices.join(' · ') } : null,
    itinerary.info.length > 0 ? { label: 'Conseils', value: itinerary.info.join(' · ') } : null,
    itinerary.track
      ? { label: 'Trace', value: itinerary.trackFormat ? `Disponible (${itinerary.trackFormat})` : 'Disponible' }
      : null,
    itinerary.sectionsCount > 0 ? { label: 'Sections', value: String(itinerary.sectionsCount) } : null,
    itinerary.stagesCount > 0 ? { label: 'Étapes', value: String(itinerary.stagesCount) } : null,
    itinerary.profilesCount > 0 ? { label: 'Profils', value: `${itinerary.profilesCount} profil(s)` } : null,
  ] as Array<PracticalFact | null>).filter((item): item is PracticalFact => item !== null);
}

/**
 * §5 : porte l'ancre `detail-section-practical` (onglet « Avant de partir ») et
 * héberge désormais le bouton de téléchargement GPX (paresseux). Rendu dès qu'il y
 * a des notes OU une trace GeoJSON — pour que l'ancre existe toujours quand l'onglet
 * existe (contrat §8.5), même quand seules les traces sont présentes.
 */
function ItineraryPracticalSection({
  itinerary,
  objectId,
  name,
  langPrefs,
}: {
  itinerary: ItinerarySummary | null;
  objectId: string;
  name: string;
  langPrefs: string[];
}) {
  const notes = buildItineraryPracticalNotes(itinerary);
  const hasTrack = Boolean(itinerary?.trackGeojson);

  if (!itinerary || (notes.length === 0 && !hasTrack)) {
    return null;
  }

  return (
    <Section id="detail-section-practical" title="Avant de partir">
      {notes.length > 0 ? (
        <div className="detail-columns">
          {notes.map((note) => (
            <div key={`${note.label}-${note.value}`} className="detail-inline-note">
              <span className="detail-fact-label">{note.label}</span>
              <strong>{note.value}</strong>
            </div>
          ))}
        </div>
      ) : null}
      {hasTrack ? <ItineraryGpxDownload objectId={objectId} name={name} langPrefs={langPrefs} /> : null}
    </Section>
  );
}

function ApercuRegion({ children }: { children: ReactNode }) {
  return (
    <div id="detail-section-overview" className="detail-apercu-region">
      {children}
    </div>
  );
}

function DetailScaffold({
  data,
  preview,
  tabItems,
  mainSections,
  asideSections,
  itineraryStages,
  galleryMedia,
  onAddPhoto,
}: {
  data: ObjectDetail;
  preview: PreviewData;
  onAddPhoto?: () => void;
  tabItems: DetailTabItem[];
  mainSections: (openGallery: (index: number) => void) => ReactNode[];
  asideSections: ReactNode[];
  itineraryStages: ItineraryStageRow[];
  galleryMedia: MediaItem[];
}) {
  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const langPrefs = useSessionStore((state) => state.langPrefs);

  useEffect(() => {
    setActiveMediaIndex(0);
    setLightboxOpen(false);
  }, [data.id, galleryMedia.length]);

  const openGalleryAt = (index: number) => {
    setActiveMediaIndex(index);
    setLightboxOpen(true);
  };
  const visibleMain = mainSections(openGalleryAt).filter(Boolean);
  const visibleAside = asideSections.filter(Boolean);
  const archetype = getArchetypeMeta(preview.typeCode || data.type || '');

  return (
    <div className={cn('object-detail-view', archetype && archetype.accent)}>
      <DetailMediaLightbox
        name={data.name}
        media={galleryMedia}
        activeIndex={activeMediaIndex}
        open={lightboxOpen}
        onOpenChange={setLightboxOpen}
        onChange={setActiveMediaIndex}
      />
      <DetailTabs items={tabItems} objectId={data.id} />
      {archetype?.archetype === 'ITI' ? (
        <ItineraryHeroMap
          key={data.id}
          track={preview.itinerary?.trackGeojson ?? null}
          stages={itineraryStages}
          location={preview.location}
          metrics={<ItineraryMetrics itinerary={preview.itinerary} stageCount={itineraryStages.length} />}
          downloadAction={preview.itinerary?.trackGeojson
            ? <ItineraryGpxDownload objectId={data.id} name={data.name} langPrefs={langPrefs} compact />
            : null}
        />
      ) : null}
      <div className={cn('detail-layout', visibleAside.length === 0 && 'detail-layout--single', archetype?.archetype === 'ITI' && 'detail-layout--itinerary')}>
        <div className="detail-main">
          {archetype?.archetype !== 'ITI' ? (
            <HeroBlock
              data={data}
              preview={preview}
              activeIndex={activeMediaIndex}
              onChange={setActiveMediaIndex}
              onOpenGallery={() => setLightboxOpen(true)}
              onAddPhoto={onAddPhoto}
            />
          ) : null}
          {visibleMain.map((section, index) => (
            <Fragment key={`main-${index}`}>{section}</Fragment>
          ))}
        </div>
        {visibleAside.length > 0 && (
          <aside className="detail-aside">
            {visibleAside.map((section, index) => (
              <Fragment key={`aside-${index}`}>{section}</Fragment>
            ))}
          </aside>
        )}
      </div>
    </div>
  );
}

/**
 * Bloc « Cuisine & carte » d'un restaurant (impl. 4.2). Cuisine + carte/menu
 * structurée (sections → plats + prix + régimes), depuis le payload réel
 * (`menus`/`cuisine_types`). Rendu seulement si la donnée existe (§104).
 */
function RestaurantMenuSection({ raw }: { raw: Record<string, unknown> }) {
  const { cuisines, menus } = useMemo(() => buildRestaurantMenuData(raw), [raw]);
  if (cuisines.length === 0 && menus.length === 0) {
    return null;
  }
  return (
    <Section id="detail-section-menu" title="Cuisine & carte" kicker="Au menu">
      {cuisines.length > 0 ? (
        <div className="detail-cuisine-row">
          {cuisines.map((cuisine) => (
            <span key={cuisine} className="detail-cuisine-chip">{cuisine}</span>
          ))}
        </div>
      ) : null}
      {menus.map((menu) => (
        <div key={menu.key} className="detail-menu">
          {menus.length > 1 ? <h4 className="detail-menu__title">{menu.title}</h4> : null}
          {/* §4.3 : un menu peut n'avoir qu'une description (aucune section) — on la rend quand même. */}
          {menu.description ? <p className="detail-menu__description">{menu.description}</p> : null}
          {menu.sections.map((section) => (
            <div key={section.name} className="detail-menu__section">
              <span className="detail-menu__section-name">{section.name}</span>
              <ul className="detail-menu__dishes">
                {section.dishes.map((dish) => (
                  <li key={dish.key} className="detail-menu__dish">
                    <div className="detail-menu__dish-head">
                      <span className="detail-menu__dish-name">{dish.name}</span>
                      {dish.formattedPrice ? (
                        <span className="detail-menu__dish-price">{dish.formattedPrice}</span>
                      ) : null}
                    </div>
                    {dish.description ? (
                      <p className="detail-menu__dish-description">{dish.description}</p>
                    ) : null}
                    {/* §4.3 : régimes ET allergènes = deux jeux de puces distincts (jamais fusionnés). */}
                    {dish.dietary.length > 0 || dish.allergens.length > 0 ? (
                      <div className="detail-menu__tags">
                        {dish.dietary.map((tag) => (
                          <span key={`diet-${tag}`} className="detail-menu__tag detail-menu__tag--diet">
                            {tag}
                          </span>
                        ))}
                        {dish.allergens.map((tag) => (
                          <span key={`allergen-${tag}`} className="detail-menu__tag detail-menu__tag--allergen">
                            {tag}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}
    </Section>
  );
}

/**
 * Bloc « Fiche activité » (impl. 4.3) — faits d'une activité encadrée (object_act :
 * durée, participants, âge, niveau, encadrement, équipement). Rendu seulement si
 * la donnée existe ; ne fabrique rien.
 */
function ActivityFactsSection({ raw }: { raw: Record<string, unknown> }) {
  const facts = useMemo(() => buildActivityFacts(raw), [raw]);
  if (facts.length === 0) {
    return null;
  }
  return (
    <Section id="detail-section-activity" title="Fiche activité" kicker="L'activité">
      <dl className="detail-facts">
        {facts.map((fact) => (
          <div key={fact.label} className="detail-facts__row">
            <dt className="detail-facts__label">{fact.label}</dt>
            <dd className="detail-facts__value">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function formatEventRangeLabel(range: EventDateRange): string {
  const { start, end, sameDay } = eventRangeLabels(range);
  return start && end && !sameDay ? `Du ${start} au ${end}` : start || end;
}

/**
 * Bloc « Prochaine date » d'un événement (impl. 4.1). Rendu UNIQUEMENT quand une
 * prochaine date existe (occurrence future la plus proche, sinon date canonique non
 * passée). Récurrence + bouton réservation (uniquement un canal public
 * `booking_engine` — pas de repli site générique).
 */
function EventNextDateSection({
  next,
  recurring,
  recurrencePattern,
  location,
  reservationHref,
}: {
  next: EventDateRange;
  recurring: boolean;
  recurrencePattern: string;
  location: DetailLocation | null;
  reservationHref: string;
}) {
  const { start: startLabel, end: endLabel } = eventRangeLabels(next);
  // Un événement « jusqu'au … » (start NULL, end futur — état DB valide) : pas de flèche
  // orpheline. Repli sur la seule date présente ; la flèche n'apparaît qu'avec les deux.
  const primaryDateLabel = startLabel || endLabel;
  const trailingDateLabel = startLabel && endLabel ? endLabel : '';
  const locationLine = location
    ? [location.city, location.lieuDit].filter(Boolean).join(' · ') || location.label
    : '';
  const recurrenceLabel = recurrencePattern
    ? `Événement récurrent · ${recurrencePattern}`
    : 'Événement récurrent';

  return (
    <Section id="detail-section-events-next" kicker="À venir" title="Prochaine date">
      <div className="detail-event-next">
        <p className="detail-event-next__date">
          <CalendarDays size={16} className="detail-event-next__icon" aria-hidden />
          <span>
            {primaryDateLabel}
            {trailingDateLabel ? <span className="detail-event-next__end"> → {trailingDateLabel}</span> : null}
          </span>
        </p>
        {locationLine ? (
          <p className="detail-event-next__location">
            <MapPin size={14} aria-hidden /> {locationLine}
          </p>
        ) : null}
        {recurring ? <span className="detail-event-recurrence">{recurrenceLabel}</span> : null}
        {reservationHref ? (
          <div className="detail-event-next__actions">
            <a
              className="detail-event-next__cta"
              href={reservationHref}
              target="_blank"
              rel="noreferrer"
            >
              Réserver / Billetterie
            </a>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

/**
 * Bloc « Toutes les dates » d'un événement (impl. 4.1). Occurrences à venir d'abord,
 * puis passées sous « Dates passées », puis annulées (barrées + badge « Annulé »).
 * La note d'occurrence s'affiche sous la date. Une date canonique SEULE (sans
 * occurrence) n'est PAS dupliquée ici — le bloc « Prochaine date » la montre déjà.
 * Rendu null si upcoming + past + cancelled sont tous vides.
 */
function EventOccurrencesSection({ eventData }: { eventData: EventDisplayData }) {
  const { upcoming, past, cancelled } = eventData;
  if (upcoming.length === 0 && past.length === 0 && cancelled.length === 0) {
    return null;
  }

  const renderRow = (range: EventDateRange) => (
    <li
      key={range.key}
      className={cn('detail-event-list__row', range.cancelled && 'detail-event-list__row--cancelled')}
    >
      <CalendarDays size={15} className="detail-event-list__icon" aria-hidden />
      <span className="detail-event-list__body">
        <span className="detail-event-list__date">{formatEventRangeLabel(range)}</span>
        {range.note ? <span className="detail-event-list__note">{range.note}</span> : null}
      </span>
      {range.cancelled ? <span className="detail-event-list__state">Annulé</span> : null}
    </li>
  );

  return (
    <Section id="detail-section-events" title="Toutes les dates" kicker="Quand">
      {upcoming.length > 0 ? <ul className="detail-event-list">{upcoming.map(renderRow)}</ul> : null}
      {past.length > 0 ? (
        <>
          <p className="detail-event-list__subhead">Dates passées</p>
          <ul className="detail-event-list detail-event-list--past">{past.map(renderRow)}</ul>
        </>
      ) : null}
      {cancelled.length > 0 ? (
        <ul className="detail-event-list detail-event-list--cancelled">{cancelled.map(renderRow)}</ul>
      ) : null}
    </Section>
  );
}

/**
 * Profil altimétrique d'un itinéraire (impl. 4.4). SVG responsive tracé à partir des
 * points de profil RÉELS (`object_iti` profiles) — aucune interpolation, aucun point
 * fabriqué. Rendu seulement quand ≥ 2 points existent. Un résumé texte double l'info
 * (distance / alt. min-max / dénivelé) pour l'accessibilité — l'info n'est pas
 * seulement dans le SVG.
 */
function ItineraryElevationProfileSection({ profiles }: { profiles: ItineraryProfilePoint[] }) {
  const geometry = useMemo(() => {
    if (profiles.length < 2) {
      return null;
    }
    const width = 600;
    const height = 180;
    const padLeft = 36;
    const padRight = 16;
    const padTop = 16;
    const padBottom = 28;
    const innerW = width - padLeft - padRight;
    const innerH = height - padTop - padBottom;
    const positions = profiles.map((point) => point.positionM);
    const elevations = profiles.map((point) => point.elevationM);
    const minPos = Math.min(...positions);
    const maxPos = Math.max(...positions);
    const minEle = Math.min(...elevations);
    const maxEle = Math.max(...elevations);
    const posSpan = maxPos - minPos || 1;
    // Toutes les altitudes égales : plage d'affichage ±1 m pour éviter la division par zéro.
    const flat = maxEle - minEle === 0;
    const eleSpan = flat ? 2 : maxEle - minEle;
    const eleBase = flat ? minEle - 1 : minEle;
    const baseY = padTop + innerH;
    const x = (pos: number) => padLeft + ((pos - minPos) / posSpan) * innerW;
    const y = (ele: number) => padTop + innerH - ((ele - eleBase) / eleSpan) * innerH;
    const coords = profiles.map((point) => `${x(point.positionM).toFixed(1)},${y(point.elevationM).toFixed(1)}`);
    const linePath = `M ${coords.join(' L ')}`;
    const areaPath = `M ${x(minPos).toFixed(1)},${baseY.toFixed(1)} L ${coords.join(' L ')} L ${x(maxPos).toFixed(1)},${baseY.toFixed(1)} Z`;
    const firstPoint = profiles[0];
    const lastPoint = profiles[profiles.length - 1];
    return {
      width,
      height,
      linePath,
      areaPath,
      minEle,
      maxEle,
      distanceKm: maxPos / 1000,
      start: { x: x(firstPoint.positionM), y: y(firstPoint.elevationM) },
      end: { x: x(lastPoint.positionM), y: y(lastPoint.elevationM) },
      maxLabelY: y(maxEle),
      minLabelY: y(minEle),
    };
  }, [profiles]);

  if (!geometry) {
    return null;
  }

  const range = geometry.maxEle - geometry.minEle;
  const distanceKm = geometry.distanceKm.toFixed(1);
  const minEle = Math.round(geometry.minEle);
  const maxEle = Math.round(geometry.maxEle);
  const ariaLabel = `Profil altimétrique sur ${distanceKm} km : altitude de ${minEle} à ${maxEle} mètres, dénivelé ${Math.round(range)} mètres.`;

  return (
    <Section id="detail-section-profile" title="Profil altimétrique">
      <div className="detail-elevation-profile">
        <svg
          className="detail-elevation-profile__svg"
          viewBox={`0 0 ${geometry.width} ${geometry.height}`}
          style={{ width: '100%' }}
          role="img"
          aria-label={ariaLabel}
        >
          <path className="detail-elevation-profile__area" d={geometry.areaPath} />
          <path className="detail-elevation-profile__line" d={geometry.linePath} fill="none" />
          <circle className="detail-elevation-profile__point" cx={geometry.start.x} cy={geometry.start.y} r={4} />
          <circle className="detail-elevation-profile__point" cx={geometry.end.x} cy={geometry.end.y} r={4} />
          <text className="detail-elevation-profile__axis" x={4} y={geometry.maxLabelY} dy="0.32em">
            {maxEle} m
          </text>
          <text className="detail-elevation-profile__axis" x={4} y={geometry.minLabelY} dy="0.32em">
            {minEle} m
          </text>
        </svg>
        <p className="detail-elevation-profile__summary">
          Distance {distanceKm} km · Altitude {minEle}–{maxEle} m · Dénivelé {Math.round(range)} m
        </p>
      </div>
    </Section>
  );
}

/** Slug pour nom de fichier GPX : minuscules, accents retirés, non-alphanum → '-', repli « itineraire ». */
function slugForFilename(value: string): string {
  const slug = stripCombiningMarks(value
    .toLowerCase())
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'itineraire';
}

/**
 * Téléchargement PARESSEUX de la trace GPX (impl. 4.5) — jamais préchargé à
 * l'ouverture du drawer, uniquement au clic. Un seul appel en vol (les clics
 * concurrents sont ignorés pendant le chargement). Rendu par l'appelant seulement
 * quand une trace existe (gate `trackGeojson` non nul).
 */
function ItineraryGpxDownload({
  objectId,
  name,
  langPrefs,
  compact = false,
}: {
  objectId: string;
  name: string;
  langPrefs: string[];
  compact?: boolean;
}) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const requestEpoch = useRef(0);
  useEffect(() => {
    setStatus('idle');
    return () => { requestEpoch.current += 1; };
  }, [objectId]);

  const handleDownload = async () => {
    if (status === 'loading') {
      return; // un seul appel en vol
    }
    setStatus('loading');
    const epoch = ++requestEpoch.current;
    try {
      const track = await getObjectItineraryGpx(objectId, langPrefs);
      if (epoch !== requestEpoch.current) return;
      if (typeof window !== 'undefined') {
        const blob = new Blob([track], { type: 'application/gpx+xml;charset=utf-8' });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${slugForFilename(name)}.gpx`;
        try {
          document.body.appendChild(link);
          link.click();
        } finally {
          link.remove();
          window.URL.revokeObjectURL(url);
        }
      }
      setStatus('idle');
    } catch {
      if (epoch === requestEpoch.current) setStatus('error');
    }
  };

  const label = status === 'loading' ? 'Préparation du GPX…'
    : status === 'error' ? 'Réessayer le téléchargement GPX' : 'Télécharger le GPX';

  return (
    <div className={`detail-gpx-action${compact ? ' detail-gpx-action--compact' : ''}`}>
      <button
        type="button"
        className="detail-gpx-action__button"
        onClick={handleDownload}
        disabled={status === 'loading'}
        aria-label={compact ? label : undefined}
        aria-busy={status === 'loading'}
        title={compact ? label : undefined}
      >
        {status === 'loading' ? <Loader2 size={16} aria-hidden className="animate-spin motion-reduce:animate-none" /> : <Download size={16} aria-hidden />}
        {!compact && (status === 'loading'
          ? 'Préparation du GPX…'
          : status === 'error'
            ? 'Réessayer'
            : 'Télécharger le GPX')}
      </button>
      {status === 'error' ? (
        <span className="detail-gpx-action__error" role="alert">Impossible de générer le GPX.</span>
      ) : null}
    </div>
  );
}

export

/**
 * Phase 4 — vue de fiche pilotée par configuration. Remplace les 7 gabarits clonés
 * (un par type) par UNE vue + une table `ARCHETYPE_SECTIONS` keyée par archétype
 * (registre unique `TYPE_ARCHETYPES`). Chaque clone ne différait QUE par sa liste
 * `mainSections` ; on l'exprime ici en tokens de section. PLAN 5 : ces tokens et
 * l'aside sont résolus en UN seul `ResolvedDrawerSection[]` (voir ConfigDrivenDetailView)
 * qui pilote à la fois les onglets ET le rendu — plus de comptage d'onglets indépendant.
 *
 * Alignements sur le registre d'archétypes (déjà actés §48/§57, plus de dérive de
 * gabarits) : ACT → archétype ASC ⇒ disposition Activité (faits object_act) ; PNA →
 * archétype VIS ⇒ gagne un WeekScheduleSection (data-gated : null sans horaires). Tous
 * les blocs spécifiques d'un type sont data-gated (rendent null hors de leur donnée),
 * donc une section listée pour un archétype reste vide si l'objet n'a pas la donnée.
 */
type DrawerSectionKind =
  | 'apercu'
  | 'apercu-iti'
  | 'eventsNext'
  | 'events'
  | 'rooms'
  | 'meetingRooms'
  | 'restaurantMenu'
  | 'waypoints'
  | 'profile'
  | 'itineraryPractical'
  | 'activityFacts'
  | 'amenities'
  | 'weekSchedule'
  | 'pricing'
  | 'notes';

// Queue commune « équipements → (horaires) → tarifs → notes ».
const TAIL_WITH_SCHEDULE: DrawerSectionKind[] = ['amenities', 'weekSchedule', 'pricing', 'notes'];
const TAIL_NO_SCHEDULE: DrawerSectionKind[] = ['amenities', 'pricing', 'notes'];

// Exhaustif sur ArchetypeCode (pas de fallback silencieux d'archétype — invariant §46).
const ARCHETYPE_SECTIONS: Record<ArchetypeCode, DrawerSectionKind[]> = {
  HEB: ['apercu', 'amenities', 'rooms', 'meetingRooms', 'pricing', 'notes'],
  RES: ['apercu', 'restaurantMenu', ...TAIL_WITH_SCHEDULE],
  ITI: ['apercu-iti', 'waypoints', 'profile', 'itineraryPractical', ...TAIL_NO_SCHEDULE],
  ASC: ['apercu', 'activityFacts', ...TAIL_NO_SCHEDULE],
  VIS: ['apercu', ...TAIL_WITH_SCHEDULE],
  SRV: ['apercu', ...TAIL_WITH_SCHEDULE],
  FMA: ['eventsNext', 'events', 'apercu', ...TAIL_WITH_SCHEDULE],
};

// Type sans archétype résolu (chaîne vide / inconnue) : disposition générique.
const FALLBACK_DRAWER_SECTIONS = ARCHETYPE_SECTIONS.SRV;

function ConfigDrivenDetailView({ data, raw, onEditSection }: DetailViewProps) {
  const parsed = useMemo(() => parseObjectDetail(raw), [raw]);
  const preview = useMemo(() => buildPreviewData(data, parsed), [data, parsed]);
  const itineraryMedia = useMemo(() => selectItineraryVisualMedia(preview.media), [preview.media]);
  const canSeeActors = useActorVisibility(preview.organizations);

  // Lien « carte d'acteur → fiche CRM » (2026-08-28). DEUX gardes, aucune requête réseau :
  //
  // (a) Accès au module — on interroge le registre UNIQUE des modules navigables plutôt que
  //     de retranscrire une 4e fois `roles + requiresEdit` (sidebar, ⌘K, nav mobile le lisent
  //     déjà). C'est le signal « éditeur ou plus » : canEditObjects =
  //     api.current_user_can_edit_objects() (superuser, admin d'ORG, ou l'une des 4
  //     permissions éditables).
  //
  // (b) Périmètre CRM sur CET acteur — `contacts_restricted` du payload EST le prédicat
  //     `NOT api.can_read_actor_contacts(objet)` = `NOT (superuser OR objet ∈
  //     current_user_crm_object_ids())`. Or api.list_actor_crm autorise si `superuser OR
  //     acteur ∈ current_user_crm_actor_ids()`, ensemble qui contient tout acteur lié par
  //     actor_object_role à un objet du périmètre — et cet acteur est rendu ici PRÉCISÉMENT
  //     parce qu'il porte ce lien vers cet objet. Donc `!contactsRestricted` ⇒ le CRM
  //     autorisera : aucun lien affiché ne peut retomber sur un 42501.
  //     Ce n'est pas un second palier de droits, c'est la garde anti-lien-mort.
  const sessionRoleForCrm = useSessionStore((state) => state.role);
  const demoModeForCrm = useSessionStore((state) => state.demoMode);
  const canEditForCrm = useSessionStore((state) => state.canEditObjects);
  const canReachCrm = useMemo(
    () => visibleNavItems(sessionRoleForCrm, demoModeForCrm, canEditForCrm).some((item) => item.to === '/crm'),
    [sessionRoleForCrm, demoModeForCrm, canEditForCrm],
  );
  const crmHrefFor = useCallback(
    (actor: ActorItem) =>
      canReachCrm && !actor.contactsRestricted ? `/crm?acteur=${encodeURIComponent(actor.id)}` : null,
    [canReachCrm],
  );
  // Chantier 3a — clés des coordonnées RÉELLEMENT rendues par « Contact » (donc la tranche
  // affichée, pas la liste entière) : « Équipe interne » s'en sert pour ne pas répéter une
  // valeur déjà sous les yeux du lecteur.
  const shownContactKeys = useMemo(
    () =>
      new Set(
        preview.contacts
          .slice(0, CONTACT_CARDS_SHOWN)
          .map((contact) => contactComparisonKey(contact.kindCode, contact.value))
          .filter(Boolean),
      ),
    [preview.contacts],
  );
  const taxonomyGroups = useMemo(
    () => pickGroups(preview.taxonomyGroups, ['classifications', 'labels', 'badges', 'sustainability']),
    [preview.taxonomyGroups],
  );
  const practicalFacts = useMemo(() => buildPracticalFacts(preview), [preview]);
  const environmentGroup = useMemo(() => getGroup(preview.taxonomyGroups, 'environment'), [preview.taxonomyGroups]);
  const langPrefs = useSessionStore((state) => state.langPrefs);
  // §4.1 : projection now-relative des dates FMA (canonique + occurrences) — une seule source.
  const eventData = useMemo(
    () => buildEventDisplayData(parsed.itinerary.fma, parsed.itinerary.fmaOccurrences, new Date(), raw.business_timezone),
    [parsed.itinerary.fma, parsed.itinerary.fmaOccurrences, raw.business_timezone],
  );
  // §4.1 : réservation = premier canal web public de type booking_engine (pas de repli site).
  const reservationHref = useMemo(
    () => preview.webChannels.find((channel) => channel.kindCode === 'booking_engine')?.href ?? '',
    [preview.webChannels],
  );
  // §5 : les données de type sont mémoïsées UNE fois et réutilisées par le prédicat
  // de disponibilité (onglet) ET par le rendu (section) — pas de dérive possible.
  const restaurantMenu = useMemo(() => buildRestaurantMenuData(raw), [raw]);
  const activityFacts = useMemo(() => buildActivityFacts(raw), [raw]);
  const itineraryStages = useMemo(
    () => buildItineraryStages(parsed.itinerary.details, preview.media),
    [parsed.itinerary.details, preview.media],
  );
  const itineraryPracticalNotes = useMemo(
    () => buildItineraryPracticalNotes(preview.itinerary),
    [preview.itinerary],
  );
  const legalMentions = useMemo(
    () => buildLegalMentions(parsed.internal.legalRecords),
    [parsed.internal.legalRecords],
  );
  // §5 : gate de l'onglet « Notes internes » = notes existantes OU droit d'écriture
  // (même signal que TeamNotesSection, qui se re-garde en défense en profondeur).
  const noteWriteAccess = useObjectPrivateNoteWriteAccessQuery(data.id);
  const canAddNotes = noteWriteAccess.data === true;

  const archetype = getArchetypeMeta(data.type);
  const kinds = (archetype && ARCHETYPE_SECTIONS[archetype.archetype]) ?? FALLBACK_DRAWER_SECTIONS;

  // Descripteur d'un kind d'archétype (colonne PRINCIPALE) : onglet + rendu, OU null
  // quand son data-gate est vide. Les kinds sans onglet (rooms/meetingRooms/weekSchedule)
  // portent id/label vides — ils rendent leur contenu mais n'ajoutent pas d'onglet.
  const mainSectionFor = (kind: DrawerSectionKind): ResolvedDrawerSection | null => {
    switch (kind) {
      case 'apercu':
        return {
          key: 'apercu', id: 'detail-section-overview', label: 'Aperçu', placement: 'main',
          render: () => (
            <ApercuRegion key="apercu">
              <CapacitySection capacities={preview.capacities} />
              <OverviewSection preview={preview} />
              <TaxonomySection groups={taxonomyGroups} />
            </ApercuRegion>
          ),
        };
      case 'apercu-iti':
        return {
          key: 'apercu', id: 'detail-section-overview', label: 'Aperçu', placement: 'main',
          render: (openGallery) => (
            <ApercuRegion key="apercu">
              <OverviewSection preview={preview} />
              <ItineraryMediaGallery media={itineraryMedia} onOpen={openGallery} />
              <TaxonomySection groups={taxonomyGroups} />
            </ApercuRegion>
          ),
        };
      case 'eventsNext':
        return eventData.next
          ? {
              key: 'events-next', id: 'detail-section-events-next', label: 'Prochaine date', placement: 'main',
              render: () => (
                <EventNextDateSection
                  key="events-next"
                  next={eventData.next!}
                  recurring={eventData.recurring}
                  recurrencePattern={eventData.recurrencePattern}
                  location={preview.location}
                  reservationHref={reservationHref}
                />
              ),
            }
          : null;
      case 'events':
        return eventData.upcoming.length > 0 || eventData.past.length > 0 || eventData.cancelled.length > 0
          ? {
              key: 'events', id: 'detail-section-events', label: 'Dates', placement: 'main',
              render: () => <EventOccurrencesSection key="events" eventData={eventData} />,
            }
          : null;
      case 'restaurantMenu':
        return restaurantMenu.cuisines.length > 0 || restaurantMenu.menus.length > 0
          ? {
              key: 'menu', id: 'detail-section-menu', label: 'Cuisine & carte', placement: 'main',
              render: () => <RestaurantMenuSection key="menu" raw={raw} />,
            }
          : null;
      case 'activityFacts':
        return activityFacts.length > 0
          ? {
              key: 'activity', id: 'detail-section-activity', label: 'Fiche activité', placement: 'main',
              render: () => <ActivityFactsSection key="activity" raw={raw} />,
            }
          : null;
      case 'waypoints':
        return itineraryStages.length > 0
          ? {
              key: 'stages', id: 'detail-section-stages', label: 'Étapes', placement: 'main',
              render: () => null,
            }
          : null;
      case 'profile':
        return (preview.itinerary?.profiles.length ?? 0) >= 2
          ? {
              key: 'profile', id: 'detail-section-profile', label: 'Profil altimétrique', placement: 'main',
              render: () => <ItineraryElevationProfileSection key="profile" profiles={preview.itinerary?.profiles ?? []} />,
            }
          : null;
      case 'itineraryPractical':
        return itineraryPracticalNotes.length > 0 || Boolean(preview.itinerary?.trackGeojson)
          ? {
              key: 'iti-practical', id: 'detail-section-practical', label: 'Avant de partir', placement: 'main',
              render: () => (
                <ItineraryPracticalSection
                  key="iti-practical"
                  itinerary={preview.itinerary}
                  objectId={data.id}
                  name={data.name}
                  langPrefs={langPrefs}
                />
              ),
            }
          : null;
      case 'amenities':
        return preview.amenities.length > 0 || Boolean(environmentGroup?.items.length)
          ? {
              key: 'amenities', id: 'detail-section-amenities', label: 'Équipements', placement: 'main',
              count: preview.amenities.length,
              render: () => <AmenitiesSection key="amenities" amenities={preview.amenities} environmentGroup={environmentGroup} />,
            }
          : null;
      case 'pricing':
        return preview.prices.length > 0
          ? {
              key: 'pricing', id: 'detail-section-pricing', label: 'Tarifs', placement: 'main',
              count: preview.prices.length,
              render: () => <PricingAndOpeningsSection key="pricing" prices={preview.prices} sectionId="detail-section-pricing" />,
            }
          : null;
      case 'notes':
        return preview.privateNotes.length > 0 || canAddNotes
          ? {
              key: 'notes', id: 'detail-section-notes', label: 'Notes internes', placement: 'main',
              count: preview.privateNotes.length,
              render: () => <TeamNotesSection key="notes" objectId={data.id} notes={preview.privateNotes} />,
            }
          : null;
      // Sections principales SANS onglet — rendues telles quelles (auto-gate à null si vide).
      case 'rooms':
        return {
          key: 'rooms', id: '', label: '', placement: 'main',
          render: () => <RoomList key="rooms" rooms={preview.roomTypes} sleepDetails={formatRoomSleepDetails(raw, preview.roomTypes)} />,
        };
      case 'meetingRooms':
        return { key: 'meetings', id: '', label: '', placement: 'main', render: () => <MeetingRoomList key="meetings" rooms={preview.meetingRooms} /> };
      case 'weekSchedule':
        return { key: 'schedule', id: '', label: '', placement: 'main', render: () => <WeekScheduleSection key="schedule" openings={preview.openings} timeZone={preview.timeZone} /> };
      default:
        return null;
    }
  };

  const mainDescriptors = kinds
    .map((kind) => mainSectionFor(kind))
    .filter((section): section is ResolvedDrawerSection => section !== null);

  // The itinerary hero is the route map; photos also appear below its description.
  const heroSection: ResolvedDrawerSection | null = archetype?.archetype === 'ITI'
    ? { key: 'route', id: 'detail-section-hero', label: 'Parcours', placement: 'main', render: () => null }
    : preview.media.length > 0
      ? { key: 'media', id: 'detail-section-hero', label: 'Médias', placement: 'main', count: preview.media.length, render: () => null }
      : null;
  // Horaires : reste dans l'ASIDE (OpeningsAsideSection porte l'ancre) ; l'onglet y pointe.
  const hoursSection: ResolvedDrawerSection | null = preview.openings.length > 0
    ? {
        key: 'hours', id: 'detail-section-hours', label: 'Horaires', placement: 'aside',
        // Un sentier a une praticabilité, pas des horaires à confirmer par téléphone.
        render: () => <OpeningsAsideSection key="hours" id="detail-section-hours" openings={preview.openings} openNow={preview.openNow} timeZone={preview.timeZone}
          callHref={archetype?.archetype === 'ITI' ? undefined : preview.contacts.find((contact) => contact.href?.startsWith('tel:'))?.href}
          onAddHours={onEditSection && archetype?.archetype !== 'ITI' ? () => onEditSection('14') : undefined} />,
      }
    : null;
  // Sections d'aside sans onglet (ordre historique de buildAsideSections, moins la carte
  // horaires devenue `hoursSection`).
  const asideExtras: ResolvedDrawerSection[] = [
    ...(archetype?.archetype === 'ITI' ? [] : [
      { key: 'documents', id: '', label: '', placement: 'aside' as const, render: () => <ObjectDocumentsCard objectId={data.id} /> },
    ]),
    { key: 'map', id: '', label: '', placement: 'aside', render: () => <LocationMapSection preview={preview} /> },
    { key: 'contact', id: '', label: '', placement: 'aside', render: () => <ContactSection contacts={preview.contacts} /> },
    { key: 'web-channels', id: '', label: '', placement: 'aside', render: () => <WebChannelsSection channels={preview.webChannels} /> },
    {
      key: 'practical', id: '', label: '', placement: 'aside',
      render: () => data.type === 'PNA'
        ? <NaturalSitePracticalSection objectId={data.id} facts={practicalFacts} openings={preview.openings} />
        : <PracticalSection facts={practicalFacts} openings={preview.openings} />,
    },
    { key: 'related', id: '', label: '', placement: 'aside', render: () => <RelatedObjectsSection items={preview.relatedObjects} /> },
    { key: 'team', id: '', label: '', placement: 'aside', render: () => <TeamSection actors={canSeeActors ? preview.actors : []} shownContactKeys={shownContactKeys} crmHrefFor={crmHrefFor} /> },
    { key: 'network', id: '', label: '', placement: 'aside', render: () => <NetworkSection organizations={preview.organizations} memberships={preview.memberships} /> },
    ...(legalMentions.length > 0
      ? [{ key: 'legal', id: '', label: '', placement: 'aside' as const, render: () => <LegalMentionsCard mentions={legalMentions} /> }]
      : []),
  ];

  // Ordre du tableau (= ordre des onglets ET du rendu) : Médias suit Aperçu (le hero
  // qu'il cible est en tête de colonne) ; Horaires précède Tarifs (l'ancien onglet
  // combiné « Tarifs & horaires », désormais scindé).
  const sections: ResolvedDrawerSection[] = [];
  for (const descriptor of mainDescriptors) {
    if (descriptor.id === 'detail-section-pricing' && hoursSection) {
      sections.push(hoursSection);
    }
    sections.push(descriptor);
    if (descriptor.id === 'detail-section-overview' && heroSection) {
      sections.push(heroSection);
    }
  }
  if (hoursSection && !sections.includes(hoursSection)) {
    // Pas d'onglet Tarifs comme ancre — placer Horaires avant Notes, sinon en fin.
    const idx = sections.findIndex((s) => s.id === 'detail-section-notes');
    if (idx === -1) sections.push(hoursSection);
    else sections.splice(idx, 0, hoursSection);
  }
  if (heroSection && !sections.includes(heroSection)) {
    sections.unshift(heroSection);
  }
  sections.push(...asideExtras);

  // UNE source → onglets + rendu principal + rendu aside.
  const tabItems: DetailTabItem[] = sections
    .filter((section) => Boolean(section.label))
    .map((section) => ({ id: section.id, label: section.label, count: section.count }));
  const mainSections = (openGallery: (index: number) => void) => sections
    .filter((section) => section.placement === 'main').map((section) => section.render(openGallery));
  const asideSections = sections.filter((section) => section.placement === 'aside').map((section) => section.render(() => {}));

  return (
    <DetailScaffold
      data={data}
      preview={preview}
      tabItems={tabItems}
      mainSections={mainSections}
      asideSections={asideSections}
      itineraryStages={itineraryStages}
      galleryMedia={archetype?.archetype === 'ITI' ? itineraryMedia : preview.media}
      onAddPhoto={onEditSection ? () => onEditSection('05') : undefined}
    />
  );
}

export function ObjectDetailView({ data, raw, onEditSection }: DetailViewProps) {
  return <ConfigDrivenDetailView data={data} raw={raw} onEditSection={onEditSection} />;
}
