"use client";
import { crmQueryKeys } from '../../lib/crm-query-keys';


// Annuaire des ACTEURS (§61, design v2 + rectifs PO points 6+7) — l'entité CRM
// principale. Les filtres UTILES (sujet normalisé / statut actif-traité / période)
// sont appliqués CÔTÉ SERVEUR par api.list_crm_directory : tous les agrégats
// (compteurs, dernière interaction, top sujets) reviennent filtrés, donc les KPI
// du bandeau se recalculent d'eux-mêmes. Les ex-chips « type d'objet » (jugées
// inutiles par le PO) sont supprimées.
//
// RECHERCHE (PO 2026-07-27) : elle vient du champ du HEADER (crm-search-store) — il n'y a
// plus de champ local ici, une seule surface possède la recherche. Elle est SERVEUR (p_search)
// car téléphone et e-mail vivent dans actor_channel et n'entrent pas dans le payload (PII).
//
// TROIS notions de filtre, volontairement distinctes — les confondre rend des libellés faux :
//   effectiveSearch        → le paramètre p_search (rien n'est envoyé sous 2 caractères)
//   hasServerFilters       → la clé React Query, le ratio « X / Y », le choix d'état vide
//   hasInteractionFilters  → « X sur la sélection » et la note « acteurs masqués ». La
//                            recherche restreint les ACTEURS, elle ne filtre pas leurs
//                            INTERACTIONS : elle ne doit donc pas allumer ces libellés.

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, CircleHelp, UserPlus } from 'lucide-react';
import { listCrmDirectory, listDemandTopics, type CrmDirectoryEntry, type CrmDirectoryFilters } from '../../services/crm';
import { effectiveCrmSearch, useCrmSearchStore } from '../../store/crm-search-store';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { Kpi, Pav } from './crm-primitives';
import {
  CrmFilterBar,
  PERIOD_DEFAULT,
  STATUS_DEFAULT,
  periodFromOf,
  statusValueOf,
  type PeriodItem,
  type StatusItem,
} from './CrmFilterBar';
import { CrmActorNewModal } from './CrmActorModals';
import { EmptyState } from '../../components/common/EmptyState';
import { SkeletonBlock } from '../../components/common/SkeletonBlock';
import { CRM_READ_ONLY_REASON, formatRelative, interactionTypeLabelOf, sortableName, topicTintOf } from './crm-view-utils';


const PAGE_SIZE = 50;

type SortKey = 'name' | 'places' | 'last' | 'count';
interface Sort { key: SortKey; dir: 'ascending' | 'descending' }

const SORTS: Record<SortKey, (a: CrmDirectoryEntry, b: CrmDirectoryEntry) => number> = {
  name: (a, b) => sortableName(a.displayName).localeCompare(sortableName(b.displayName), 'fr'),
  places: (a, b) => (a.objects[0]?.objectName ?? '').localeCompare(b.objects[0]?.objectName ?? '', 'fr'),
  last: (a, b) => (a.lastInteractionAt ?? '').localeCompare(b.lastInteractionAt ?? ''),
  count: (a, b) => a.interactionCount - b.interactionCount,
};

/** Le sélecteur des cartes dit le même tri que les en-têtes du tableau, sens compris. */
const SORT_CHOICES: ReadonlyArray<[SortKey, Sort['dir'], string]> = [
  ['name', 'ascending', 'Nom (A → Z)'],
  ['name', 'descending', 'Nom (Z → A)'],
  ['places', 'ascending', 'Établissement (A → Z)'],
  ['places', 'descending', 'Établissement (Z → A)'],
  ['last', 'descending', 'Dernière interaction (la plus récente d’abord)'],
  ['last', 'ascending', 'Dernière interaction (la plus ancienne d’abord)'],
  ['count', 'descending', 'Interactions (le plus d’abord)'],
  ['count', 'ascending', 'Interactions (le moins d’abord)'],
];

/** Dates et compteurs : le plus récent ou le plus grand d'abord ; les textes de A à Z. */
function firstDirection(key: SortKey): Sort['dir'] {
  return key === 'last' || key === 'count' ? 'descending' : 'ascending';
}

