'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { FileSpreadsheet, ListPlus, Mail, MapPinned, Printer, X } from 'lucide-react';
import { queryClient } from '@/app/query-client';
import { useExplorerStore } from '../../store/explorer-store';
import { useSessionStore } from '../../store/session-store';
import { ExportExcelModal } from '@/features/explorer/export/ExportExcelModal';
import { createListFromSelection, listsQueryKeys } from '@/services/lists';
import { NameListDialog } from '@/features/lists/NameListDialog';
import { getObjectResource } from '../../services/rpc';
import { OtiCarnetCard, type OtiPoi } from '@/features/lists/OtiTemplate';
import { printFooterRule, signingPublisher } from '@/features/lists/list-publisher';
import { MAX_PRINT_SELECTION, preloadImages, selectionDetailToOtiPoi } from './selection-print';
import { CopyEmailsModal } from './CopyEmailsModal';
import { canCreateLists } from '../../store/session-selectors';
import { cn } from '@/lib/utils';
import { strictErrorMessage } from '../../lib/strict-error-message';
import './selection-bar.css';

export const selectionHint =
  'Remplace la sélection actuelle par toutes les fiches localisées de la recherche. « Annuler » reste proposé.';

/** Libellé visible ET nom accessible : le nombre réel de fiches localisées quand il est connu. */
export function selectGeolocatedLabel(count: number | null): string {
  if (!count) return 'Sélectionner les fiches localisées';
  return count === 1 ? 'Sélectionner 1 fiche localisée' : `Sélectionner les ${count} fiches localisées`;
}

