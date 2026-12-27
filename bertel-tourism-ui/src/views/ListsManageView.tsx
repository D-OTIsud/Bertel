"use client";

// Module Listes — écran « Mes listes » (grilles). Une liste = une sélection ou un jeu de
// filtres prêt à imprimer / envoyer / partager. Structure (cadrage 2026-09-07) : la une de
// l'organisation au-dessus, « Mes listes » par défaut, Archives et Propositions (admin) en
// onglets volontaires — jamais une grille générale des listes des collègues.
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useIsRestoring,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  AlertTriangle,
  Archive,
  Clock3,
  ListChecks,
  Loader2,
  MapPin,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  Users,
  X,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { CoverImage } from "@/features/lists/CoverImage";
import { NameListDialog } from "@/features/lists/NameListDialog";
import { listTypeMeta } from "@/features/lists/OtiTemplate";
import { HUE_VAR, OTI_ACCENTS } from "@/features/lists/type-meta";
import {
  createListFromSelection,
  duplicateList,
  listFeaturedLists,
  listListProposals,
  listMyLists,
  listsQueryKeys,
  requestListFeature,
  restoreList,
  reviewListFeature,
  setListFeatured,
  type ListStatus,
  type ObjectListCard,
} from "@/services/lists";
import { useSessionStore } from "@/store/session-store";
import { canCreateLists, isListsAdmin } from "@/store/session-selectors";
import { notificationKeys } from "@/services/notifications";
import { cn } from "@/lib/utils";
import styles from "./ListsManageView.module.css";

const STATUS_LABEL: Record<ListStatus, string> = {
  draft: "Brouillon",
  sent: "Envoyée",
  shared: "Lien actif",
};
const STATUS_DOT: Record<ListStatus, string> = {
  draft: "bg-ink/40",
  sent: "bg-orange",
  shared: "bg-brand-green",
};

type StatusFilter = "all" | "draft" | "sent";
type FeaturedFilter = "all" | "featured" | "pending";
const SECTIONS = [
  ["mine", "Mes listes", ListChecks],
  ["featured", "À la une", Star],
  ["archives", "Archives", Archive],
] as const;
type SectionTab = (typeof SECTIONS)[number][0];
const noopSubscribe = () => () => {};

/** « il y a … » compact pour le pied de carte (rendu uniquement côté client, après fetch). */
function timeAgo(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `il y a ${d} j`;
  return new Date(iso).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
  });
}

function TypeChip({ code, n }: { code: string; n: number }) {
  const { label, hue, Icon } = listTypeMeta(code, {
    lang: "fr",
    internalServiceLabels: true,
  });
  // Teinte du type sur le pictogramme et le fond léger ; le nom reste à l'encre.
  const style = {
    "--h": HUE_VAR[hue],
    backgroundColor: "color-mix(in srgb, var(--h) 12%, transparent)",
  } as CSSProperties;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-bold text-ink"
      style={style}
    >
      <Icon className="h-3 w-3 text-[color:var(--h)]" />
      {label}
      {n > 1 ? ` ·${n}` : ""}
    </span>
  );
}

/** Deux codes d'un même nom (HPA et CAMP : « Camping ») font une seule pastille (audit 3.9). */
function typeChips(breakdown: ObjectListCard["typeBreakdown"]): Array<{ code: string; n: number }> {
  const byLabel = new Map<string, { code: string; n: number }>();
  for (const { code, n } of breakdown) {
    const { label } = listTypeMeta(code, { lang: "fr", internalServiceLabels: true });
    const previous = byLabel.get(label);
    byLabel.set(label, previous ? { ...previous, n: previous.n + n } : { code, n });
  }
  return [...byLabel.values()];
}

/**
 * Carte de liste. Le lien de navigation ne couvre QUE l'aperçu (image + titre + chips) : les
 * actions (proposer, dupliquer, restaurer…) sont des boutons SIBLINGS, jamais imbriqués dans le
 * `<Link>` — un bouton dans une ancre casse le clic et l'accessibilité.
 */