function SortHeader({ label, column, sort, onSort }: { label: string; column: SortKey; sort: Sort | null; onSort: (key: SortKey) => void }) {
  const active = sort?.key === column ? sort.dir : undefined;
  return (
    <th scope="col" aria-sort={active}>
      <button type="button" className="crm-sort" onClick={() => onSort(column)}>
        {label}
        <span aria-hidden="true">{active === 'ascending' ? ' ↑' : active === 'descending' ? ' ↓' : ''}</span>
      </button>
    </th>
  );
}

/** Pause avant d'interroger le serveur — la frappe reste fluide, le réseau ne suit pas lettre à lettre. */
const SEARCH_DEBOUNCE_MS = 250;

/** Une seule cible conserve le focus et le retour du tiroir, même pendant le défilement. */
function CreateActorButton({ canWrite, onOpen }: { canWrite: boolean; onOpen: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [floating, setFloating] = useState(false);
  useEffect(() => {
    if (!canWrite || !anchor.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setFloating(!entry.isIntersecting));
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, [canWrite]);
  const showFloating = canWrite && floating;
  return (
    <span ref={anchor} className="crm-create-anchor">
      <button
        type="button"
        className={showFloating ? 'crm-fab' : 'crm-btn primary'}
        aria-label="Nouvel acteur"
        disabled={!canWrite}
        title={canWrite ? undefined : CRM_READ_ONLY_REASON}
        onClick={onOpen}
      >
        <UserPlus size={showFloating ? 18 : 13} aria-hidden />
        <span className={showFloating ? 'crm-fab__label' : undefined}>Nouvel acteur</span>
      </button>
    </span>
  );
}

export function CrmAnnuaire({ canWrite, onOpenActor }: { canWrite: boolean; onOpenActor: (actorId: string) => void }) {
  const queryClient = useQueryClient();
  // La recherche vit dans PageSearch, posé par la page CRM au-dessus de l'annuaire — ici on la lit.
  const rawSearch = useCrmSearchStore((state) => state.search);
  const debouncedSearch = useDebouncedValue(rawSearch, SEARCH_DEBOUNCE_MS);
  const effectiveSearch = effectiveCrmSearch(debouncedSearch);
  // Filtres partagés (PO points 6+7) — défaut Toutes + Tout = ensemble complet (fix point 7).
  const [topicCode, setTopicCode] = useState('');
  const [statusItem, setStatusItem] = useState<StatusItem>(STATUS_DEFAULT);
  const [periodItem, setPeriodItem] = useState<PeriodItem>(PERIOD_DEFAULT);
  const [newActorOpen, setNewActorOpen] = useState(false);
  const compact = useMediaQuery('(max-width: 640px)');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const filtersTrigger = useRef<HTMLButtonElement>(null);

  const topicsQuery = useQuery({ queryKey: crmQueryKeys.demandTopics, queryFn: listDemandTopics });

  // Borne `from` STABLE par sélection (minuit local, précision jour) : un Date.now() brut
  // par render changerait la queryKey en boucle et relancerait la requête. « Tout » = undefined.
  const from = useMemo(() => periodFromOf(periodItem), [periodItem]);

  const status = statusValueOf(statusItem);
  // Filtres d'INTERACTIONS : eux seuls restreignent les interactions comptées (et font donc
  // disparaître les acteurs « lien seul »). La recherche n'en fait PAS partie.
  const hasInteractionFilters = Boolean(topicCode) || status !== undefined || from !== undefined;
  const activeFilters = [
    topicCode && (topicsQuery.data?.find((topic) => topic.code === topicCode)?.name ?? topicCode),
    status && statusItem,
    from && periodItem,
  ].filter(Boolean);
  // Tout ce qui part au serveur — pilote la clé de cache et les libellés de volumétrie.
  const hasServerFilters = hasInteractionFilters || effectiveSearch !== undefined;
  const filters = useMemo<CrmDirectoryFilters>(
    () => ({
      ...(topicCode ? { topicCode } : {}),
      ...(status ? { status } : {}),
      ...(from ? { from } : {}),
      ...(effectiveSearch ? { search: effectiveSearch } : {}),
    }),
    [topicCode, status, from, effectiveSearch],
  );

  // Sans filtre : MÊME clé que le shell (['crm-directory']) → cache réseau partagé.
  // Avec filtres : clé dédiée — les consommateurs partagés du shell (résolution de noms
  // de la vue établissement, datalists des tâches) restent sur la liste NON filtrée.
  const directoryQuery = useQuery({
    queryKey: hasServerFilters ? crmQueryKeys.directory(filters) : crmQueryKeys.directory(),
    queryFn: () => listCrmDirectory(hasServerFilters ? filters : undefined),
    // Changer un filtre garde la liste précédente affichée pendant le fetch (pas de collapse).
    placeholderData: keepPreviousData,
  });
  const entries = useMemo(() => directoryQuery.data ?? [], [directoryQuery.data]);

  // Amorçage du modal « Nouvel acteur » : la liste CRM non filtrée donne des suggestions
  // immédiates. Elle n'est PAS exhaustive (un établissement sans acteur n'y figure pas) :
  // CrmActorNewModal la complète à la frappe via la recherche objet Bertel.
  const baseDirectoryQuery = useQuery({ queryKey: crmQueryKeys.directory(), queryFn: () => listCrmDirectory() });
  const newActorObjects = useMemo(() => {
    const byId = new Map<string, { objectId: string; objectName: string }>();
    for (const entry of baseDirectoryQuery.data ?? []) {
      for (const object of entry.objects) {
        if (!byId.has(object.objectId)) byId.set(object.objectId, { objectId: object.objectId, objectName: object.objectName });
      }
    }
    return [...byId.values()].sort((a, b) => a.objectName.localeCompare(b.objectName));
  }, [baseDirectoryQuery.data]);

  // Le filtrage est intégralement serveur — plus de tamis client (il ne verrait de toute
  // façon ni les téléphones ni les e-mails, absents du payload).
  // Tri local sur la liste reçue ; 50 acteurs à la fois (734 lignes d'un coup auparavant).
  const [sort, setSort] = useState<Sort | null>(null);
  const rows = useMemo(() => {
    if (!sort) return entries;
    const compare = SORTS[sort.key];
    return [...entries].sort((a, b) => (sort.dir === 'ascending' ? compare(a, b) : compare(b, a)));
  }, [entries, sort]);
  const viewKey = `${JSON.stringify(filters)}|${sort?.key ?? ''}|${sort?.dir ?? ''}`;
  const [page, setPage] = useState({ key: viewKey, shown: PAGE_SIZE });
  const shown = page.key === viewKey ? page.shown : PAGE_SIZE;
  const visible = rows.slice(0, shown);
  // « 50 de plus » : le clavier arrive sur le premier acteur ajouté, que le bouton reste ou non.
  const rootRef = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  useEffect(() => {
    if (focusRow.current === null) return;
    rootRef.current?.querySelector<HTMLElement>(`[data-row="${focusRow.current}"]`)?.focus();
    focusRow.current = null;
  });
  const showMore = () => {
    focusRow.current = shown;
    setPage({ key: viewKey, shown: shown + PAGE_SIZE });
  };
  const onSort = (key: SortKey) => setSort((current) => (current?.key === key
    ? { key, dir: current.dir === 'ascending' ? 'descending' : 'ascending' }
    : { key, dir: firstDirection(key) }));

  // KPI Interactions réactif (PO point 7) : le SERVEUR filtre tous les agrégats (sujet/statut/
  // période appliqués à interaction_count). Quand une période est bornée (`from`), le KPI lit
  // ce total filtré (« Interactions (période) »). Sinon — période = Tout, défaut — on lit le
  // total all-time `interaction_count` (« Interactions (toutes) ») : c'est le fix du bug
  // « Toutes + Tout n'affichait que 2 mois » (l'ancien KPI montrait la fenêtre 12 mois).
  const totalInteractions = entries.reduce((sum, entry) => sum + entry.interactionCount, 0);
  const interactionsKpiLabel = from ? 'Interactions (période)' : 'Interactions (toutes)';
  const totalObjects = entries.reduce((sum, entry) => sum + entry.objectCount, 0);

  // KPI « Acteurs suivis » = filtré / global (rectif PO v5 point 2). Le global = la longueur
  // de l'annuaire NON filtré (la query partagée ['crm-directory'] du shell, déjà en cache) ;
  // le filtré = l'annuaire courant (entries). Sous filtre on affiche « X / Y » + un sous-libellé ;
  // sans filtre, juste le global (pas de fraction redondante Y / Y).
  const globalActorCount = baseDirectoryQuery.data?.length ?? entries.length;
  const followedActorsValue = hasServerFilters ? `${entries.length} / ${globalActorCount}` : String(globalActorCount);

  if (directoryQuery.isPending) {
    return (
      <div role="status" aria-busy="true" aria-label="Chargement de l'annuaire" className="crm-loading-skeleton">
        <SkeletonBlock className="h-10 w-full rounded-shellMd" />
        {Array.from({ length: 6 }, (_, index) => (
          <SkeletonBlock key={index} className="h-10 w-full rounded-shellSm" />
        ))}
        <div className="crm-loading-skeleton__row" aria-hidden="true">
          <SkeletonBlock className="h-5 flex-1 rounded-shellMd" />
          <SkeletonBlock className="h-5 flex-1 rounded-shellMd" />
          <SkeletonBlock className="h-5 flex-1 rounded-shellMd" />
        </div>
      </div>
    );
  }
  if (directoryQuery.isError) {
    return <div className="inline-alert">Échec du chargement de l&apos;annuaire : {(directoryQuery.error as Error).message}</div>;
  }

  const filterBar = (
    <CrmFilterBar
      topicCode={topicCode}
      status={statusItem}
      period={periodItem}
      topics={topicsQuery.data ?? []}
      onChange={(next) => {
        setTopicCode(next.topicCode);
        setStatusItem(next.status);
        setPeriodItem(next.period);
      }}
    />
  );

  return (
    <div ref={rootRef} className="crm-body crm-directory">
      <div className="crm-toolbar">
        {compact && (
          <button type="button" ref={filtersTrigger} className="crm-btn"
            aria-controls={filtersId} aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}>
            Filtres{activeFilters.length > 0 && ` (${activeFilters.length})`}
          </button>
        )}
        {!compact && filterBar}
        <div className="crm-toolbar__right">
          {!compact && <span>{rows.length} acteur{rows.length > 1 ? 's' : ''}</span>}
          {(rows.length > 0 || hasServerFilters || !canWrite) && (
            <CreateActorButton canWrite={canWrite} onOpen={() => setNewActorOpen(true)} />
          )}
        </div>
      </div>
      {compact && (
        <div id={filtersId} hidden={!filtersOpen}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setFiltersOpen(false);
              filtersTrigger.current?.focus();
            }
          }}>
          <div className="crm-directory__filters">
            {filterBar}
            <label className="crm-filter">
              <span className="crm-filter__label">Trier par</span>
              <select className="crm-select" value={sort ? `${sort.key}:${sort.dir}` : ''} onChange={(event) => {
                const choice = SORT_CHOICES.find(([key, dir]) => `${key}:${dir}` === event.target.value);
                setSort(choice ? { key: choice[0], dir: choice[1] } : null);
              }}>
                <option value="">Ordre par défaut</option>
                {SORT_CHOICES.map(([key, dir, label]) => (
                  <option key={`${key}:${dir}`} value={`${key}:${dir}`}>{label}</option>
                ))}
              </select>
            </label>
            <button type="button" className="crm-btn" onClick={() => {
              setFiltersOpen(false);
              filtersTrigger.current?.focus();
            }}>Voir les résultats</button>
          </div>
        </div>
      )}
      {compact && hasInteractionFilters && (
        <div className="crm-directory__active">
          <span>{activeFilters.join(' · ')}</span>
          <button type="button" className="crm-btn" onClick={() => {
            setTopicCode('');
            setStatusItem(STATUS_DEFAULT);
            setPeriodItem(PERIOD_DEFAULT);
            filtersTrigger.current?.focus();
          }}>Réinitialiser</button>
        </div>
      )}
      {/* Note réservée aux filtres d'INTERACTIONS : eux seuls masquent les acteurs sans
          interaction correspondante. Une recherche seule ne le fait pas — l'afficher alors
          annoncerait un comportement qui n'a pas lieu. */}
      {hasInteractionFilters && (
        <div className="crm-filter-note">
          Filtres appliqués aux compteurs. Les acteurs sans interaction correspondante sont masqués.
        </div>
      )}
      {effectiveSearch && !hasInteractionFilters && (
        <div className="crm-filter-note">
          Recherche « {effectiveSearch} » parmi les noms, prénoms, établissements rattachés, téléphones et e-mails.
        </div>
      )}

      {rows.length > 0 && compact && (
        <ul className="crm-people" role="list" aria-label="Annuaire des acteurs">
          {visible.map((entry, index) => {
            const first = entry.objects[0];
            const extraCount = entry.objects.length - 1;
            const labelId = `crm-person-${entry.actorId}`;
            // topTopics is a ranked subset for the selection. It conveys no open/closed state.
            const [topic, ...others] = entry.topTopics.filter((value) => value.name.trim());
            return (
              <li key={entry.actorId}>
                <button
                  type="button"
                  className="crm-people__card"
                  data-row={index}
                  aria-labelledby={labelId}
                  aria-describedby={`${labelId}-details`}
                  onClick={() => onOpenActor(entry.actorId)}
                >
                  <span className="crm-people__heading">
                    <Pav name={entry.displayName} tintKey={entry.actorId} photoUrl={entry.photoUrl} />
                    <strong id={labelId}>{entry.displayName}</strong>
                    <ChevronRight className="crm-row__go" size={14} aria-hidden />
                  </span>
                  <span id={`${labelId}-details`}>
                    <span className="crm-people__place">
                      {first ? [first.objectName, first.roleName].filter(Boolean).join(' · ') : 'Sans établissement'}
                    </span>
                    {extraCount > 0 && (
                      <span className="crm-people__extra">
                        + {extraCount} autre{extraCount > 1 ? 's' : ''} établissement{extraCount > 1 ? 's' : ''}
                      </span>
                    )}
                    <span className="crm-people__recent">
                      {entry.lastInteractionType
                        ? `${interactionTypeLabelOf(entry.lastInteractionType)} · ${formatRelative(entry.lastInteractionAt)}`
                        : 'Aucune interaction'}
                      <span className="sr-only"> · {entry.interactionCount} interaction{entry.interactionCount > 1 ? 's' : ''} {hasInteractionFilters ? 'sur la sélection' : 'au total'}</span>
                    </span>
                    {topic && (
                      <span className="crm-people__topics">
                        <span className="crm-people__topics-label">Sujets</span>
                        <span className={`topic-chip topic-pill topic--${topicTintOf(topic.code)}`} title={topic.name}>{topic.name}</span>
                        {others.length > 0 && (
                          <>
                            <span className="topic-chip crm-people__more" aria-hidden="true">
                              + {others.length} autre{others.length > 1 ? 's' : ''} sujet{others.length > 1 ? 's' : ''}
                            </span>
                            <span className="sr-only">, {others.map((other) => other.name).join(', ')}</span>
                          </>
                        )}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > 0 && !compact && (
        <div className="crm-list" role="region" aria-labelledby="crm-directory-caption">
          <table className="crm-list__table">
            <caption id="crm-directory-caption" className="sr-only">Annuaire des acteurs</caption>
            <thead>
              <tr className="crm-list__head">
                <SortHeader label="Acteur" column="name" sort={sort} onSort={onSort} />
                <SortHeader label="Établissements" column="places" sort={sort} onSort={onSort} />
                <SortHeader label="Dernière interaction" column="last" sort={sort} onSort={onSort} />
                <SortHeader label="Interactions" column="count" sort={sort} onSort={onSort} />
                <th scope="col">Sujets</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((entry, index) => {
                const first = entry.objects[0];
                const extraCount = entry.objects.length - 1;
                return (
                  <tr key={entry.actorId} className="crm-row">
                    <th scope="row">
                      <button type="button" className="crm-row__id" data-row={index} onClick={() => onOpenActor(entry.actorId)}>
                        <Pav name={entry.displayName} tintKey={entry.actorId} photoUrl={entry.photoUrl} />
                        <strong>{entry.displayName}</strong>
                        <ChevronRight className="crm-row__go" size={14} aria-hidden />
                      </button>
                    </th>
                    <td>
                      <div className="ctx-stack">
                        {first ? (
                          <span className="crm-cell">
                            {first.objectName}
                            <small>{first.roleName ?? '—'}</small>
                          </span>
                        ) : (
                          <span className="more-n">—</span>
                        )}
                        {extraCount > 0 && <span className="more-n">+{extraCount}</span>}
                      </div>
                    </td>
                    <td className="crm-cell">
                      {entry.lastInteractionType ? interactionTypeLabelOf(entry.lastInteractionType) : '—'}
                      <small>
                        {formatRelative(entry.lastInteractionAt)}
                        {entry.lastInteractionObjectName ? ` · ${entry.lastInteractionObjectName}` : ''}
                      </small>
                    </td>
                    <td className="crm-cell">
                      {hasInteractionFilters ? (
                        <>
                          {entry.interactionCount} sur la sélection
                          <small>dernière : {formatRelative(entry.lastInteractionAt)}</small>
                        </>
                      ) : (
                        <>
                          {entry.interactionCount} au total
                          <small>{entry.interactions12m} sur les 12 derniers mois</small>
                        </>
                      )}
                    </td>
                    <td>
                      <div className="chip-row">
                        {entry.topTopics.slice(0, 2).map((topic) => (
                          <span key={topic.code || topic.name} className={`topic-chip topic-pill topic--${topicTintOf(topic.code)}`} title={topic.name}>
                            {topic.name}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > shown && (
        <button type="button" className="crm-btn crm-load-more" onClick={showMore}>
          Afficher {Math.min(PAGE_SIZE, rows.length - shown)} acteurs de plus ({shown} sur {rows.length})
        </button>
      )}
      {rows.length === 0 && (
        // Phase 5.2 — états vides qui enseignent : « aucune donnée » (annuaire vide, CTA
        // « Ajouter un acteur » si droit d'écriture) distinct de l'état « filtré » (pas de CTA).
        entries.length === 0 && !hasServerFilters ? (
          <EmptyState
            mode="no-data"
            title="Aucun acteur"
            description="Cet annuaire CRM se remplit à mesure que vous rattachez des prestataires aux fiches ou enregistrez des interactions."
            action={
              canWrite
                ? { label: 'Ajouter un acteur', onClick: () => setNewActorOpen(true), icon: <UserPlus size={15} aria-hidden /> }
                : undefined
            }
          />
        ) : (
          <EmptyState
            mode="filtered"
            title={effectiveSearch ? `Aucun acteur pour « ${effectiveSearch} »` : 'Aucun acteur pour ces filtres'}
            description={
              effectiveSearch
                ? 'La recherche couvre le nom, le prénom, l’établissement rattaché, le téléphone et l’e-mail. Vérifiez l’orthographe ou raccourcissez le terme.'
                : 'Aucun acteur ne correspond à ces filtres. Élargissez la recherche ou changez les critères.'
            }
          />
        )
      )}

      <div className="crm-kpis">
        <Kpi label="Acteurs suivis" value={followedActorsValue} accent="teal" />
        <Kpi label={interactionsKpiLabel} value={String(totalInteractions)} accent="orange" />
        <Kpi label="Établissements liés" value={String(totalObjects)} accent="blue" />
      </div>

      <div className="crm-foot-hint">
        <CircleHelp size={13} aria-hidden />
        Un acteur (personne ou organisation) peut être lié à plusieurs établissements avec des rôles différents.
        Ses interactions restent visibles dans chaque contexte.
      </div>

      {newActorOpen && canWrite && (
        <CrmActorNewModal
          objectOptions={newActorObjects}
          onClose={() => setNewActorOpen(false)}
          onCreated={(actorId) => {
            setNewActorOpen(false);
            // Préfixe ['crm-directory'] : couvre la clé de base ET les clés filtrées.
            void queryClient.invalidateQueries({ queryKey: crmQueryKeys.directory() });
            onOpenActor(actorId);
          }}
        />
      )}
    </div>
  );
}