const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`;

const TOOLBAR_ITEM = '[data-toolbar-item]';

function toolbarItems(toolbar: HTMLElement | null): HTMLButtonElement[] {
  if (!toolbar) return [];
  const items = Array.from(toolbar.querySelectorAll<HTMLButtonElement>(TOOLBAR_ITEM)).filter((item) => !item.disabled);
  // Ordre de lecture VISUEL : en mode large, « Créer une liste » est placé en fin de barre
  // avec `order`. Sans mise en page (jsdom), les rectangles sont nuls et l'ordre DOM reste.
  const rects = new Map(items.map((item) => [item, item.getBoundingClientRect()]));
  return items.sort((a, b) => {
    const ra = rects.get(a)!;
    const rb = rects.get(b)!;
    const sameRow = Math.abs(ra.top - rb.top) < Math.max(ra.height, rb.height, 1) / 2;
    return sameRow ? ra.left - rb.left : ra.top - rb.top;
  });
}

/**
 * Barre d'outils ARIA : une seule étape de tabulation, flèches gauche/droite entre les
 * boutons, Début/Fin. C'est le repli JavaScript pour les navigateurs sans `focusgroup`.
 * Les modales rendues par la barre sont des portails : leurs touches remontent dans
 * l'arbre React mais ne sont pas des éléments de la barre, et elles sont donc ignorées.
 */
function useRovingToolbar(toolbarRef: RefObject<HTMLDivElement | null>) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const items = toolbarItems(toolbarRef.current);
    const active = activeRef.current && items.includes(activeRef.current) ? activeRef.current : items[0] ?? null;
    activeRef.current = active;
    for (const item of items) item.tabIndex = item === active ? 0 : -1;
  });

  function onFocus(event: ReactFocusEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (!(target instanceof HTMLButtonElement) || !target.matches(TOOLBAR_ITEM) || !toolbarRef.current?.contains(target)) return;
    activeRef.current = target;
    for (const item of toolbarItems(toolbarRef.current)) item.tabIndex = item === target ? 0 : -1;
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !event.currentTarget.contains(event.target as Node)) return;
    const items = toolbarItems(toolbarRef.current);
    const index = items.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const last = items.length - 1;
    const next =
      event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
        : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
          : event.key === 'Home' ? 0
            : event.key === 'End' ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    items[next].focus();
  }

  return { onFocus, onKeyDown };
}

/**
 * Shared scope guard for the list header and the floating map/table controls.
 */
export interface SelectionBarProps {
  markerIds?: string[];
  selectionError?: boolean;
  canSelectNow?: () => boolean;
}

const idleAction =
  'inline-flex min-h-[30px] shrink-0 items-center gap-1.5 rounded-[9px] px-3 text-[12.5px] font-semibold transition focus-visible:outline-ink-foreground';
const enabledAction = `${idleAction} text-ink-foreground hover:bg-ink-foreground/10`;
const disabledAction = `${idleAction} cursor-not-allowed text-ink-foreground/50 hover:bg-transparent`;

export function SelectGeolocated({ markerIds, selectionError, canSelectNow, inHeader = false }: SelectionBarProps & { inHeader?: boolean }) {
  const hintId = useId();
  const ids = useMemo(() => [...new Set(markerIds?.map((id) => id.trim()).filter(Boolean))], [markerIds]);
  const available = !selectionError && ids.length > 0;
  const hint = selectionError ? 'Sélection indisponible. Réessayer.'
    : !markerIds ? 'Recherche en cours…'
      : !ids.length ? 'Aucune fiche géolocalisée à sélectionner.'
        : selectionHint;
  const label = selectGeolocatedLabel(selectionError ? null : ids.length);

  function selectAll() {
    if (!available || canSelectNow?.() === false) return;
    const { selectedObjectIds: previous, replaceSelection } = useExplorerStore.getState();
    replaceSelection(ids);
    // Le remplacement est dit APRÈS coup aussi : au doigt, l'infobulle n'existe pas.
    toast.info(`${plural(ids.length, 'fiche')} sélectionnée${ids.length > 1 ? 's' : ''}`, {
      description: previous.length > 0
        ? `La sélection précédente (${plural(previous.length, 'fiche')}) a été remplacée.`
        : undefined,
      action: {
        label: 'Annuler',
        onClick: () => useExplorerStore.getState().replaceSelection(previous),
      },
    });
  }

  return (
    <>
      <button
        type="button"
        aria-describedby={hintId}
        title={hint}
        aria-disabled={!available}
        onClick={selectAll}
        data-toolbar-item={inHeader ? undefined : ''}
        data-select-geolocated={inHeader ? '' : undefined}
        className={inHeader ? cn(
          'min-h-8 min-w-0 rounded-[9px] px-3 text-left font-sans text-xs font-semibold leading-tight [@media(pointer:coarse)]:min-h-11',
          available ? 'text-teal hover:bg-surface2' : 'cursor-not-allowed text-ink-3',
        ) : cn('selection-bar__select justify-center', available ? enabledAction : disabledAction)}
      >
        {inHeader ? label : (
          <><MapPinned className="h-3.5 w-3.5 shrink-0" aria-hidden />{label}</>
        )}
      </button>
      <span className="sr-only" id={hintId}>{hint}</span>
    </>
  );
}

export function SelectionBar({ docked = false }: { docked?: boolean }) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const roving = useRovingToolbar(toolbarRef);
  const selectedObjectIds = useExplorerStore((state) => state.selectedObjectIds);
  const clearSelection = useExplorerStore((state) => state.clearSelection);
  const langPrefs = useSessionStore((state) => state.langPrefs);
  const canEditObjects = useSessionStore((state) => state.canEditObjects);
  const orgId = useSessionStore((state) => state.orgId);
  const orgName = useSessionStore((state) => state.orgName);
  // Pied imprimé : l'organisme connecté signe sa sélection.
  const footerRule = printFooterRule(signingPublisher(orgId, { orgId, orgName }));
  const userId = useSessionStore((state) => state.userId);
  const [exportOpen, setExportOpen] = useState(false);
  const [emailsOpen, setEmailsOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [naming, setNaming] = useState(false);
  const [printing, setPrinting] = useState(false);
  // Cartes prêtes à imprimer : non-vide ⇒ le portail .oti-print-portal est monté.
  const [printPois, setPrintPois] = useState<OtiPoi[]>([]);
  const router = useRouter();
  // Listes 2026-09-07 règle 1 — création ouverte à tout membre connecté d'une organisation
  // (lecteurs compris) ; l'ancienne garde 17l (superuser plateforme) est retirée.
  const canCreateList = useSessionStore(canCreateLists);
  const count = selectedObjectIds.length;
  const empty = count === 0;
  // Au-delà du plafond, « Imprimer » est désactivé AVEC sa raison (label + title) plutôt
  // que de lancer une préparation interminable ; « Créer une liste » reste la voie.
  const overPrintCap = count > MAX_PRINT_SELECTION;

  // « Créer une liste » : la sélection active devient une liste STATIQUE (figée), puis on
  // ouvre la composition où le conseiller la nomme, l'annote, l'imprime, l'envoie ou la partage.
  async function handleCreateList(name: string) {
    if (empty || creating) return;
    setCreating(true);
    try {
      const id = await createListFromSelection(name, selectedObjectIds);
      setNaming(false);
      void queryClient.invalidateQueries({ queryKey: listsQueryKeys.myLists(orgId, userId) });
      router.push(`/listes/${id}`);
    } catch (e) {
      toast.error(strictErrorMessage(e, 'Création de la liste impossible.'));
    } finally {
      setCreating(false);
    }
  }

  // Imprimer = les cartes « carnet » du module Listes (accroche, photo, contacts publics),
  // sans hero ni pied de liste : on monte un portail .oti-print-portal (révélé par le
  // @media print d'oti-template.css, pagination insécable + pied « OTi du Sud · n/N »),
  // puis window.print(). Données : la ressource complète de chaque fiche sélectionnée.
  async function handlePrintSelection() {
    if (empty || printing || overPrintCap) return;
    setPrinting(true);
    try {
      const details = await Promise.all(selectedObjectIds.map((id) => getObjectResource(id, langPrefs, { businessTimezone: false })));
      const pois = details.map(selectionDetailToOtiPoi);
      // Le portail est display:none : on chauffe le cache des visuels avant d'ouvrir
      // l'aperçu d'impression, sinon les photos peuvent manquer au premier rendu.
      await preloadImages(pois.map((poi) => poi.image));
      setPrintPois(pois);
    } catch {
      toast.error('Impression impossible — le chargement des fiches a échoué.');
    } finally {
      setPrinting(false);
    }
  }

  // Le portail vient d'être monté (commit DOM fait au moment de l'effet) : on imprime,
  // puis on le démonte à la fermeture du dialogue pour ne pas capturer les Ctrl+P
  // suivants de la page (le tiroir objet a sa propre impression).
  useEffect(() => {
    if (printPois.length === 0) return;
    const unmountPortal = () => setPrintPois([]);
    window.addEventListener('afterprint', unmountPortal);
    window.print();
    return () => window.removeEventListener('afterprint', unmountPortal);
  }, [printPois]);

  // La barre n’apparaît qu’à partir d’une première fiche cochée (audit 3.2) : la commande
  // « Sélectionner les N fiches localisées » vit dans l’en-tête de chaque vue.
  if (empty && !printing && !printPois.length && !exportOpen && !emailsOpen && !naming) return null;

  // « Vider » retire la barre avec le bouton qui avait le focus : on le rend à la commande
  // de l’en-tête (ou au premier bouton de la barre si une fenêtre la garde ouverte).
  function handleClear() {
    clearSelection();
    requestAnimationFrame(() => {
      const toolbar = toolbarRef.current;
      if (toolbar?.isConnected) {
        if (!toolbar.contains(document.activeElement)) toolbarItems(toolbar)[0]?.focus();
        return;
      }
      // En vue étroite, la liste et la carte portent chacune la commande : la première
      // visible prend le focus (focus() n'a aucun effet sur un élément masqué).
      for (const command of document.querySelectorAll<HTMLElement>('[data-select-geolocated]')) {
        command.focus();
        if (document.activeElement === command) break;
      }
    });
  }

  return (
    <div className={docked ? 'selection-bar-dock' : 'selection-bar-float'}>
    <div
      ref={toolbarRef}
      className="selection-bar rounded-[14px] bg-ink text-ink-foreground shadow-l"
      role="toolbar"
      aria-label="Actions de sélection"
      data-empty={empty ? '' : undefined}
      onFocus={roving.onFocus}
      onKeyDown={roving.onKeyDown}
    >
      <span className="selection-bar__count inline-flex shrink-0 items-center gap-2 pl-2 pr-3 text-[12.5px] font-semibold tabular-nums">
        <span
          data-selection-count-anchor
          className={cn(
            'grid h-[22px] w-[22px] place-items-center rounded-[6px] text-[11px] font-bold',
            empty ? 'bg-ink-foreground/15 text-ink-foreground' : 'bg-orange text-orange-foreground',
          )}
        >
          {count}
        </span>
        <span>{count > 1 ? 'fiches' : 'fiche'}</span>
      </span>

      <span className="selection-bar__sep selection-bar__sep--count h-[18px] w-px shrink-0 bg-ink-foreground/15" aria-hidden />

      {/* Ordre DOM = ordre de lecture de la barre étroite (compteur, Créer une liste, puis
          actions). En mode large, `order` (selection-bar.css) remet « Créer une liste » en fin. */}
      {!empty && (
        <>
          <span className="selection-bar__sep selection-bar__sep--create h-[18px] w-px shrink-0 bg-ink-foreground/15" aria-hidden />

          {/* La sélection active se transforme en LISTE (statique) : imprimer / envoyer / partager
              se font ensuite depuis le module Listes. Remplace l'ancien « Envoyer » inerte. */}
          {canCreateList && (
            <button
              type="button"
              data-toolbar-item=""
              disabled={creating}
              onClick={() => setNaming(true)}
              title="Transformer la sélection en liste (imprimer, envoyer, partager)"
              className={cn(
                'selection-bar__create inline-flex min-h-[30px] shrink-0 items-center justify-center gap-1.5 rounded-[9px] px-3 text-[12.5px] font-semibold transition focus-visible:outline-ink-foreground bg-primary text-primary-foreground',
                creating ? 'cursor-not-allowed opacity-75' : 'hover:shadow-m',
              )}
            >
              <ListPlus className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {creating ? 'Création…' : 'Créer une liste'}
            </button>
          )}
        </>
      )}

      {/* Les actions qui exigent une sélection n'existent que lorsqu'il y en a une :
          la barre reste minimale (compteur + sélection géolocalisée) tant que rien n'est coché. */}
      {!empty && (
        <div className="selection-bar__actions">
          <button
            type="button"
            data-toolbar-item=""
            disabled={printing || overPrintCap}
            onClick={() => void handlePrintSelection()}
            title={
              overPrintCap
                ? `Impression limitée à ${MAX_PRINT_SELECTION} fiches (${count} sélectionnées) — réduisez la sélection ou créez une liste.`
                : 'Imprimer les fiches sélectionnées (cartes du carnet OTI)'
            }
            className={cn('selection-bar__action', printing || overPrintCap ? disabledAction : enabledAction)}
          >
            <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {printing ? 'Préparation…' : overPrintCap ? `Imprimer (max ${MAX_PRINT_SELECTION})` : 'Imprimer'}
          </button>
          <button
            type="button"
            data-toolbar-item=""
            onClick={() => setExportOpen(true)}
            title="Exporter la sélection en Excel (choix des colonnes)"
            className={cn('selection-bar__action', enabledAction)}
          >
            <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Excel
          </button>
          {/* Réservé aux éditeurs : l'adresse du prestataire est une donnée
              `partners`, non publique. Le masquage est du confort — la vraie
              garde est celle du RPC (§211). */}
          {canEditObjects && (
            <button
              type="button"
              data-toolbar-item=""
              onClick={() => setEmailsOpen(true)}
              title="Copier la liste des e-mails des fiches sélectionnées"
              className={cn('selection-bar__action', enabledAction)}
            >
              <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden />
              E-mails
            </button>
          )}
          <button
            type="button"
            data-toolbar-item=""
            onClick={handleClear}
            title="Vider la sélection, y compris les fiches hors de la page"
            className={cn('selection-bar__action selection-bar__action--clear', enabledAction)}
          >
            <X className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Vider
          </button>
        </div>
      )}

      {/* §208 : export Excel de la sélection — Modal gère lui-même son cycle de présence. */}
      <ExportExcelModal open={exportOpen} onOpenChange={setExportOpen} />

      <NameListDialog open={naming} busy={creating} onOpenChange={setNaming} onSubmit={(name) => void handleCreateList(name)} />

      {/* §211 : copie des e-mails de la sélection. */}
      <CopyEmailsModal objectIds={selectedObjectIds} open={emailsOpen} onOpenChange={setEmailsOpen} />

      {/* Portail d'impression : les cartes carnet des fiches sélectionnées, rendues sous
          <body> et révélées uniquement à l'impression (cf. @media print, oti-template.css).
          Monté seulement le temps du dialogue — jamais de hero/pied de liste ici. */}
      {printPois.length > 0 &&
        createPortal(
          <div className="oti-print-portal">
            {footerRule && <style>{footerRule}</style>}
            <div className="oti">
              <div className="oti-body">
                <div className="oti-carnet">
                  {printPois.map((poi, index) => (
                    <OtiCarnetCard internalServiceLabels key={poi.id} poi={poi} index={index} lang="fr" advisorFirst="" />
                  ))}
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
    </div>
  );
}