function ListCard({
  list,
  actions,
  showCreator,
  reviewAction,
}: {
  list: ObjectListCard;
  actions?: ReactNode;
  showCreator?: boolean;
  reviewAction?: ReactNode;
}) {
  const updated = timeAgo(list.updatedAt);
  return (
    <div className="group relative flex flex-col overflow-hidden rounded-2xl border bg-surface shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      <Link
        href={`/listes/${list.id}`}
        className="flex flex-1 flex-col focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <div className="relative h-32 overflow-hidden">
          <CoverImage
            src={list.coverUrl}
            className="absolute inset-0 h-full w-full"
          />
          <span
            className="absolute inset-x-0 top-0 h-1"
            style={{
              background: (OTI_ACCENTS[list.accent] ?? OTI_ACCENTS.teal).ink,
            }}
          />
          {!reviewAction && (
            <span className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-[11px] font-bold text-ink shadow-sm">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  STATUS_DOT[list.status],
                )}
              />
              {STATUS_LABEL[list.status]}
            </span>
          )}
          <span className="absolute bottom-2 left-3 inline-flex items-center gap-1.5 rounded-md bg-ink px-2 py-0.5 text-[12px] font-bold text-ink-foreground">
            <MapPin className="h-3.5 w-3.5" /> {list.itemCount}{" "}
            {list.itemCount > 1 ? "lieux" : "lieu"}
          </span>
          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-md bg-ink px-2 py-0.5 text-[10px] font-bold text-ink-foreground">
            {list.kind === "dynamic" ? "Dynamique" : "Statique"}
            {list.isFeatured && (
              <span className="inline-flex items-center gap-0.5 normal-case tracking-normal text-inherit">
                <Star className="h-2.5 w-2.5 fill-current" /> à la une
              </span>
            )}
          </span>
        </div>
        <div className="flex flex-1 flex-col p-4">
          <h3 className="text-[16px] font-bold leading-tight text-ink group-hover:underline">
            {list.name}
          </h3>
          {showCreator && list.creatorName && (
            <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-ink-3">
              <Users className="h-3.5 w-3.5" /> Proposée par {list.creatorName}
            </div>
          )}
          {!showCreator && list.recipientLabel && (
            <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-ink-3">
              <Users className="h-3.5 w-3.5" /> Pour {list.recipientLabel}
            </div>
          )}
          {reviewAction && (
            <span className="mt-2 inline-flex w-fit items-center rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-bold text-warn-ink">
              À valider
            </span>
          )}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {typeChips(list.typeBreakdown).slice(0, 4).map((t) => (
              <TypeChip key={t.code} code={t.code} n={t.n} />
            ))}
          </div>
          <div className="mt-auto flex items-center border-t pt-3 text-[12px] text-ink-3">
            <span className="flex items-center gap-2">
              <span className="rounded bg-ink/5 px-1.5 py-0.5 text-[10px] font-bold uppercase">
                {list.lang}
              </span>
              {updated && (
                <span className="inline-flex items-center gap-1">
                  <Clock3 className="h-3 w-3" /> {updated}
                </span>
              )}
            </span>
          </div>
        </div>
      </Link>
      {reviewAction && (
        <div className="absolute right-3 top-3 z-10">{reviewAction}</div>
      )}
      {actions && (
        <div className="flex flex-wrap items-center gap-2 border-t p-3">
          {actions}
        </div>
      )}
    </div>
  );
}

/**
 * Échec de chargement d'une grille : jamais confondu avec « aucune liste ». Un opérateur qui
 * voit « Aucune liste à la une » alors que la requête a simplement échoué croirait à tort que son
 * organisation n'a rien mis en avant — la relance est l'action correctrice immédiate.
 */
function ReadNotice({
  query,
  message,
  onRetry,
}: {
  query: { isError: boolean; data?: readonly unknown[] };
  message: string;
  onRetry: () => void;
}) {
  if (!query.isError && query.data !== undefined) return null;
  const stale = Boolean(query.data?.length);
  return (
    <div
      className={cn(
        "mb-3 flex flex-wrap items-center gap-3 rounded-xl border p-4 text-sm",
        stale
          ? "justify-between border-warn-border bg-warn-bg text-warn-ink"
          : "flex-col justify-center border-danger-ink text-center text-ink",
      )}
    >
      <p role="status" className="flex items-center gap-2">
        {stale && (
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        {stale
          ? "Actualisation impossible. Ces données peuvent être obsolètes."
          : message}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 rounded-xl border border-primary-ink bg-surface px-4 py-2 font-bold text-primary-ink hover:bg-teal-tint"
      >
        Réessayer
      </button>
    </div>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 text-ink-3">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {label}
    </div>
  );
}

function CardsOrEmpty({
  cards,
  hasCriteria,
  onEditCriteria,
  empty,
  renderCard,
}: {
  cards: ObjectListCard[];
  hasCriteria: boolean;
  onEditCriteria: () => void;
  empty: string;
  renderCard: (list: ObjectListCard) => ReactNode;
}) {
  if (!cards.length) {
    return (
      <div className="grid min-h-24 place-items-center content-center gap-1 rounded-xl border border-dashed p-5 text-center text-sm text-ink-2">
        <p role="status">
          {hasCriteria ? "Aucune liste ne correspond à ces critères." : empty}
        </p>
        {hasCriteria && (
          <button
            type="button"
            onClick={onEditCriteria}
            className="min-h-11 font-bold text-primary-ink underline underline-offset-4"
          >
            Modifier les critères
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-5">
      {cards.map(renderCard)}
    </div>
  );
}

const primaryActionButton =
  "inline-flex items-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-[12px] font-bold text-primary-foreground transition hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-60";
const actionButton =
  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-semibold text-ink-2 transition hover:bg-ink/5 disabled:cursor-not-allowed disabled:opacity-50";

export default function ListsManageView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const orgId = useSessionStore((s) => s.orgId);
  const userId = useSessionStore((s) => s.userId);
  const [sectionTab, setSectionTab] = useState<SectionTab>("mine");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [featuredFilter, setFeaturedFilter] = useState<FeaturedFilter>("all");
  const [sharedOnly, setSharedOnly] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const filtersRef = useRef<HTMLDetailsElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const [vertical, setVertical] = useState(false);

  useEffect(() => {
    const tabs = tabListRef.current;
    if (!tabs || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setVertical(getComputedStyle(tabs).flexDirection === "column");
    });
    observer.observe(tabs);
    return () => observer.disconnect();
  }, []);

  // Cadrage 2026-09-07 règle 1 — création ouverte à tout membre connecté d'une organisation.
  const canCreate = useSessionStore(canCreateLists);
  const isAdmin = useSessionStore(isListsAdmin);

  // Clés incluant IDENTITÉ + organisation (revue architecte) : ces trois grilles portent des
  // listes PERSONNELLES et des capacités (`can_edit`…) propres à l'APPELANT, pas seulement à son
  // organisation. Sans `userId`, deux membres de la même ORG partageraient dans le cache mémoire
  // du même onglet la grille/les droits du premier arrivé — `Providers.buster` ne gouverne que la
  // réhydratation du cache PERSISTÉ au chargement, jamais les entrées déjà en mémoire.
  const myListsKey = listsQueryKeys.myLists(orgId, userId);
  const featuredListsKey = listsQueryKeys.featured(orgId, userId);
  const listProposalsKey = listsQueryKeys.proposals(orgId, userId);
  const myListsQuery = useQuery({
    queryKey: myListsKey,
    queryFn: listMyLists,
    staleTime: 30_000,
  });
  const featuredQuery = useQuery({
    queryKey: featuredListsKey,
    queryFn: listFeaturedLists,
    staleTime: 30_000,
  });
  const proposalsQuery = useQuery({
    queryKey: listProposalsKey,
    queryFn: listListProposals,
    staleTime: 30_000,
    enabled: isAdmin,
  });
  // Le cache peut être prêt avant l’hydratation de cette frontière Suspense.
  // Le premier rendu doit rester identique au serveur, compteurs compris.
  const hydrated = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  const restoring = useIsRestoring();
  const isLoading = (query: { isLoading: boolean; isPending: boolean }) =>
    !hydrated || query.isLoading || (restoring && query.isPending);
  const myListsLoading = isLoading(myListsQuery);
  const featuredLoading = isLoading(featuredQuery);
  const proposalsLoading = isAdmin && isLoading(proposalsQuery);

  const sectionParam = searchParams.get("section");
  const stateParam = searchParams.get("state");
  const reviewParam = searchParams.get("review");

  const replaceDeepLink = (section: SectionTab, state?: string) => {
    if (!sectionParam && !stateParam && !reviewParam) return;
    const params = new URLSearchParams();
    if (section !== "mine") params.set("section", section);
    if (state) params.set("state", state);
    const suffix = params.toString();
    router.replace(suffix ? `/listes?${suffix}` : "/listes");
  };

  // Les liens des notifications sont réhydratés à chaque navigation. Un `review` seul n'est
  // jamais suffisant : l'action reste réservée à un administrateur et à l'onglet À la une.
  useEffect(() => {
    const nextSection: SectionTab =
      sectionParam === "featured" || sectionParam === "archives"
        ? sectionParam
        : "mine";
    setSectionTab(nextSection);
    setFeaturedFilter(
      nextSection === "featured" && stateParam === "pending" && isAdmin
        ? "pending"
        : stateParam === "featured"
          ? "featured"
          : "all",
    );
    setStatusFilter(
      nextSection === "mine" &&
        (stateParam === "draft" || stateParam === "sent")
        ? stateParam
        : "all",
    );
    setReviewId(
      nextSection === "featured" && isAdmin && reviewParam ? reviewParam : null,
    );
  }, [isAdmin, reviewParam, sectionParam, stateParam]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      const filters = filtersRef.current;
      if (event.key !== "Escape" || !filters?.open) return;
      const returnFocus = filters.contains(document.activeElement);
      filters.open = false;
      if (returnFocus) filters.querySelector("summary")?.focus();
    };
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (
        filtersRef.current &&
        !filtersRef.current.contains(event.target as Node)
      )
        filtersRef.current.open = false;
    };
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
    };
  }, []);

  const myLists = myListsQuery.data ?? [];
  // Une liste personnelle NE DOIT JAMAIS disparaître de « Mes listes » parce que la requête « à la
  // une » a échoué : le dédup ne s'applique qu'aux id RÉELLEMENT confirmés à la une (données de
  // succès), jamais à un ensemble vide-par-échec qu'on confondrait avec « rien n'est à la une ».
  const featuredLists = featuredQuery.data ?? [];
  const proposals = proposalsQuery.data ?? [];
  // L'onglet « À la une » est l'unique espace collectif : les propositions en attente y sont
  // ajoutées pour les admins, sans jamais dupliquer une liste déjà publiée.
  const featuredAndPending = useMemo(() => {
    const byId = new Map(featuredLists.map((list) => [list.id, list]));
    if (isAdmin) {
      for (const proposal of proposals) {
        if (!byId.has(proposal.id)) byId.set(proposal.id, proposal);
      }
    }
    return [...byId.values()];
  }, [featuredLists, isAdmin, proposals]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: myListsKey });
    void queryClient.invalidateQueries({ queryKey: featuredListsKey });
    void queryClient.invalidateQueries({ queryKey: listProposalsKey });
  };
  // Une action sur une carte doit aussi invalider le DÉTAIL de CETTE liste (même identité) —
  // sinon ouvrir la fiche juste après montre encore l'état d'avant l'action (revue architecte).
  const invalidateDetail = (id: string) =>
    void queryClient.invalidateQueries({
      queryKey: listsQueryKeys.detail(id, userId, orgId),
    });
  const onActionError = (fallback: string) => (e: unknown) =>
    setErrorMessage(e instanceof Error ? e.message : fallback);

  const [naming, setNaming] = useState(false);
  const createBlank = useMutation({
    mutationFn: (name: string) => createListFromSelection(name, []),
    onSuccess: (id) => {
      setNaming(false);
      void queryClient.invalidateQueries({ queryKey: myListsKey });
      router.push(`/listes/${id}`);
    },
    onError: onActionError("Création de la liste impossible."),
  });
  // Une seule instance de mutation par action, partagée par toutes les cartes : `variables`
  // porte l'id en cours, ce qui permet de désactiver UNIQUEMENT le bouton de LA carte concernée.
  const proposeFeature = useMutation({
    mutationFn: (id: string) => requestListFeature(id),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: myListsKey });
      void queryClient.invalidateQueries({
        queryKey: notificationKeys.inbox(userId),
      });
      invalidateDetail(id);
    },
    onError: onActionError("Proposition à la une impossible."),
  });
  const toggleFeatured = useMutation({
    mutationFn: (vars: { id: string; featured: boolean }) =>
      setListFeatured(vars.id, vars.featured),
    onSuccess: (_data, vars) => {
      invalidateAll();
      void queryClient.invalidateQueries({
        queryKey: notificationKeys.inbox(userId),
      });
      invalidateDetail(vars.id);
    },
    onError: onActionError("Mise à la une impossible."),
  });
  const reviewProposal = useMutation({
    mutationFn: (vars: { id: string; accept: boolean }) =>
      reviewListFeature(vars.id, vars.accept),
    onSuccess: (_data, vars) => {
      invalidateAll();
      void queryClient.invalidateQueries({
        queryKey: notificationKeys.inbox(userId),
      });
      invalidateDetail(vars.id);
      setFeaturedFilter("all");
      setReviewId(null);
      replaceDeepLink("featured", "featured");
    },
    onError: onActionError("Traitement de la proposition impossible."),
  });
  const restore = useMutation({
    mutationFn: (id: string) => restoreList(id),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: myListsKey });
      invalidateDetail(id);
    },
    onError: onActionError("Restauration impossible."),
  });
  const duplicate = useMutation({
    mutationFn: (id: string) => duplicateList(id),
    onSuccess: (id) => {
      void queryClient.invalidateQueries({ queryKey: myListsKey });
      router.push(`/listes/${id}`);
    },
    onError: onActionError("Duplication impossible."),
  });

  const q = query.trim().toLowerCase();
  const matchesQuery = (l: ObjectListCard) =>
    !q ||
    `${l.name} ${l.recipientLabel ?? ""} ${l.creatorName ?? ""}`
      .toLowerCase()
      .includes(q);

  // Une liste personnelle reste dans « Mes listes », y compris si elle est aussi à la une : les
  // deux onglets sont désormais des vues distinctes, plus deux grilles de la même page.
  const activeMine = myLists.filter((l) => !l.isArchived);
  const archivedMine = myLists.filter((l) => l.isArchived);
  const hasActiveShareLink = (
    list: ObjectListCard & { hasActiveShareLink?: boolean },
  ) => list.hasActiveShareLink ?? list.status === "shared";
  const matchesShared = (list: ObjectListCard) =>
    !sharedOnly || hasActiveShareLink(list);
  const shownMine = (
    statusFilter === "all"
      ? activeMine
      : activeMine.filter((l) => l.status === statusFilter)
  )
    .filter(matchesQuery)
    .filter(matchesShared);
  const shownArchived = archivedMine.filter(matchesQuery);
  const isPendingProposal = (list: ObjectListCard) =>
    !list.isFeatured && proposals.some((proposal) => proposal.id === list.id);
  const shownFeatured = featuredAndPending
    .filter(
      (list) =>
        featuredFilter === "all" ||
        (featuredFilter === "pending"
          ? isPendingProposal(list)
          : list.isFeatured),
    )
    .filter(matchesQuery)
    .filter(matchesShared);
  const reviewedProposal = reviewId
    ? (proposals.find((proposal) => proposal.id === reviewId) ?? null)
    : null;
  const canReviewProposals =
    isAdmin && !proposalsLoading && proposalsQuery.isSuccess;
  const showReviewPanel =
    sectionTab === "featured" && canReviewProposals && reviewId !== null;
  const activeFilterCount =
    Number(
      (sectionTab === "featured" ? featuredFilter : statusFilter) !== "all",
    ) + Number(sharedOnly);

  function featureActions(list: ObjectListCard): ReactNode {
    const nodes: ReactNode[] = [];
    // Priorité stricte : ne JAMAIS proposer `setListFeatured(true)` sur la liste d'un collègue —
    // la base le refuse (même garde que ListComposeView, revue architecte). Ici les grilles ne
    // montrent que des listes propres (Mes listes/Archives) ou déjà à la une (À la une), donc le
    // cas ne se produit pas en pratique, mais la garde reste correcte si une carte listait un jour
    // une proposition tierce.
    const isOwnList = list.createdBy === userId;
    if (list.canManageFeature && (list.isFeatured || isOwnList)) {
      nodes.push(
        <button
          key="manage-feature"
          type="button"
          disabled={
            toggleFeatured.isPending && toggleFeatured.variables?.id === list.id
          }
          onClick={() =>
            toggleFeatured.mutate({ id: list.id, featured: !list.isFeatured })
          }
          className={actionButton}
        >
          <Star className="h-3.5 w-3.5" />{" "}
          {list.isFeatured ? "Retirer de la une" : "Mettre à la une"}
        </button>,
      );
    } else if (list.canProposeFeature && !list.isFeatured) {
      if (list.featureRequestedAt) {
        nodes.push(
          <span
            key="pending"
            className="inline-flex items-center gap-1.5 rounded-lg bg-ink/5 px-2.5 py-1.5 text-[12px] font-semibold text-ink-3"
          >
            <Star className="h-3.5 w-3.5" /> Proposition envoyée
          </span>,
        );
      } else {
        nodes.push(
          <button
            key="propose"
            type="button"
            disabled={
              proposeFeature.isPending && proposeFeature.variables === list.id
            }
            onClick={() => proposeFeature.mutate(list.id)}
            className={actionButton}
          >
            <Star className="h-3.5 w-3.5" /> Proposer à la une
          </button>,
        );
      }
    }
    return nodes.length > 0 ? <>{nodes}</> : null;
  }

  function duplicateAction(list: ObjectListCard): ReactNode {
    return (
      <button
        key="duplicate"
        type="button"
        disabled={duplicate.isPending && duplicate.variables === list.id}
        onClick={() => duplicate.mutate(list.id)}
        className={actionButton}
      >
        {duplicate.isPending && duplicate.variables === list.id ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : null}
        Dupliquer
      </button>
    );
  }

  const switchSection = (section: SectionTab) => {
    if (filtersRef.current) filtersRef.current.open = false;
    replaceDeepLink(section);
    setSectionTab(section);
    setReviewId(null);
    setSharedOnly(false);
    if (section === "mine") setStatusFilter("all");
    if (section === "featured") setFeaturedFilter("all");
  };
  function focusTab(index: number) {
    switchSection(SECTIONS[index][0]);
    tabListRef.current
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [index]?.focus();
  }

  function editCriteria() {
    if (q) {
      searchRef.current?.focus();
      searchRef.current?.select();
    } else if (filtersRef.current) {
      filtersRef.current.open = true;
      filtersRef.current.querySelector("select")?.focus();
    }
  }

  function retry(query: { refetch: () => Promise<unknown> }) {
    // Le bouton peut disparaître dès la relance. Ne pas déplacer le focus après le réseau.
    resultsRef.current?.focus();
    void query.refetch();
  }

  const personalReady = !myListsLoading && myListsQuery.isSuccess;
  const featuredReady = !featuredLoading && featuredQuery.isSuccess;
  const allFeaturedReady = featuredReady && (!isAdmin || canReviewProposals);
  // Un zéro n’est utile que si la lecture a abouti. Mes listes et Archives
  // partagent une requête. À la une compte les listes publiées, hors propositions.
  const counts: Record<SectionTab, number | null> = {
    mine: personalReady ? activeMine.length : null,
    archives: personalReady ? archivedMine.length : null,
    featured: featuredReady ? featuredLists.length : null,
  };
  const hasCriteria =
    Boolean(q) || (sectionTab !== "archives" && activeFilterCount > 0);
  const selectedState =
    sectionTab === "featured" ? featuredFilter : statusFilter;
  const stateOptions =
    sectionTab === "featured"
      ? ([
          ["all", "Tous les états"],
          ["featured", "À la une"],
          ...(isAdmin ? [["pending", "À valider"]] : []),
        ] as Array<[FeaturedFilter, string]>)
      : ([
          ["all", "Tous les états"],
          ["draft", "Brouillons"],
          ["sent", "Envoyées"],
        ] as Array<[StatusFilter, string]>);

  return (
    <div className={styles.page}>
      <header
        className={cn(styles.header, "relative z-20 border-b bg-surface")}
      >
        <div className={styles.toolbar}>
          {/* Le titre est déjà écrit dans la barre du haut (audit 3.9). */}
          <h1 className="sr-only">Listes</h1>
          <p className={cn(styles.intro, "page-intro")}>Partagez ou imprimez vos sélections.</p>
          {canCreate && (
            <button
              type="button"
              disabled={createBlank.isPending}
              onClick={() => setNaming(true)}
              className={cn(
                styles.create,
                "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-sm font-bold text-primary-foreground hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-[0.55]",
              )}
            >
              <Plus className="h-3.5 w-3.5" /> Nouvelle liste
            </button>
          )}
          <div
            ref={tabListRef}
            className={cn(styles.tabs, "page-sections")}
            role="tablist"
            aria-label="Espaces de listes"
            aria-orientation={vertical ? "vertical" : "horizontal"}
          >
            {SECTIONS.map(([section, label, Icon], index) => (
              <button
                key={section}
                id={"list-tab-" + section}
                type="button"
                role="tab"
                aria-selected={sectionTab === section}
                tabIndex={sectionTab === section ? 0 : -1}
                onClick={() => switchSection(section)}
                onKeyDown={(event) => {
                  const size = SECTIONS.length;
                  const previous = (index + size - 1) % size;
                  const next = (index + 1) % size;
                  const targets: Record<string, number> = {
                    ArrowLeft: previous,
                    ArrowRight: next,
                    Home: 0,
                    End: size - 1,
                    ...(vertical ? { ArrowUp: previous, ArrowDown: next } : {}),
                  };
                  if (!Object.hasOwn(targets, event.key)) return;
                  event.preventDefault();
                  focusTab(targets[event.key]);
                }}
                className={styles.tab}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
                {counts[section] !== null && (
                  <span className={styles.count}>{counts[section]}</span>
                )}
              </button>
            ))}
          </div>
          <div className={styles.tools}>
            <label className={styles.search}>
              Rechercher une liste
              <span className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-full border border-input bg-surface px-2.5 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
                <Search
                  className="h-4 w-4 shrink-0 text-ink-3"
                  aria-hidden="true"
                />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Nom de liste"
                  className="w-full min-w-0 border-0 bg-transparent p-0 text-base font-normal text-ink placeholder:text-ink-3"
                />
              </span>
            </label>
            {sectionTab !== "archives" && (
              <details ref={filtersRef} className="relative">
                <summary className="inline-flex min-h-11 w-full cursor-pointer list-none items-center justify-center gap-1 rounded-lg border border-input px-2 text-sm font-semibold text-ink-2 hover:bg-ink/5">
                  <SlidersHorizontal className="h-3.5 w-3.5" /> Filtres
                  {activeFilterCount > 0 && (
                    <span className="grid h-4 min-w-4 place-items-center rounded-full bg-orange px-1 text-[10px] text-orange-foreground">
                      {activeFilterCount}
                    </span>
                  )}
                </summary>
                <div className="absolute right-0 z-20 mt-2 w-64 max-w-[calc(100vw-4rem)] rounded-xl border bg-surface p-3 text-sm shadow-lg">
                  <label className="block font-bold text-ink-2">
                    État
                    <select
                      value={selectedState}
                      onChange={(e) =>
                        sectionTab === "featured"
                          ? setFeaturedFilter(e.target.value as FeaturedFilter)
                          : setStatusFilter(e.target.value as StatusFilter)
                      }
                      className="mt-1.5 min-h-11 w-full rounded-lg border border-input bg-surface px-2 py-1 text-base leading-normal"
                    >
                      {stateOptions.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mt-2 flex min-h-11 items-center gap-2 text-ink-2">
                    <input
                      type="checkbox"
                      checked={sharedOnly}
                      onChange={(e) => setSharedOnly(e.target.checked)}
                    />{" "}
                    Avec un lien actif
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter("all");
                      setFeaturedFilter("all");
                      setSharedOnly(false);
                    }}
                    className="min-h-11 font-semibold text-primary-ink hover:underline"
                  >
                    Réinitialiser
                  </button>
                </div>
              </details>
            )}
          </div>
        </div>
      </header>
      <NameListDialog open={naming} busy={createBlank.isPending} onOpenChange={setNaming} onSubmit={(name) => createBlank.mutate(name)} />

      <div
        ref={resultsRef}
        role="tabpanel"
        aria-labelledby={"list-tab-" + sectionTab}
        tabIndex={0}
        className={cn(
          styles.results,
          "p-5 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:p-6",
        )}
      >
        <div className="mx-auto max-w-6xl">
          {errorMessage && (
            <div
              role="alert"
              className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-danger-border bg-danger-bg p-3 text-[12.5px] text-danger-ink"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="font-semibold hover:underline"
              >
                Fermer
              </button>
            </div>
          )}
          {/* L'onglet actif nomme déjà la section : titre réservé aux lecteurs d'écran. */}
          <h2 className="sr-only">
            {sectionTab === "mine"
              ? "Mes listes"
              : sectionTab === "featured"
                ? "À la une"
                : "Archives"}
          </h2>
          {sectionTab === "featured" && (
            <p className="mb-4 text-sm text-ink-3">Sélections de l’organisation</p>
          )}
          {activeFilterCount > 0 && sectionTab !== "archives" && (
            <div className="mb-4 flex flex-wrap gap-2">
              {selectedState !== "all" && (
                <button
                  type="button"
                  onClick={() =>
                    sectionTab === "featured"
                      ? setFeaturedFilter("all")
                      : setStatusFilter("all")
                  }
                  className="inline-flex items-center gap-1 rounded-full bg-ink/5 px-2.5 py-1 text-[12px] text-ink-3"
                >
                  {stateOptions.find(([value]) => value === selectedState)?.[1]}{" "}
                  <X className="h-3 w-3" />
                </button>
              )}
              {sharedOnly && (
                <button
                  type="button"
                  onClick={() => setSharedOnly(false)}
                  className="inline-flex items-center gap-1 rounded-full bg-ink/5 px-2.5 py-1 text-[12px] text-ink-3"
                >
                  Lien actif <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
          {sectionTab !== "featured" && !myListsLoading && (
            <ReadNotice
              query={myListsQuery}
              message={
                sectionTab === "archives"
                  ? "Impossible de charger vos archives."
                  : "Impossible de charger les listes."
              }
              onRetry={() => retry(myListsQuery)}
            />
          )}
          {sectionTab === "featured" && !featuredLoading && (
            <ReadNotice
              query={featuredQuery}
              message="Impossible de charger les listes à la une de l’organisation."
              onRetry={() => retry(featuredQuery)}
            />
          )}
          {sectionTab === "featured" && isAdmin && !proposalsLoading && (
            <ReadNotice
              query={proposalsQuery}
              message="Impossible de charger les propositions en attente."
              onRetry={() => retry(proposalsQuery)}
            />
          )}
          {showReviewPanel && (
            <section
              aria-label="Validation d’une proposition"
              className="mb-5 rounded-xl border border-warn-border bg-warn-bg p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-ink">
                    {reviewedProposal
                      ? "Proposition à la une"
                      : "Proposition déjà traitée"}
                  </h3>
                  {reviewedProposal ? (
                    <p className="mt-1 text-[13px] text-ink-3">
                      {reviewedProposal.creatorName
                        ? `${reviewedProposal.creatorName} propose `
                        : ""}
                      « {reviewedProposal.name} ».
                    </p>
                  ) : (
                    <p className="mt-1 text-[13px] text-ink-3">
                      Cette proposition n’est plus en attente ou n’est plus
                      accessible.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReviewId(null);
                    replaceDeepLink(
                      "featured",
                      featuredFilter === "all" ? undefined : featuredFilter,
                    );
                  }}
                  className="rounded p-1 text-ink-3 hover:bg-warn-bg"
                  aria-label="Fermer la proposition"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {reviewedProposal && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Link
                    href={`/listes/${reviewedProposal.id}`}
                    className="text-[12.5px] font-semibold text-primary-ink hover:underline"
                  >
                    Voir la liste
                  </Link>
                  <button
                    type="button"
                    disabled={reviewProposal.isPending}
                    onClick={() =>
                      reviewProposal.mutate({
                        id: reviewedProposal.id,
                        accept: true,
                      })
                    }
                    className={primaryActionButton}
                  >
                    Mettre à la une
                  </button>
                  <button
                    type="button"
                    disabled={reviewProposal.isPending}
                    onClick={() =>
                      reviewProposal.mutate({
                        id: reviewedProposal.id,
                        accept: false,
                      })
                    }
                    className={actionButton}
                  >
                    Refuser
                  </button>
                </div>
              )}
            </section>
          )}
          {sectionTab !== "featured" && myListsLoading && (
            <Loading
              label={
                sectionTab === "mine"
                  ? "Chargement des listes…"
                  : "Chargement des archives…"
              }
            />
          )}
          {sectionTab === "mine" &&
            !myListsLoading &&
            (personalReady || shownMine.length > 0) && (
              <CardsOrEmpty
                cards={shownMine}
                hasCriteria={hasCriteria}
                onEditCriteria={editCriteria}
                empty="Vous n’avez pas encore de liste."
                renderCard={(list) => (
                  <ListCard
                    key={list.id}
                    list={list}
                    actions={
                      <>
                        {featureActions(list)}
                        {duplicateAction(list)}
                      </>
                    }
                  />
                )}
              />
            )}
          {sectionTab === "archives" &&
            !myListsLoading &&
            (personalReady || shownArchived.length > 0) && (
              <CardsOrEmpty
                cards={shownArchived}
                hasCriteria={hasCriteria}
                onEditCriteria={editCriteria}
                empty="Aucune liste archivée."
                renderCard={(list) => (
                  <ListCard
                    key={list.id}
                    list={list}
                    actions={
                      <>
                        {list.canRestore && (
                          <button
                            type="button"
                            disabled={
                              restore.isPending && restore.variables === list.id
                            }
                            onClick={() => restore.mutate(list.id)}
                            className={actionButton}
                          >
                            Restaurer
                          </button>
                        )}
                        {duplicateAction(list)}
                      </>
                    }
                  />
                )}
              />
            )}
          {sectionTab === "featured" &&
            (featuredLoading || proposalsLoading) && (
              <Loading label="Chargement des listes à la une…" />
            )}
          {sectionTab === "featured" &&
            hydrated &&
            (allFeaturedReady || shownFeatured.length > 0) && (
              <CardsOrEmpty
                cards={shownFeatured}
                hasCriteria={hasCriteria}
                onEditCriteria={editCriteria}
                empty="Aucune liste à la une."
                renderCard={(list) => {
                  const pending = isPendingProposal(list);
                  return (
                    <ListCard
                      key={list.id}
                      list={list}
                      showCreator={pending}
                      reviewAction={
                        pending ? (
                          canReviewProposals ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (filtersRef.current)
                                  filtersRef.current.open = false;
                                setReviewId(list.id);
                              }}
                              className="grid min-h-11 min-w-11 place-items-center rounded-full bg-warn-bg text-warn-ink shadow-sm hover:bg-warn-bg"
                              aria-label={`Valider la proposition ${list.name}`}
                            >
                              <Clock3 className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <span className="inline-flex min-h-11 items-center gap-1 rounded-full bg-warn-bg px-2 text-[11px] font-bold text-warn-ink">
                              <Clock3 className="h-3.5 w-3.5" />À valider
                            </span>
                          )
                        ) : undefined
                      }
                      actions={
                        pending ? undefined : (
                          <>
                            {featureActions(list)}
                            {duplicateAction(list)}
                          </>
                        )
                      }
                    />
                  );
                }}
              />
            )}
        </div>
      </div>
    </div>
  );
}
