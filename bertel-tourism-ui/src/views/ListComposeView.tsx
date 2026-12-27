'use client';

// Module Listes — composition d'une liste (éditeur à gauche + aperçu brandé live à droite).
// Lecture/écriture via les RPC DEFINER. Aperçu : en « E-mail », le courriel réellement envoyé
// (même rendu que /api/lists/send) ; en PDF et page web, OtiTemplate (le rendu de la page publique).
import { useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useIsRestoring, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  AtSign,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Copy as CopyListIcon,
  FileText,
  Globe,
  GripVertical,
  Link2,
  Loader2,
  Mail,
  MapPin,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Send,
  Share2,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import OtiTemplate, { itemsToOtiPois } from '@/features/lists/OtiTemplate';
import { printFooterRule, signingPublisher } from '@/features/lists/list-publisher';
import { locatedPois, type OtiMapSnapshot } from '@/features/lists/oti-map-utils';
import OtiMapRecapLazy from '@/features/lists/OtiMapRecapLazy';
import ChannelFrame from '@/features/lists/ChannelFrame';
import EmailPreview from '@/features/lists/EmailPreview';
import { renderListEmailHtml } from '@/emails/ListEmail';
import { buildListEmailData, LIST_EMAIL_MAX_PLACES } from '@/emails/list-email-data';
import {
  buildDraftMetaPatch,
  buildLanguageSwitchPatch,
  currentListIntro,
  currentListName,
  listItemDraftSignature,
  listItemsDiffer as itemsDiffer,
} from '@/features/lists/compose/list-draft';
import { useListOperationScope, useScopedListMutation, obsoleteListOperation, type ListOperationScope } from '@/features/lists/compose/useListOperationScope';
import { Modal } from '@/components/common/Modal';
import { PhotoVariantImage } from '@/components/common/PhotoVariantImage';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CopyEmailsModal } from '@/components/explorer/CopyEmailsModal';
import { ACCENT_INK } from '@/features/lists/type-meta';
import { useObjectSearch, type ObjectSearchResult } from '@/features/object-editor/useObjectSearch';
import { useUnsavedDraftGuard } from '@/features/object-editor/useUnsavedDraftGuard';
import { useSessionStore } from '@/store/session-store';
import { useServiceAvailability } from '@/hooks/useServiceAvailability';
import { listEmailMailbox } from '@/lib/list-email-mailbox';
import { API_ERROR_LABELS } from '@/services/api-error';
import {
  deleteList,
  duplicateList,
  ensureListShareLink,
  getList,
  getListEmailContext,
  LIST_CHANGED_MESSAGE,
  LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE,
  listItemFromObjectCard,
  listsQueryKeys,
  mergeEnrichedListItems,
  moveListItem,
  requestListFeature,
  restoreList,
  reviewListFeature,
  sendListByEmail,
  ListEmailReviewChangedError,
  LIST_EMAIL_PLACES_LABEL,
  ListEmailUnknownError,
  LIST_EMAIL_RESEND_CONFIRMATION,
  listEmailReviewedVersion,
  type ListEmailReviewDifference,
  setListFeatured,
  setListItems,
  shareList,
  updateList,
  type ListAccent,
  type ListPatch,
  type ListTemplate,
  type ObjectListDetail,
  type ObjectListItem,
} from '@/services/lists';
import { CoverImage } from '@/features/lists/CoverImage';
import { cn } from '@/lib/utils';
import { strictErrorMessage } from '../lib/strict-error-message';

type Channel = 'email' | 'pdf' | 'web';
const TEMPLATES: Array<{ k: ListTemplate; label: string }> = [
  { k: 'carnet', label: 'Carnet' },
  { k: 'grille', label: 'Grille' },
  { k: 'itineraire', label: 'Itinéraire' },
];
const ACCENTS: Array<{ k: ListAccent; label: string }> = [
  { k: 'teal', label: 'Teal' },
  { k: 'green', label: 'Vert' },
  { k: 'gold', label: 'Or' },
  { k: 'terra', label: 'Terracotta' },
];

/** MET-04/UX-04 — wording matches this view: no "publish" step exists here, only save/send. */
const LIST_UNSAVED_LEAVE_MESSAGE =
  'Cette liste contient des modifications non enregistrées (nom, destinataire, mot d’introduction, notes ou ordre des lieux). Elles seront perdues si vous quittez maintenant. Continuer ?';
const SAVE_UNCONFIRMED = 'Enregistrement non confirmé. Vérifiez la liste et réessayez.';
const LOST_EDIT = 'Vos droits d’édition ont changé. Vos modifications restent ici. Vérifiez la version enregistrée avant de la partager.';
/** Reprend la consigne existante de relecture (« Relisez…, puis cliquez sur « Envoyer »… »). */
const sendLanguagePreviewNotice = (lang: 'fr' | 'en') =>
  `Aperçu affiché en ${lang === 'en' ? 'anglais' : 'français'}, la langue d’envoi de cette liste. Relisez-le, puis cliquez sur « Envoyer » pour l’envoyer. Rien n’a été envoyé.`;
const PREVIEW_UPDATED_NOTICE =
  'L’aperçu a été actualisé après l’enregistrement. Relisez-le, puis cliquez de nouveau sur « Envoyer ». Rien n’a été envoyé.';

/**
 * `get_list` autorise un admin à LIRE une proposition en attente pour l'examiner — cette lecture
 * ne donne PAS le droit d'utiliser la liste (imprimer/envoyer/partager/dupliquer) tant qu'elle
 * n'est pas acceptée à la une : la base le refuse, l'interface ne doit donc jamais le promettre.
 */
const PROPOSAL_REVIEW_ONLY_TITLE =
  "Cette liste est une proposition en cours d'examen : l'impression, l'envoi, le partage et la duplication seront disponibles si elle est acceptée à la une.";

/** Choix de la feuille « Partager » et de la section « Autres actions » du téléphone. */
const SHEET_ACTION = 'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-semibold text-ink-2 hover:bg-ink/5 disabled:opacity-40';

/**
 * « Copier les adresses » des établissements de la liste. Passe le `listId`, JAMAIS les ids
 * résolus par la page : une liste dynamique est plafonnée à 200 côté page, et
 * l'export doit pouvoir en résoudre 2 000 (§211).
 */
export function ListComposeEmailsButton({ listId }: { listId: string }) {
  const canEditObjects = useSessionStore((state) => state.canEditObjects);
  const [open, setOpen] = useState(false);
  if (!canEditObjects) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={SHEET_ACTION}>
        <AtSign className="h-4 w-4" /> Copier les adresses e-mail
      </button>
      <CopyEmailsModal listId={listId} open={open} onOpenChange={setOpen} />
    </>
  );
}

export default function ListComposeView({ listId }: { listId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const userName = useSessionStore((s) => s.userName);
  const userEmail = useSessionStore((s) => s.email);
  const userAvatarUrl = useSessionStore((s) => s.avatarUrl);
  const userId = useSessionStore((s) => s.userId);
  const orgId = useSessionStore((s) => s.orgId);
  const orgName = useSessionStore((s) => s.orgName);
  const serviceAvailability = useServiceAvailability();

  // Clés PARTAGÉES avec ListsManageView (services/lists.ts:listsQueryKeys) — un changement de
  // session/organisation dans le même onglet (sans rechargement) ne doit jamais servir depuis le
  // cache le détail ou les capacités (`can_edit`…) résolus pour un AUTRE utilisateur/une AUTRE
  // organisation.
  const listKey = listsQueryKeys.detail(listId, userId, orgId);

  const detailQuery = useQuery({ queryKey: listKey, queryFn: () => getList(listId) });
  const detail = detailQuery.data ?? null;
  // Pendant la restauration du cache persistant, un détail absent est `isPending` mais
  // `fetchStatus: idle` (`isLoading` faux) : sans ce complément, le client afficherait
  // « Liste introuvable » là où le SSR rend le chargement. Limité à la restauration, qui se
  // termine toujours : une requête en pause hors ligne garde son comportement habituel.
  const isRestoring = useIsRestoring();
  const detailLoading = detailQuery.isLoading || (isRestoring && detailQuery.isPending);
  // can_edit ABSENT du payload (repli fail-closed du service) doit se comporter comme FALSE —
  // jamais un défaut permissif tant que `detail` n'est pas encore résolu.
  const canEdit = Boolean(detail?.canEdit);
  const canManageSharing = Boolean(detail?.canManageSharing);

  const [name, setName] = useState('');
  const [recipient, setRecipient] = useState('');
  const [intro, setIntro] = useState('');
  const [items, setItems] = useState<ObjectListItem[]>([]);
  const [copied, setCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [partagerOpen, setPartagerOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [template, setTemplate] = useState<ListTemplate>('carnet');
  const mobile = useMediaQuery('(width < 64rem)');
  const [panel, setPanel] = useState<'compose' | 'preview'>('compose');
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const errors = useRef<HTMLDivElement>(null);
  const [channel, setChannel] = useState<Channel>('email');
  const [previewLang, setPreviewLang] = useState<'fr' | 'en'>('fr');
  const [mounted, setMounted] = useState(false);
  // Cliché de la carte récap figé par l'aperçu — rendu par l'instance du portail
  // d'impression (display:none : un canvas WebGL ne peut pas s'y rendre).
  const [mapShot, setMapShot] = useState<OtiMapSnapshot | null>(null);
  const [sending, setSending] = useState(false);
  const [langSwitching, setLangSwitching] = useState(false);
  // Couvre TOUTE l'opération dupliquer (flush du brouillon PUIS duplicateList), pas seulement
  // `duplicate.isPending` (qui ne démarre qu'après le flush) : sans ça, les champs restent
  // modifiables pendant le flush lent et peuvent déclencher une autosave APRÈS le snapshot lu par
  // `flushPendingEdits` (revue finale — point 2).
  const [duplicating, setDuplicating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; identity: string; name: string; scope: ListOperationScope } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteOpenerRef = useRef<HTMLButtonElement | null>(null);
  const backLinkRef = useRef<HTMLAnchorElement | null>(null);
  const restoreDeleteFocusRef = useRef(false);
  const [drag, setDrag] = useState<{ from: number | null; over: number | null }>({ from: null, over: null });
  const [addQuery, setAddQuery] = useState('');
  const [error, setErrorMessage] = useState<string | { identity: string; message: string } | null>(null);
  const [sendNotice, setSendNotice] = useState<{ tone: 'success' | 'info' | 'warning'; message: string } | null>(null);
  // « Envoi suspendu » : certain refusal (nothing sent). Bound to the identity that
  // received it, so another account/list never sees these saved texts.
  const [reviewConflict, setReviewConflict] = useState<{ identity: string; onlyNotes: boolean; placesChanged: boolean; differences: ListEmailReviewDifference[] } | null>(null);
  const [rereading, setRereading] = useState(false);
  const reviewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const sendButtonRef = useRef<HTMLButtonElement | null>(null);
  const partagerRef = useRef<HTMLButtonElement | null>(null);
  const focusSendAfterRereadRef = useRef(false);
  const retryReviewRef = useRef<HTMLButtonElement | null>(null);
  // Clé du détail rechargé par la relecture en cours : un changement d'autorité l'annule, pour
  // qu'aucune réponse obtenue sous l'autorité précédente n'alimente l'éditeur.
  const rereadKeyRef = useRef<readonly unknown[] | null>(null);
  const [moveAnnouncement, setMoveAnnouncement] = useState('');
  // Identité (liste + utilisateur + organisation) déjà hydratée dans l'état local. `detail.id`
  // seul NE SUFFIT PAS : un changement d'utilisateur/organisation dans le même onglet (sans
  // rechargement) produit une NOUVELLE requête (clé différente) qui peut résoudre sur LE MÊME
  // listId — si la garde ne comparait que `detail.id`, l'effet resterait no-op et les champs
  // locaux (nom, notes, destinataire…) de l'identité PRÉCÉDENTE resteraient affichés (revue
  // architecte, §listes 2026-09-07).
  const hydratedIdentityKey = useRef<string | null>(null);
  const draftBase = useRef<ObjectListDetail | null>(null);
  // The last queued value can differ from both the server cache and the input.
  const pendingFields = useRef(new Map<keyof ListPatch, ListPatch>());
  const incompleteSave = useRef<string | null>(null);
  const lastSaveError = useRef<unknown>(null);
  const currentIdentityKey = `${listId}:${userId ?? ''}:${orgId ?? ''}`;
  // Never show names from a previous list while the new view is being hydrated.
  const errorMessage = typeof error === 'string' ? error : error?.identity === currentIdentityKey ? error.message : null;
  const identityRef = useRef(currentIdentityKey);
  identityRef.current = currentIdentityKey;
  const saveFailuresRef = useRef(new Map<string, number>());
  // File RÉELLE (pas un simple pointeur) : un thunk ne démarre — donc n'appelle le réseau —
  // qu'une fois le précédent réglé. Un pointeur écrasé par l'appel suivant (ancienne version)
  // laisse une sauvegarde lente répondre APRÈS une plus récente et écraser du contenu approuvé
  // (MET-02). Cette file couvre TOUTES les écritures méta/lieux : blur, ajout, bouton
  // Enregistrer, modèle, langue, autres bascules.
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  // Verrou synchrone (pas un state) : bloque la ré-entrance même dans le même tick, avant que
  // React n'ait eu la chance de committer `sending`/`langSwitching`.
  const operations = useListOperationScope(listId, userId, orgId, () => {
    setSharing(false); setShareOpen(false); setPartagerOpen(false);
    setLangSwitching(false); setDuplicating(false); setDeleting(false); setCopied(false);
    setDeleteTarget(null); setDeleteError(null);
    // Même identité (rôle, droits, jeton) ou A→B→A groupé : `currentIdentityKey` ne change pas,
    // et le `finally` de la relecture voit un scope périmé. Libérer ici, sinon la vue reste
    // verrouillée et un ancien succès pourrait encore déplacer le focus.
    setRereading(false);
    focusSendAfterRereadRef.current = false;
    const rereadKey = rereadKeyRef.current;
    rereadKeyRef.current = null;
    if (rereadKey) void queryClient.cancelQueries({ queryKey: rereadKey, exact: true });
  });
  const sendScopeRef = useRef({ generation: 0, identity: currentIdentityKey, controller: null as AbortController | null });
  const uncertainSendRef = useRef(new Map<string, { identity: string; operationIds: string[] }>());
  if (sendScopeRef.current.identity !== currentIdentityKey) {
    sendScopeRef.current.generation += 1;
    sendScopeRef.current.identity = currentIdentityKey;
    sendScopeRef.current.controller?.abort();
    uncertainSendRef.current.clear();
  }
  useEffect(() => {
    // A→B→A may be batched into one render. Invalidate synchronously on each real
    // identity/authority change, rather than comparing only the final rendered IDs.
    const unsubscribe = useSessionStore.subscribe((state, previous) => {
      if (state.userId === previous.userId && state.orgId === previous.orgId && state.status === previous.status
        && state.authAuthority === previous.authAuthority
        && state.role === previous.role && state.isTestRealm === previous.isTestRealm && state.demoMode === previous.demoMode
        && state.canEditObjects === previous.canEditObjects && state.adminRank === previous.adminRank) return;
      sendScopeRef.current.generation += 1;
      const controller = sendScopeRef.current.controller;
      if (controller) {
        controller.abort();
        sendScopeRef.current.controller = null;
        setSending(false);
      }
      uncertainSendRef.current.clear();
      setErrorMessage(null);
      setSendNotice(null);
      setReviewConflict(null);
    });
    return () => {
      unsubscribe();
      sendScopeRef.current.generation += 1;
      sendScopeRef.current.controller?.abort();
      sendScopeRef.current.controller = null;
    };
  }, []);
  const emailContextKey = ['list-email-context', listId, userId, orgId] as const;
  const emailContext = useQuery({
    queryKey: emailContextKey,
    enabled: serviceAvailability.email && Boolean(userId), retry: false,
    queryFn: ({ queryKey, signal }) => {
      const [, targetList, targetUser, targetOrg] = queryKey;
      const identity = `${targetList}:${targetUser ?? ''}:${targetOrg ?? ''}`;
      const generation = sendScopeRef.current.generation;
      return getListEmailContext(targetList, { expectedUserId: targetUser, signal, isCurrent: () => {
        const current = useSessionStore.getState();
        return sendScopeRef.current.generation === generation && sendScopeRef.current.identity === identity
          && current.userId === targetUser && current.orgId === targetOrg;
      } });
    },
  });
  useEffect(() => {
    const controller = sendScopeRef.current.controller;
    if (controller?.signal.aborted) {
      sendScopeRef.current.controller = null;
      setSending(false);
    }
    setPanel('compose');
    setErrorMessage(null);
    setSendNotice(null);
    setReviewConflict(null);
    setRereading(false);
    focusSendAfterRereadRef.current = false;
    setSharing(false); setShareOpen(false); setPartagerOpen(false);
    setLangSwitching(false); setDuplicating(false); setDeleting(false); setCopied(false);
    setDeleteTarget(null);
    setDeleteError(null);
  }, [currentIdentityKey]);
  // Move focus to the « Envoi suspendu » title when the refusal arrives; after an
  // explicit reread, hand it back to « Envoyer » for the new, required gesture.
  useEffect(() => {
    if (reviewConflict) reviewHeadingRef.current?.focus();
  }, [reviewConflict]);
  // Après un échec, permettre de relancer la lecture au clavier. Ne pas reprendre
  // le focus si l'agent s'est déplacé ailleurs pendant la requête.
  const wasRereading = useRef(false);
  useEffect(() => {
    if (wasRereading.current && !rereading && reviewConflict && document.activeElement === document.body) {
      retryReviewRef.current?.focus();
    }
    wasRereading.current = rereading;
  }, [rereading, reviewConflict]);
  useEffect(() => {
    if (reviewConflict || rereading || !focusSendAfterRereadRef.current) return;
    focusSendAfterRereadRef.current = false;
    sendButtonRef.current?.focus();
  }, [rereading, reviewConflict]);
  useEffect(() => {
    if (deleteTarget || !restoreDeleteFocusRef.current) return;
    const observer = new MutationObserver(restoreFocus);
    function restoreFocus() {
      if (document.querySelector('[role="dialog"][aria-label="Supprimer la liste ?"]')) return;
      restoreDeleteFocusRef.current = false;
      observer.disconnect();
      if (document.activeElement !== document.body) return;
      const opener = deleteOpenerRef.current;
      if (opener?.isConnected && !opener.disabled) opener.focus();
      else backLinkRef.current?.focus();
    }
    observer.observe(document.body, { childList: true, subtree: true });
    restoreFocus();
    return () => observer.disconnect();
  }, [deleteTarget]);
  // Sur téléphone, le résultat de l’envoi se trouve au-dessus de l’aperçu.
  // Une erreur de sauvegarde doit rester visible sans interrompre une saisie.
  useEffect(() => {
    if (mobile && sendNotice) notice.current?.focus();
  }, [mobile, sendNotice]);
  useEffect(() => {
    if (mobile && errorMessage) errors.current?.scrollIntoView?.({ block: 'nearest' });
  }, [mobile, errorMessage]);
  const lastMovedRef = useRef<{ id: string; dir: 'up' | 'down' } | null>(null);
  const itemsListRef = useRef<HTMLUListElement | null>(null);
  // `saveItems.onSuccess` a besoin des items LES PLUS RÉCENTS, pas de ceux capturés par la
  // fermeture au moment où la mutation a démarré (un ajout en vol pendant le round-trip ne doit
  // pas être écrasé) — une ref à jour évite le piège de fermeture périmée du callback.
  const itemsRef = useRef<ObjectListItem[]>(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => setMounted(true), []);

  // A configuration may disappear while this page stays open. The send control vanishes
  // immediately; the service repeats the same fresh guard before it can POST.
  useEffect(() => {
    if (!serviceAvailability.email) setSending(false);
  }, [serviceAvailability.email]);

  // A metadata save or refetch can also deliver changes made in another tab.
  // Adopt untouched values. Keep the acknowledged item baseline for dirty drafts
  // so a later write can detect an overlapping edit while holding the SQL lock.
  useEffect(() => {
    if (!detail || detail.id !== listId) return;
    const previous = draftBase.current;
    if (previous && hydratedIdentityKey.current === currentIdentityKey) {
      const cleanItems = !itemsDiffer(itemsRef.current, previous.items);
      if (cleanItems) setItems(detail.items);
      const pending = pendingFields.current;
      if (!pending.has(previous.lang === 'en' ? 'name_en' : 'name')) {
        setName(local => local === currentListName(previous) ? currentListName(detail) : local);
      }
      if (!pending.has('recipient_label')) {
        setRecipient(local => local === (previous.recipientLabel ?? '') ? detail.recipientLabel ?? '' : local);
      }
      if (!pending.has(previous.lang === 'en' ? 'intro_en' : 'intro_fr')) {
        setIntro(local => local === currentListIntro(previous) ? currentListIntro(detail) : local);
      }
      if (!pending.has('template')) setTemplate(local => local === previous.template ? detail.template : local);
      draftBase.current = cleanItems ? detail : { ...detail, items: previous.items };
      return;
    }
    hydratedIdentityKey.current = currentIdentityKey;
    draftBase.current = detail;
    pendingFields.current.clear();
    incompleteSave.current = null;
    setName(currentListName(detail));
    setRecipient(detail.recipientLabel ?? '');
    setIntro(currentListIntro(detail));
    setItems(detail.items);
    setTemplate(detail.template);
    setPreviewLang(detail.lang);
  }, [detail, currentIdentityKey, listId]);

  // A11Y-01 — après un déplacement clavier/clic, le focus doit rester sur le lieu déplacé ;
  // s'il atteint une borne, le bouton pressé devient désactivé, donc on bascule sur l'autre
  // bouton du même lieu plutôt que de laisser le focus retomber sur <body>. Déclaré AVANT tout
  // retour anticipé (chargement/liste introuvable) : un Hook après un `return` conditionnel
  // change le nombre de Hooks entre rendus dès que la requête se résout, et React plante.
  useEffect(() => {
    const moved = lastMovedRef.current;
    if (!moved) return;
    lastMovedRef.current = null;
    const idx = items.findIndex((it) => it.objectId === moved.id);
    if (idx === -1) return;
    const preferred = idx === 0 ? 'down' : idx === items.length - 1 ? 'up' : moved.dir;
    const el = itemsListRef.current?.querySelector<HTMLButtonElement>(
      `[data-move-item="${moved.id}"][data-move-dir="${preferred}"]`,
    );
    el?.focus();
  }, [items]);

  /** Met un thunk en file : il ne s'exécute (donc n'appelle `mutateAsync`) qu'une fois TOUT ce
   *  qui précède réglé — succès ou échec. Renvoyé tel quel pour un appelant qui attend/attrape
   *  (envoi, changement de langue) ; `queueBackgroundSave` couvre l'autosave « tire et oublie ». */
  function enqueueSave<T>(run: (scope: ListOperationScope) => Promise<T>, scope = operations.capture()): Promise<T> {
    const started = saveQueueRef.current.then(() => {
      if (!operations.isSessionCurrent(scope)) throw obsoleteListOperation();
      return run(scope);
    });
    saveQueueRef.current = started.then(
      () => undefined,
      (error) => {
        if (operations.isSessionCurrent(scope)) {
          saveFailuresRef.current.set(scope.identity, (saveFailuresRef.current.get(scope.identity) ?? 0) + 1);
          if (operations.isViewCurrent(scope)) lastSaveError.current = error;
        }
      },
    );
    return started;
  }
  function queueBackgroundSave<T>(run: (scope: ListOperationScope) => Promise<T>) {
    // Capture before joining the queue. Capturing inside its thunk would re-arm
    // an old gesture after an account A→B→A transition while it was waiting.
    const scope = operations.capture();
    return enqueueSave(() => {
      const base = queryClient.getQueryData<ObjectListDetail>(listsQueryKeys.detail(scope.listId, scope.userId, scope.orgId)) ?? detail;
      if (!base?.canEdit || base.id !== scope.listId) return Promise.resolve(undefined as T);
      return run(scope);
    }, scope).catch((error) => {
      if (operations.isViewCurrent(scope)) setErrorMessage(strictErrorMessage(error, SAVE_UNCONFIRMED));
    });
  }

  const invalidateGrids = (scope = operations.capture()) => {
    void queryClient.invalidateQueries({ queryKey: listsQueryKeys.myLists(scope.orgId, scope.userId) });
    void queryClient.invalidateQueries({ queryKey: listsQueryKeys.featured(scope.orgId, scope.userId) });
    void queryClient.invalidateQueries({ queryKey: listsQueryKeys.proposals(scope.orgId, scope.userId) });
  };
  const invalidate = (scope = operations.capture()) => {
    void queryClient.invalidateQueries({ queryKey: listsQueryKeys.detail(scope.listId, scope.userId, scope.orgId) });
    invalidateGrids(scope);
  };
  const applyFresh = (fresh: ObjectListDetail | null, scope: ListOperationScope) => {
    const key = listsQueryKeys.detail(scope.listId, scope.userId, scope.orgId);
    if (fresh?.id === scope.listId) queryClient.setQueryData(key, fresh);
    else void queryClient.invalidateQueries({ queryKey: key });
    invalidateGrids(scope);
    return fresh?.id === scope.listId;
  };
  const updateMeta = useScopedListMutation(operations, {
    mutationFn: async (scope, patch: Parameters<typeof updateList>[1]) => {
      const fresh = await updateList(scope.listId, patch, { signal: scope.signal });
      if (fresh?.id !== scope.listId) throw new Error(SAVE_UNCONFIRMED);
      return fresh;
    },
    copy: (patch) => ({ ...patch }),
    onSuccess: (fresh, patch, scope) => {
      // Advance only our own acknowledged fields before merging the response.
      // A newer A after a slow A → B save must stay dirty against B. External
      // changes to unrelated fields still compare against their old baselines.
      const previous = draftBase.current;
      if (previous && operations.isViewCurrent(scope)) {
        draftBase.current = {
          ...previous,
          ...('name' in patch && { name: fresh.name }),
          ...('name_en' in patch && { nameEn: fresh.nameEn }),
          ...('intro_fr' in patch && { introFr: fresh.introFr }),
          ...('intro_en' in patch && { introEn: fresh.introEn }),
          ...('recipient_label' in patch && { recipientLabel: fresh.recipientLabel }),
          ...('template' in patch && { template: fresh.template }),
        };
      }
      applyFresh(fresh, scope);
    },
    onError: (e) => setErrorMessage(strictErrorMessage(e, "Échec de l'enregistrement. Vos modifications sont conservées ici ; réessayez.")),
  });
  function queueFieldSave(field: keyof ListPatch, stored: string, patch: ListPatch) {
    const pending = pendingFields.current;
    if ((pending.get(field)?.[field] ?? stored) === patch[field]) return;
    pending.set(field, patch);
    void queueBackgroundSave(scope => updateMeta.mutateAsync(patch, scope)).finally(() => {
      if (pending.get(field) === patch) pending.delete(field);
    });
  }
  const saveItems = useScopedListMutation(operations, {
    mutationFn: (scope, { sent, expected }: { sent: ObjectListItem[]; expected: ObjectListItem[] }) => setListItems(scope.listId,
      sent.map((it, i) => ({ object_id: it.objectId, position: i, note_fr: it.noteFr, note_en: it.noteEn })),
      { signal: scope.signal, expectedItems: expected }),
    onSuccess: (fresh, { sent }, scope) => {
      if (!applyFresh(fresh, scope) || !fresh || !operations.isViewCurrent(scope)) return;
      if (draftBase.current) draftBase.current = { ...draftBase.current, items: fresh.items };
      const { items: merged, rejectedIds } = mergeEnrichedListItems(itemsRef.current, fresh.items, sent);
      setItems(merged);
      if (rejectedIds.length > 0) {
        const names = new Map(sent.map(({ objectId, card }) => [objectId, card?.name?.trim()]));
        const removed = rejectedIds.map(id => `« ${names.get(id) || id} »`).join(', ');
        const reason = rejectedIds.length === 1
          ? "Un lieu n'a pas pu être enregistré et a été retiré de la liste."
          : `${rejectedIds.length} lieux n'ont pas pu être enregistrés et ont été retirés de la liste.`;
        incompleteSave.current = `${reason} ${removed} Vérifiez les lieux et fermez ce message pour continuer.`;
        setErrorMessage({ identity: scope.identity, message: incompleteSave.current });
      }
    },
    onError: (e) => setErrorMessage(strictErrorMessage(e, 'Enregistrement des lieux impossible. Réessayez.')),
  });
  async function persistItems(itemsToSave: ObjectListItem[], scope: ListOperationScope) {
    const base = draftBase.current;
    if (!base || base.id !== scope.listId || !operations.isViewCurrent(scope)) throw obsoleteListOperation();
    const current = queryClient.getQueryData<ObjectListDetail>(listsQueryKeys.detail(scope.listId, scope.userId, scope.orgId));
    if (!current?.canEdit || current.id !== scope.listId) throw new Error(LOST_EDIT);
    if (itemsDiffer(current.items, base.items)) throw new Error(LIST_CHANGED_MESSAGE);
    const sent = itemsToSave.map(item => ({ ...item }));
    const fresh = await saveItems.mutateAsync({ sent, expected: base.items }, scope);
    if (!operations.isViewCurrent(scope)) throw obsoleteListOperation();
    if (fresh?.id !== scope.listId || itemsDiffer(sent, fresh.items)) {
      throw new Error(incompleteSave.current ?? SAVE_UNCONFIRMED);
    }
    return fresh;
  }
  const applyShare = (info: Awaited<ReturnType<typeof shareList>>, scope: ListOperationScope) => {
    queryClient.setQueryData<ObjectListDetail>(listsQueryKeys.detail(scope.listId, scope.userId, scope.orgId), (old) => old
      ? { ...old, shareToken: info.shareToken, shareEnabled: info.shareEnabled, shareExpiresAt: info.shareExpiresAt } : old);
    invalidateGrids(scope);
  };
  const share = useScopedListMutation(operations, {
    mutationFn: (scope, enable: boolean) => shareList(scope.listId, enable, null, { signal: scope.signal }),
    onSuccess: (info, _enable, scope) => { applyShare(info, scope); },
    onError: (e) => setErrorMessage(strictErrorMessage(e, 'Partage impossible. Réessayez.')),
  });
  const ensureShare = useScopedListMutation(operations, {
    mutationFn: (scope, _input: void) => ensureListShareLink(scope.listId, { signal: scope.signal }),
    onSuccess: (info, _input, scope) => { applyShare(info, scope); },
    onError: (e) => setErrorMessage(strictErrorMessage(e, 'Partage indisponible. Réessayez.')),
  });
  const applyLifecycleResult = (fresh: ObjectListDetail | null, scope: ListOperationScope) => {
    applyFresh(fresh, scope);
    if (!fresh && operations.isViewCurrent(scope)) router.push('/listes');
  };
  const proposeFeature = useScopedListMutation(operations, {
    mutationFn: (scope, _input: void) => requestListFeature(scope.listId, { signal: scope.signal }),
    onSuccess: (fresh, _input, scope) => { applyFresh(fresh, scope); },
    onError: (e) => setErrorMessage(strictErrorMessage(e, 'Proposition à la une impossible.')),
  });
  const toggleFeatured = useScopedListMutation(operations, {
    mutationFn: (scope, featured: boolean) => setListFeatured(scope.listId, featured, { signal: scope.signal }),
    onSuccess: (fresh, _featured, scope) => applyLifecycleResult(fresh, scope),
    onError: (e) => setErrorMessage(strictErrorMessage(e, 'Mise à la une impossible.')),
  });
  const review = useScopedListMutation(operations, {
    mutationFn: (scope, accept: boolean) => reviewListFeature(scope.listId, accept, { signal: scope.signal }),
    onSuccess: (fresh, _accept, scope) => applyLifecycleResult(fresh, scope),
    onError: (e) => setErrorMessage(strictErrorMessage(e, 'Traitement de la proposition impossible.')),
  });
  const restore = useScopedListMutation(operations, {
    mutationFn: (scope, _input: void) => restoreList(scope.listId, { signal: scope.signal }),
    onSuccess: (fresh, _input, scope) => { applyFresh(fresh, scope); },
    onError: (e) => setErrorMessage(strictErrorMessage(e, 'Restauration impossible.')),
  });
  const duplicate = useScopedListMutation(operations, {
    mutationFn: (scope, expectedItems: ObjectListItem[] | undefined) => duplicateList(scope.listId, { signal: scope.signal, expectedItems }),
    onSuccess: (newId, _input, scope) => {
      void queryClient.invalidateQueries({ queryKey: listsQueryKeys.myLists(scope.orgId, scope.userId) });
      if (operations.isViewCurrent(scope)) router.push(`/listes/${newId}`);
    },
    onError: (e) => setErrorMessage(strictErrorMessage(e, 'Duplication impossible.')),
  });
  const remove = useScopedListMutation(operations, {
    mutationFn: (scope, target: { id: string; identity: string; scope: ListOperationScope }) => deleteList(target.id, { signal: scope.signal }),
    onSuccess: (_, target, scope) => {
      invalidateGrids(scope);
      if (isCurrentDeleteIdentity(target)) router.push('/listes');
    },
    onError: (e, target) => {
      if (isCurrentDeleteIdentity(target)) setErrorMessage(strictErrorMessage(e, 'Suppression impossible. Réessayez.'));
    },
  });

  function isCurrentDeleteIdentity(target: { id: string; identity: string; scope: ListOperationScope }) {
    const session = useSessionStore.getState();
    return operations.isViewCurrent(target.scope) && identityRef.current === target.identity &&
      `${target.id}:${session.userId ?? ''}:${session.orgId ?? ''}` === target.identity;
  }

  async function confirmDelete() {
    const target = deleteTarget;
    if (!target || operations.isActionLocked() || !isCurrentDeleteIdentity(target)) return;
    const lease = operations.acquireAction(target.scope);
    if (!lease) return;
    setDeleting(true);
    setDeleteError(null);
    const failuresBeforeWait = saveFailuresRef.current.get(target.identity) ?? 0;
    try {
      // Join the existing queue, without saving or discarding additional local drafts.
      await enqueueSave(async () => {
        if (!isCurrentDeleteIdentity(target)) return;
        const fresh = queryClient.getQueryData<ObjectListDetail>(listKey);
        if (fresh?.id !== target.id || !fresh.canEdit) {
          throw new Error('Cette liste ne peut plus être supprimée avec vos droits actuels.');
        }
        if ((saveFailuresRef.current.get(target.identity) ?? 0) !== failuresBeforeWait) {
          throw new Error('Une sauvegarde a échoué. Vos modifications sont conservées ici. Réessayez pour confirmer la suppression.');
        }
        await remove.mutateAsync(target, target.scope);
        if (isCurrentDeleteIdentity(target)) setDeleteTarget(null);
      }, target.scope);
    } catch (error) {
      if (isCurrentDeleteIdentity(target)) {
        setDeleteError(strictErrorMessage(error, 'Suppression impossible. Réessayez.'));
      }
    } finally {
      if (operations.isViewCurrent(target.scope)) setDeleting(false);
      operations.releaseAction(lease);
    }
  }

  // Palette « Ajouter un lieu » (listes statiques) — même recherche nom/commune que les pickers §15/§19.
  const objectSearch = useObjectSearch(addQuery, { enabled: detail?.kind === 'static' });

  // MET-04 — garde de sortie : couvre nom/destinataire/intro/modèle ET (pour une liste statique)
  // l'ordre/les notes des lieux. Calculé avant tout retour anticipé (règle des Hooks).
  const isDynamic = detail?.kind === 'dynamic';
  // N'active la garde qu'UNE FOIS cette liste hydratée : avant l'effet d'hydratation, les
  // champs locaux sont encore vides et divergeraient à tort de `detail`, activant brièvement
  // (et à tort) l'écouteur popstate/beforeunload — jusqu'à pousser une entrée d'historique
  // parasite dès l'arrivée des données.
  const hydrated = detail != null && hydratedIdentityKey.current === currentIdentityKey;
  const dirtyItems = detail
    ? listItemDraftSignature(items) !== listItemDraftSignature(detail.items)
    : false;
  const dirtyMeta = detail
    ? name !== currentListName(detail) ||
      recipient !== (detail.recipientLabel ?? '') ||
      intro !== currentListIntro(detail) ||
      template !== detail.template
    : false;
  // Une suppression réussie ne doit jamais laisser la garde bloquer le départ programmé.
  const deletedCurrentList = remove.isSuccess && remove.variables != null && isCurrentDeleteIdentity(remove.variables);
  const isDirty = hydrated && !deletedCurrentList && (dirtyMeta || (!isDynamic && dirtyItems));
  useUnsavedDraftGuard(isDirty, { message: LIST_UNSAVED_LEAVE_MESSAGE });

  const pageHeading = <h1 className="sr-only">Composition de la liste</h1>;

  if (detailLoading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-3">
        {pageHeading}
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Chargement de la liste…
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-ink-3">
        {pageHeading}
        <p>Liste introuvable ou inaccessible.</p>
        <Link href="/listes" className="font-semibold text-primary-ink hover:underline">← Retour aux listes</Link>
      </div>
    );
  }

  // Droit d'UTILISATION (revue architecte) — distinct du droit de lecture qu'accorde déjà
  // `get_list` à un admin examinant une proposition non acceptée : cette lecture NE donne PAS le
  // droit d'imprimer/envoyer/partager/dupliquer tant que la liste n'est pas à la une (la base le
  // refuse). Dérivé du contrat, sans RPC supplémentaire : à la une (tout membre), créateur
  // (toujours), ou canEdit (couvre la reprise orpheline déjà reflétée par ce flag serveur).
  const canUse = Boolean(detail.isFeatured || detail.createdBy === userId || canEdit);
  // Ladder cycle de vie / à la une : priorité stricte pour ne JAMAIS appeler
  // `setListFeatured(true)` sur la liste d'un collègue — la base le refuse, seul
  // `reviewListFeature` accepte/refuse une proposition qui n'est pas la sienne.
  const isOwnList = detail.createdBy === userId;
  const featureAction: 'retire' | 'review' | 'promote' | 'propose' | 'proposed' | null = detail.isFeatured
    ? (detail.canManageFeature ? 'retire' : null)
    : detail.canManageFeature && !isOwnList && detail.featureRequestedAt
      ? 'review'
      : detail.canManageFeature && isOwnList
        ? 'promote'
        : detail.canProposeFeature
          ? (detail.featureRequestedAt ? 'proposed' : 'propose')
          : null;

  const shareExpired = detail.shareExpiresAt != null && new Date(detail.shareExpiresAt).getTime() <= Date.now();
  // `shareEnabled` seul ne suffit pas : un lien EXPIRÉ reste `shareEnabled:true` en base tant que
  // personne ne l'a explicitement désactivé. Et un examinateur (`canUse` faux) ne doit jamais voir
  // ni copier un lien, même si le payload porte encore un `shareToken` d'avant (revue architecte).
  const shareUrl =
    canUse && detail.shareEnabled && !shareExpired && detail.shareToken && typeof window !== 'undefined'
      ? `${window.location.origin}/l/${detail.shareToken}`
      : null;

  // Both entry points wait for the queue. Copy always asks for the current
  // token and never reactivates a disabled link, even for an editor.
  async function shareLink(action: 'open' | 'copy') {
    if (!canUse || locked || ensureShare.isPending || share.isPending) return;
    const scope = operations.capture();
    const lease = operations.acquireAction(scope);
    if (!lease) return;
    setSharing(true);
    setCopied(false);
    setErrorMessage(null);
    try {
      const { saved, abandonedLocalEdits } = await flushPendingEdits(scope);
      if (!operations.isViewCurrent(scope)) return;
      if (abandonedLocalEdits) throw new Error(LOST_EDIT);
      if (action === 'open') {
        const expired = saved.shareExpiresAt != null && new Date(saved.shareExpiresAt).getTime() <= Date.now();
        if (!saved.shareEnabled || expired || !saved.shareToken) {
          if (saved.canManageSharing) share.mutate(true, scope);
          else ensureShare.mutate(undefined, scope);
        }
        setShareOpen(true);
        return;
      }
      const info = await ensureShare.mutateAsync(undefined, scope);
      if (!operations.isViewCurrent(scope) || !info.shareToken) return;
      await navigator.clipboard.writeText(`${window.location.origin}/l/${info.shareToken}`);
      if (!operations.isViewCurrent(scope)) return;
      setCopied(true);
      setTimeout(() => { if (operations.isViewCurrent(scope)) setCopied(false); }, 2000);
    } catch (error) {
      if (operations.isViewCurrent(scope)) {
        setErrorMessage(strictErrorMessage(error, 'La copie du lien a échoué. Réessayez.'));
      }
    } finally {
      if (operations.isViewCurrent(scope)) setSharing(false);
      operations.releaseAction(lease);
    }
  }
  function removeItem(objectId: string) {
    setItems((prev) => prev.filter((it) => it.objectId !== objectId));
  }
  function setNote(objectId: string, value: string) {
    setItems((prev) =>
      prev.map((it) =>
        it.objectId === objectId ? { ...it, ...(detail?.lang === 'en' ? { noteEn: value || null } : { noteFr: value || null }) } : it,
      ),
    );
  }
  function addFromSearch(r: ObjectSearchResult) {
    setAddQuery('');
    if (items.some((it) => it.objectId === r.id)) return;
    // Enrichi immédiatement depuis la carte Explorer déjà chargée par la recherche (image,
    // description, coords), et persisté dans la foulée — parité avec le flux « sélection
    // Explorer » ; le round-trip rapporte les contacts publics (phone/web, serveur-only).
    const next = [...items, listItemFromObjectCard(r.card, items.length)];
    setItems(next);
    queueBackgroundSave((scope) => persistItems(next, scope));
  }
  function dropItem(to: number) {
    const from = drag.from;
    if (from !== null) setItems((prev) => moveListItem(prev, from, to));
    setDrag({ from: null, over: null });
  }
  /** A11Y-01 — alternative clavier/clic au drag : mêmes garanties (focus stable, borne
   *  désactivée, annonce polie) que ce que WCAG 2.5.7 exige en plus du glisser-déposer.
   *  Calcule `from`/`to`/l'annonce à partir de l'état actuel AVANT `setItems` : l'updater passé
   *  à `setItems` reste pur (StrictMode le rejoue) — aucun effet de bord (annonce, ref) dedans. */
  function moveItem(objectId: string, dir: 'up' | 'down') {
    const from = items.findIndex((it) => it.objectId === objectId);
    if (from === -1) return;
    const to = dir === 'up' ? from - 1 : from + 1;
    if (to < 0 || to >= items.length) return;
    const label = items[from].card?.name ?? 'Le lieu';
    lastMovedRef.current = { id: objectId, dir };
    setMoveAnnouncement(`${label} déplacé en position ${to + 1} sur ${items.length}.`);
    setItems((prev) => moveListItem(prev, from, to));
  }
  async function changeListLang(l: 'fr' | 'en') {
    if (operations.isActionLocked() || !detail || detail.lang === l) return;
    const scope = operations.capture();
    const lease = operations.acquireAction(scope);
    if (!lease) return;
    setLangSwitching(true);
    setErrorMessage(null);
    // Gèle la version à basculer MAINTENANT : les champs sont désactivés tant que
    // `langSwitching` est vrai (cf. rendu), donc rien ne peut les modifier pendant l'attente —
    // sans quoi la résolution écraserait une frappe plus récente avec cette valeur figée.
    const outgoing = detail;
    const snapshotName = name;
    const snapshotIntro = intro;
    const snapshotRecipient = recipient;
    const snapshotItems = items;
    const outgoingDirtyItems = dirtyItems;
    try {
      // Un seul thunk en file : il n'agit qu'une fois TOUTE écriture précédente (blur, ajout…)
      // réglée, et lit alors l'état serveur à jour pour composer un patch cohérent.
      const fresh = await enqueueSave(async (captured) => {
        if (!isDynamic && outgoingDirtyItems) await persistItems(snapshotItems, captured);
        const patch = buildLanguageSwitchPatch(outgoing, l, snapshotName, snapshotIntro, snapshotRecipient);
        return updateMeta.mutateAsync(patch, captured);
      }, scope);
      if (!fresh || !operations.isViewCurrent(scope)) return;
      setPreviewLang(fresh.lang);
      setName(currentListName(fresh));
      setIntro(currentListIntro(fresh));
    } catch (e) {
      if (operations.isViewCurrent(scope)) setErrorMessage(strictErrorMessage(e, 'Échec du changement de langue. Réessayez.'));
    } finally {
      if (operations.isViewCurrent(scope)) setLangSwitching(false);
      operations.releaseAction(lease);
    }
  }
  function chooseTemplate(k: ListTemplate) {
    setTemplate(k);
    if (!detail) return;
    // comme le mock : passer en Itinéraire active la carte récap si elle ne l'était pas
    const patch: Parameters<typeof updateList>[1] =
      k === 'itineraire' && !detail.showMap ? { template: k, show_map: true } : { template: k };
    queueFieldSave('template', detail.template, patch);
  }
  /**
   * Sauvegarde toute frappe en attente dans la MÊME file que l'autosave, en revalidant `can_edit`
   * à L'EXÉCUTION (pas au clic figé) : entre le clic et son tour dans la file, un admin a pu
   * mettre la liste à la une (ou l'en retirer) et faire perdre l'édition à l'appelant en cours de
   * route. Dans ce cas on n'écrit JAMAIS (la base refuserait) — on renvoie juste si un écart local
   * existe, pour prévenir plutôt que d'échouer l'envoi/la duplication entière.
   */
  function flushPendingEdits(scope: ListOperationScope) {
    const snapshotName = name;
    const snapshotRecipient = recipient;
    const snapshotIntro = intro;
    const snapshotItems = items;
    const snapshotTemplate = template;
    const original = draftBase.current;
    const failuresBefore = saveFailuresRef.current.get(scope.identity) ?? 0;
    return enqueueSave(async (captured) => {
      if (!operations.isViewCurrent(captured)) throw obsoleteListOperation();
      if (incompleteSave.current) throw new Error(incompleteSave.current);
      if ((saveFailuresRef.current.get(captured.identity) ?? 0) !== failuresBefore) {
        throw new Error(strictErrorMessage(lastSaveError.current, SAVE_UNCONFIRMED));
      }
      const targetKey = listsQueryKeys.detail(captured.listId, captured.userId, captured.orgId);
      const base = queryClient.getQueryData<ObjectListDetail>(targetKey);
      if (!original || !base || base.id !== captured.listId || original.id !== captured.listId
        || !(base.canEdit || base.isFeatured || base.createdBy === captured.userId)) throw new Error(LOST_EDIT);
      const baseName = currentListName(base);
      const baseIntro = currentListIntro(base);
      if (!base.canEdit) {
        const abandonedLocalEdits = (
          snapshotName !== baseName ||
          snapshotRecipient !== (base.recipientLabel ?? '') ||
          snapshotIntro !== baseIntro ||
          snapshotTemplate !== base.template ||
          (!isDynamic && itemsDiffer(snapshotItems, base.items))
        );
        return { saved: base, abandonedLocalEdits };
      }
      // The gesture captured the draft before queued saves finished. A refetch
      // that changed an untouched field must never turn it into a local patch.
      if (original.lang !== base.lang
        || (snapshotName !== baseName && currentListName(original) !== baseName)
        || (snapshotIntro !== baseIntro && currentListIntro(original) !== baseIntro)
        || (snapshotRecipient !== (base.recipientLabel ?? '') && original.recipientLabel !== base.recipientLabel)
        || (snapshotTemplate !== base.template && original.template !== base.template)) {
        throw new Error(LIST_CHANGED_MESSAGE);
      }
      const metaPatch = buildDraftMetaPatch(base, baseName, baseIntro, snapshotName, snapshotRecipient, snapshotIntro, snapshotTemplate);
      const afterMeta = Object.keys(metaPatch).length > 0 ? await updateMeta.mutateAsync(metaPatch, captured) : base;
      if (!operations.isViewCurrent(captured)) throw obsoleteListOperation();
      if (!afterMeta.canEdit) throw new Error(LOST_EDIT);
      if (!isDynamic && itemsDiffer(snapshotItems, afterMeta.items)) {
        if (!itemsDiffer(snapshotItems, original.items)) throw new Error(LIST_CHANGED_MESSAGE);
        const saved = await persistItems(snapshotItems, captured);
        if (!saved.canEdit) throw new Error(LOST_EDIT);
        return { saved, abandonedLocalEdits: false };
      }
      return { saved: afterMeta, abandonedLocalEdits: false };
    }, scope);
  }

  /** Données de l'e-mail tel qu'il s'affiche : même construction que /api/lists/send. */
  function emailData(
    shownName: string, shownIntro: string, lang: 'fr' | 'en',
    source: ObjectListDetail, list: ObjectListItem[],
  ) {
    return buildListEmailData({
      name: shownName,
      intro: shownIntro || null,
      advisorName: userName || null,
      advisorEmail: userEmail || null,
      advisorAvatarUrl: userAvatarUrl,
      publisher: signingPublisher(source.orgObjectId, { orgId, orgName }),
      publicUrl: shareUrl ?? '#',
      lang,
      accent: source.accent,
      coverUrl: source.coverUrl,
      places: list.map((item) => ({
        objectId: item.objectId,
        name: item.card?.name ?? '',
        type: item.card?.type ?? '',
        city: item.card?.city ?? null,
        image: item.card?.image ?? null,
        note: (lang === 'en' ? item.noteEn : item.noteFr) || null,
        phone: item.phone,
        web: item.web,
      })),
    });
  }

  /**
   * Avant de demander l'adresse, enregistre ce qui est en attente : un lieu tout juste ajouté
   * ne reçoit ses coordonnées qu'au retour de l'enregistrement. Si l'e-mail affiché a changé,
   * rend `false` pour laisser relire.
   */
  async function settlePreview(list: ObjectListDetail): Promise<boolean> {
    const operationScope = operations.capture();
    const lease = operations.acquireAction(operationScope);
    if (!lease) return false;
    const scope = sendScopeRef.current;
    const generation = scope.generation;
    const controller = new AbortController();
    scope.controller = controller;
    const isCurrent = () => sendScopeRef.current.generation === generation
      && sendScopeRef.current.identity === currentIdentityKey && !controller.signal.aborted && operations.isSessionCurrent(operationScope);
    const shownAs = (source: ObjectListDetail, sourceItems: ObjectListItem[]) => {
      const version = listEmailReviewedVersion(source, { name, intro, items: sourceItems });
      return JSON.stringify(emailData(version.name, version.intro ?? '', version.lang, source, sourceItems));
    };
    setSending(true);
    setErrorMessage(null);
    setSendNotice(null);
    try {
      const before = shownAs(list, items);
      const { saved, abandonedLocalEdits } = await flushPendingEdits(operationScope);
      if (!isCurrent()) return false;
      if (abandonedLocalEdits) throw new Error(LOST_EDIT);
      // Ce que l'aperçu affichera : l'ordre et les notes d'ici, les cartes et contacts enregistrés.
      const settled = isDynamic ? saved.items : mergeEnrichedListItems(items, saved.items, items).items;
      if (shownAs(saved, settled) === before) return true;
      setPanel('preview');
      setChannel('email');
      setSendNotice({ tone: 'info', message: PREVIEW_UPDATED_NOTICE });
      return false;
    } catch (e) {
      if (isCurrent()) setErrorMessage(strictErrorMessage(e, "Échec de l'envoi. Vos modifications restent affichées ici ; réessayez."));
      return false;
    } finally {
      operations.releaseAction(lease);
      if (sendScopeRef.current.controller === controller) {
        sendScopeRef.current.controller = null;
        setSending(false);
      }
    }
  }

  async function handleSend() {
    if (operations.isActionLocked() || !detail || !serviceAvailability.email || visibleReviewConflict) return;
    focusSendAfterRereadRef.current = false;
    // L'e-mail part TOUJOURS dans la langue de la liste (témoin et /api/lists/send). Si l'agent
    // relisait l'aperçu dans l'autre langue, ce clic ne fait que remettre l'aperçu dans la langue
    // d'envoi et demander de le relire : aucun prompt, aucun envoi, ni langue enregistrée ni
    // brouillon modifiés. Seul un nouveau clic enverra.
    const sendLang = detail.lang === 'en' ? 'en' : 'fr';
    if ((mobile && (panel !== 'preview' || channel !== 'email')) ||
        previewLang !== sendLang || shownName !== emailPreviewName || shownIntro !== emailPreviewIntro) {
      setPanel('preview');
      setChannel('email');
      setPreviewLang(sendLang);
      setErrorMessage(null);
      setSendNotice({ tone: 'info', message: sendLanguagePreviewNotice(sendLang) });
      return;
    }
    const operationScope = operations.capture();
    // Witness of what the editor shows at THIS click (language, title, intro,
    // ordered places and notes). Never replaced by the flush or a reload result:
    // the server refuses to send any text that differs from it.
    const reviewed = listEmailReviewedVersion(detail, { name, intro, items });
    // Freeze the complete recipient counter map before the prompt or any await.
    // A gesture never obtains a newer generation automatically after waiting.
    const context = emailContext.data && { generations: { ...emailContext.data.generations } };
    if (!context) { setErrorMessage(LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE); return; }
    // Lieux, couverture ou accent pas encore enregistrés : l'aperçu peut encore changer, on attend
    // avant de confirmer.
    if (((!isDynamic && dirtyItems) || saveItems.isPending || updateMeta.isPending) && !(await settlePreview(detail))) return;
    const email = window.prompt('Adresse e-mail du destinataire :', '')?.trim();
    if (!email) return;
    const recipient = listEmailMailbox(email);
    if (!recipient) {
      setSendNotice(null);
      setErrorMessage(API_ERROR_LABELS.invalid_email);
      return;
    }
    const previous = uncertainSendRef.current.get(recipient);
    const confirmedPreviousOperationIds = previous?.identity === currentIdentityKey ? [...previous.operationIds] : [];
    const confirmedPreviousOperationId = confirmedPreviousOperationIds.at(-1);
    const confirmResend = previous?.identity === currentIdentityKey;
    if (confirmResend && !window.confirm(LIST_EMAIL_RESEND_CONFIRMATION)) return;
    const lease = operations.acquireAction(operationScope);
    if (!lease) return;
    const scope = sendScopeRef.current;
    const generation = scope.generation;
    const controller = new AbortController();
    scope.controller = controller;
    const isCurrent = () => sendScopeRef.current.generation === generation
      && sendScopeRef.current.identity === currentIdentityKey && !controller.signal.aborted && operations.isSessionCurrent(operationScope);
    const operationId = crypto.randomUUID();
    setSending(true);
    setErrorMessage(null);
    setSendNotice(null);
    setReviewConflict(null);
    try {
      const { abandonedLocalEdits } = await flushPendingEdits(operationScope);
      if (!isCurrent()) return;
      if (abandonedLocalEdits) throw new Error(LOST_EDIT);
      const expectedObjectIds = reviewed.items ? reviewed.items.map(item => item.objectId) : undefined;
      const result = await sendListByEmail(listId, recipient, { operationId, context, expectedObjectIds, reviewed, confirmResend, confirmedPreviousOperationId, confirmedPreviousOperationIds, isCurrent, expectedUserId: userId, signal: controller.signal });
      if (!isCurrent()) return;
      uncertainSendRef.current.delete(recipient);
      invalidate();
      const sentTo = `E-mail envoyé à ${email}.`;
      // L'e-mail est parti dès que sendListByEmail résout (le relais SMTP l'a accepté) : on ne
      // propose JAMAIS de renvoi automatique ici. `trackingUpdated: false` demande juste une
      // vérification.
      setSendNotice(
        result.trackingUpdated
            ? { tone: 'success', message: sentTo }
            : {
                tone: 'warning',
                message: `${sentTo} Son suivi dans l'historique de la liste n'a pas pu être confirmé : vérifiez l'historique avant de renvoyer ce message.`,
              },
      );
    } catch (e) {
      if (!isCurrent()) return;
      if (e instanceof ListEmailReviewChangedError) {
        // Certain refusal: nothing was sent, no uncertain chain to keep. Local
        // drafts stay untouched; only an explicit reread updates the editor.
        setReviewConflict({ identity: currentIdentityKey, onlyNotes: e.onlyNotes, placesChanged: e.placesChanged, differences: e.differences });
        return;
      }
      if (e instanceof ListEmailUnknownError) {
        const pending = uncertainSendRef.current.get(recipient);
        uncertainSendRef.current.set(recipient, { identity: currentIdentityKey,
          operationIds: [...new Set([...(pending?.identity === currentIdentityKey ? pending.operationIds : []), ...e.operationIds])] });
      }
      // A certain refusal of B does not close an earlier A. Keep its chain until
      // an accepted, structured ACK of an intention that carries every predecessor.
      setErrorMessage(
        strictErrorMessage(e, "Échec de l'envoi. Vos modifications restent affichées ici ; réessayez."),
      );
    } finally {
      operations.releaseAction(lease);
      if (sendScopeRef.current.controller === controller) {
        sendScopeRef.current.controller = null;
        setSending(false);
        // Read-only refresh belongs to future gestures; never retry this one.
        void queryClient.invalidateQueries({ queryKey: emailContextKey });
      }
    }
  }

  /**
   * « Relire la version enregistrée » : rechargement explicite du détail. L'effet d'hydratation
   * n'adopte que les champs que l'agent n'a pas modifiés localement (brouillons préservés).
   * Jamais d'envoi ici : l'agent relit, puis refait un geste « Envoyer ».
   */
  async function rereadSavedVersion() {
    if (!reviewConflict || reviewConflict.identity !== currentIdentityKey || operations.isActionLocked()) return;
    const scope = operations.capture();
    const lease = operations.acquireAction(scope);
    if (!lease) return;
    setRereading(true);
    setErrorMessage(null);
    const key = listsQueryKeys.detail(scope.listId, scope.userId, scope.orgId);
    rereadKeyRef.current = key;
    try {
      const previousReads = queryClient.getQueryState(key)?.dataUpdateCount ?? 0;
      await queryClient.refetchQueries({ queryKey: key, exact: true }, { throwOnError: true });
      // Après un changement d'autorité (même identité ou A→B→A), ce résultat est périmé :
      // ni bandeau, ni focus, ni déverrouillage — la relecture suivante a son propre scope.
      if (!operations.isViewCurrent(scope)) return;
      // Une requête suspendue hors ligne peut se résoudre sans actualiser le cache.
      const state = queryClient.getQueryState<ObjectListDetail>(key);
      if (state?.fetchStatus !== 'idle' || state.status !== 'success'
        || state.dataUpdateCount <= previousReads || !state.data || state.data.id !== scope.listId) {
        if (state?.fetchStatus === 'paused') void queryClient.cancelQueries({ queryKey: key, exact: true });
        throw new Error('List not refreshed');
      }
      const saved = state.data;
      setReviewConflict(null);
      // La relecture actualise l'aperçu dans la langue qui sera réellement envoyée.
      setChannel('email');
      setPreviewLang(saved.lang === 'en' ? 'en' : 'fr');
      setPanel('preview');
      focusSendAfterRereadRef.current = !mobile;
      setSendNotice({ tone: 'info', message: isDirty
        ? 'Liste actualisée. Vos modifications locales ont été conservées. Vérifiez-les avant l’envoi. Rien n’a été envoyé.'
        : saved.kind === 'dynamic'
          ? 'Résultats actuels affichés. Relisez-les, puis cliquez sur « Envoyer » pour les envoyer. Rien n’a été envoyé.'
          : 'Version enregistrée affichée. Relisez-la, puis cliquez sur « Envoyer » pour l’envoyer. Rien n’a été envoyé.' });
    } catch {
      if (operations.isViewCurrent(scope)) {
        setErrorMessage('La version enregistrée n’a pas pu être rechargée. Rien n’a été envoyé. Réessayez.');
      }
    } finally {
      if (rereadKeyRef.current === key) rereadKeyRef.current = null;
      if (operations.isViewCurrent(scope)) setRereading(false);
      operations.releaseAction(lease);
    }
  }
  function cancelReviewConflict() {
    focusSendAfterRereadRef.current = true;
    setReviewConflict(null);
  }

  /**
   * Copie le contenu EFFECTIVEMENT enregistré : une frappe en attente est d'abord sauvegardée
   * dans la même file que l'autosave, sinon la duplication figerait une version périmée.
   * `duplicating` verrouille les champs pendant TOUTE l'opération (flush inclus), pas seulement
   * `duplicate.isPending` — sans ça une frappe pendant le flush lent produirait une autosave
   * après le snapshot lu par `flushPendingEdits` (point 2, revue finale).
   */
  async function handleDuplicate() {
    if (operations.isActionLocked() || !detail || locked) return;
    const scope = operations.capture();
    const lease = operations.acquireAction(scope);
    if (!lease) return;
    setDuplicating(true);
    setErrorMessage(null);
    try {
      const { abandonedLocalEdits, saved } = await flushPendingEdits(scope);
      if (abandonedLocalEdits) {
        if (!operations.isViewCurrent(scope)) return;
        // Choix produit (point 3) : jamais de sauvegarde inventée sur l'original dont les droits
        // sont perdus, jamais de réhydratation aveugle du brouillon — la copie reprend la
        // dernière version ENREGISTRÉE. Le dire explicitement avant de partir : une navigation
        // silencieuse perdrait le brouillon sans que l'utilisateur l'ait choisi.
        const confirmed = window.confirm(
          "Vos modifications locales n'ont pas pu être enregistrées (droits d'édition perdus) et ne seront PAS incluses dans la copie : la duplication reprend la dernière version enregistrée. Continuer ?",
        );
        if (!confirmed) return;
      }
      if (operations.isViewCurrent(scope)) await duplicate.mutateAsync(saved.kind === 'static' ? saved.items : undefined, scope);
    } catch (error) {
      if (operations.isViewCurrent(scope)) setErrorMessage(strictErrorMessage(error, 'Duplication impossible.'));
    } finally {
      if (operations.isViewCurrent(scope)) setDuplicating(false);
      operations.releaseAction(lease);
    }
  }

  // Aperçu : nom + intro résolus dans la langue d'aperçu (peut différer de la langue de saisie).
  const previewName =
    previewLang === detail.lang ? name : previewLang === 'en' ? (detail.nameEn ?? detail.name) : detail.name;
  const previewIntro =
    previewLang === detail.lang ? intro : previewLang === 'en' ? (detail.introEn ?? '') : (detail.introFr ?? '');
  // Aperçu EMAIL : mêmes replis EN → FR (titre, introduction) que le témoin envoyé
  // (`listEmailReviewedVersion`) et que le rendu de /api/lists/send — l'agent relit exactement
  // le texte qui partira. Les aperçus PDF / page web et le portail d'impression restent inchangés.
  const emailWitness = listEmailReviewedVersion(detail, { name, intro, items });
  const emailPreviewName = previewLang === emailWitness.lang
    ? emailWitness.name
    : previewLang === 'en' ? (detail.nameEn || detail.name) : detail.name;
  const emailPreviewIntro = previewLang === emailWitness.lang
    ? (emailWitness.intro ?? '')
    : previewLang === 'en' ? (detail.introEn || detail.introFr || '') : (detail.introFr ?? '');
  const shownName = channel === 'email' ? emailPreviewName : previewName;
  const shownIntro = channel === 'email' ? emailPreviewIntro : previewIntro;
  const previewWidth = channel === 'email' ? 'max-w-[640px]' : channel === 'pdf' ? 'max-w-[794px]' : 'max-w-[1000px]';
  // Verrouille les champs qui alimentent l'envoi/le changement de langue/la duplication pendant
  // leur snapshot : aucune frappe ne doit pouvoir arriver après la lecture figée par
  // `flushPendingEdits` (MET-02/A11Y-07 §changeListLang ; `duplicating` couvre le flush ET
  // `duplicateList`, point 2 revue finale — drag/drop et palette d'ajout en dépendent aussi).
  const busy = sending || langSwitching || duplicating || deleting || sharing || rereading;
  const visibleReviewConflict = reviewConflict?.identity === currentIdentityKey ? reviewConflict : null;
  // Le comparatif porte sur deux versions figées. Une nouvelle saisie de note ici
  // créerait une troisième version impossible à enregistrer sans écraser un changement.
  const locked = busy || Boolean(visibleReviewConflict);
  // can_edit obligatoire pour TOUTE écriture (nom, destinataire, intro, notes, ordre,
  // ajout/retrait, modèle, langue persistée, carte, couverture, suppression, réglages du lien) —
  // §listes 2026-09-07 « Interface attendue ». Les canaux d'aperçu/impression/envoi/copie de
  // lien/duplication restent disponibles à un lecteur : ils ne passent PAS par `readOnly`.
  const readOnly = !canEdit;

  const seg = 'inline-flex max-lg:min-h-11 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-semibold transition';

  const previewLabel = channel === 'email' ? 'E-mail' : channel === 'pdf' ? 'PDF' : 'page web';
  const deliveryLanguage = detail.lang === 'en' ? 'anglais' : 'français';
  const templatePicker = (
    <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-ink/5 p-0.5">
      <span className="px-1.5 text-[11px] font-bold text-ink-3">Modèle (page web, PDF)</span>
      {TEMPLATES.map((tpl) => (
        <button
          key={tpl.k}
          type="button"
          aria-pressed={template === tpl.k}
          disabled={locked || readOnly}
          onClick={() => chooseTemplate(tpl.k)}
          className={cn(seg, template === tpl.k ? 'bg-surface text-primary-ink shadow-sm' : 'text-ink-3 hover:text-ink')}
        >
          {tpl.label}
        </button>
      ))}
    </div>
  );
  const emailContents = items.length > LIST_EMAIL_MAX_PLACES
    ? `les ${LIST_EMAIL_MAX_PLACES} premiers lieux et un lien public vers les ${items.length}`
    : items.length > 1 ? `les ${items.length} lieux et un lien public vers la liste`
      : items.length === 1 ? 'le lieu et un lien public vers la liste' : 'un lien public vers la liste';
  const otiPois = itemsToOtiPois(items, previewLang);
  // Signature de l'aperçu et de l'impression : la même règle que l'envoi.
  const publisher = signingPublisher(detail.orgObjectId, { orgId, orgName });
  // Même construction que /api/lists/send : ce que l'agent relit est ce qui partira.
  const emailHtml = channel !== 'email' ? ''
    : renderListEmailHtml(emailData(emailPreviewName, emailPreviewIntro, previewLang, detail, items));
  const previewOptions = (
    <>
      <div role="group" aria-label="Format affiché" className="flex flex-wrap items-center gap-0.5 rounded-lg bg-ink/5 p-0.5">
        <button type="button" aria-pressed={channel === 'email'} onClick={() => setChannel('email')} className={cn(seg, channel === 'email' ? 'bg-surface text-primary-ink shadow-sm' : 'text-ink-3')}>
          <Mail className="h-3.5 w-3.5" /> E-mail
        </button>
        <button type="button" aria-pressed={channel === 'web'} onClick={() => setChannel('web')} className={cn(seg, channel === 'web' ? 'bg-surface text-primary-ink shadow-sm' : 'text-ink-3')}>
          <Globe className="h-3.5 w-3.5" /> Page web
        </button>
        <button type="button" aria-pressed={channel === 'pdf'} onClick={() => setChannel('pdf')} className={cn(seg, channel === 'pdf' ? 'bg-surface text-primary-ink shadow-sm' : 'text-ink-3')}>
          {/* « Imprimer » garde l'imprimante : chaque icône ne veut dire qu'une chose (audit 3.10). */}
          <FileText className="h-3.5 w-3.5" /> PDF
        </button>
      </div>
      <div role="group" aria-label="Langue de l’aperçu" className="flex flex-wrap items-center gap-0.5 rounded-lg bg-ink/5 p-0.5">
        {(['fr', 'en'] as const).map((l) => (
          <button key={l} type="button" aria-pressed={previewLang === l} aria-label={`Aperçu en ${l === 'fr' ? 'français' : 'anglais'}`} onClick={() => setPreviewLang(l)} className={cn(seg, previewLang === l ? 'bg-surface text-primary-ink shadow-sm' : 'text-ink-3')}>
            {l.toUpperCase()}
          </button>
        ))}
      </div>
    </>
  );
  // Une action principale : « Envoyer ». « Partager » regroupe ce qui sort la liste sans l'envoyer.
  const shareButton = (
    <button
      ref={partagerRef}
      type="button"
      onClick={() => setPartagerOpen(true)}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-semibold',
        serviceAvailability.email ? 'border text-ink-2 hover:bg-ink/5' : 'bg-primary text-primary-foreground hover:shadow-sm',
        mobile && 'min-h-11 flex-1 text-sm',
      )}
    >
      <Share2 className="h-4 w-4" /> Partager
    </button>
  );
  const sendButton = (
    serviceAvailability.email ? (
      <button
        ref={sendButtonRef}
        type="button"
        disabled={locked || !canUse}
        onClick={() => void handleSend()}
        title={canUse ? undefined : PROPOSAL_REVIEW_ONLY_TITLE}
        aria-describedby="list-send-hint"
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12.5px] font-bold text-primary-foreground hover:shadow-sm disabled:opacity-40',
          mobile && 'min-h-11 flex-1 text-sm',
        )}
      >
        <Send className="h-4 w-4" /> {sending ? 'Envoi…' : <>Envoyer<span aria-hidden="true">…</span></>}
      </button>
    ) : null
  );
  const otherActions = (
    <>
      <button
        type="button"
        disabled={!canUse || locked || duplicate.isPending}
        onClick={() => void handleDuplicate()}
        title={canUse ? 'Dupliquer cette liste dans une nouvelle liste personnelle' : PROPOSAL_REVIEW_ONLY_TITLE}
        className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-semibold text-ink-2 hover:bg-ink/5 disabled:opacity-40"
      >
        {duplicate.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CopyListIcon className="h-4 w-4" />} Dupliquer
      </button>
      {/* Cycle de vie / à la une — réservé à ceux qui en ont la capacité serveur. */}
      {featureAction === 'retire' && (
        <button
          type="button"
          disabled={toggleFeatured.isPending || locked}
          onClick={() => toggleFeatured.mutate(false)}
          title="Retirer cette liste de la une"
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-semibold text-ink-2 hover:bg-ink/5 disabled:opacity-60"
        >
          <Star className="h-4 w-4" /> Retirer de la une
        </button>
      )}
      {featureAction === 'promote' && (
        <button
          type="button"
          disabled={toggleFeatured.isPending || locked}
          onClick={() => toggleFeatured.mutate(true)}
          title="Mettre cette liste à la une de mon organisation"
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-semibold text-ink-2 hover:bg-ink/5 disabled:opacity-60"
        >
          <Star className="h-4 w-4" /> Mettre à la une
        </button>
      )}
      {featureAction === 'review' && (
        <>
          <button
            type="button"
            disabled={review.isPending || locked}
            onClick={() => review.mutate(true)}
            title="Accepter cette proposition et la mettre à la une"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12.5px] font-bold text-primary-foreground hover:shadow-sm disabled:opacity-60"
          >
            <Star className="h-4 w-4" /> Accepter
          </button>
          <button
            type="button"
            disabled={review.isPending || locked}
            onClick={() => review.mutate(false)}
            title="Refuser cette proposition"
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-semibold text-ink-2 hover:bg-ink/5 disabled:opacity-60"
          >
            Refuser
          </button>
        </>
      )}
      {featureAction === 'propose' && (
        <button
          type="button"
          disabled={proposeFeature.isPending || locked}
          onClick={() => proposeFeature.mutate()}
          title="Proposer cette liste à la une de mon organisation"
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-semibold text-ink-2 hover:bg-ink/5 disabled:opacity-60"
        >
          <Star className="h-4 w-4" /> Proposer à la une
        </button>
      )}
      {featureAction === 'proposed' && (
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-ink/5 px-3 py-2 text-[12.5px] font-semibold text-ink-3">
          <Star className="h-4 w-4" /> Proposition envoyée
        </span>
      )}
      {detail.isArchived && detail.canRestore && (
        <button
          type="button"
          disabled={restore.isPending || locked}
          onClick={() => restore.mutate()}
          title="Restaurer cette liste (réactivation explicite)"
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12.5px] font-bold text-primary-foreground hover:shadow-sm disabled:opacity-60"
        >
          <RotateCcw className="h-4 w-4" /> Restaurer
        </button>
      )}
      <button
        type="button"
        disabled={locked || readOnly || remove.isPending}
        onClick={(event) => {
          if (operations.isActionLocked()) return;
          deleteOpenerRef.current = event.currentTarget;
          restoreDeleteFocusRef.current = true;
          setDeleteError(null);
          setDeleteTarget({ scope: operations.capture(), id: listId, identity: currentIdentityKey, name: name || detail.name });
        }}
        className="grid h-9 w-9 place-items-center rounded-lg border text-danger-ink hover:bg-danger-bg disabled:opacity-40"
        aria-label="Supprimer la liste"
      >
        <Trash2 className="h-4 w-4" />{mobile && <span className="ml-1.5 text-[12.5px] font-semibold">Supprimer la liste</span>}
      </button>
    </>
  );

  return (
    // La barre « Envoyer ou partager » reste au bas de l'écran : l'élément qui prend le focus défile au-dessus.
    <div className="flex h-full min-h-0 flex-col overflow-y-auto max-lg:scroll-pb-20 lg:overflow-hidden max-lg:[&>*]:shrink-0">
      {pageHeading}
      {/* Barre d'action */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-3 py-3 lg:px-5">
        {/* Le nom prend la place libre avant d'être coupé (audit 3.10). */}
        <div className="flex min-w-0 flex-[1_1_20rem] items-center gap-3">
          <Link ref={backLinkRef} href="/listes" className="grid h-9 w-9 place-items-center rounded-lg border text-ink-3 hover:bg-ink/5" aria-label="Retour aux listes">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0 flex-1">
            <label htmlFor="list-name" className="sr-only">Nom de la liste</label>
            {/* Sur deux lignes au besoin : un long nom reste lisible (audit 3.10). */}
            <textarea
              id="list-name"
              rows={mobile ? 2 : 1}
              value={name}
              onChange={(e) => setName(e.target.value.replace(/\s*\n\s*/g, ' '))}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                e.currentTarget.blur();
              }}
              onBlur={() => {
                const field = detail.lang === 'en' ? 'name_en' : 'name';
                queueFieldSave(field, currentListName(detail), { [field]: name });
              }}
              disabled={locked || readOnly}
              className="min-h-0 w-full resize-none rounded-md bg-transparent py-2 text-[16px] font-extrabold leading-snug text-ink [field-sizing:content] focus:bg-ink/5 disabled:opacity-60"
              placeholder="Nom de la liste"
            />
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-3">
              <span>
                {isDynamic ? 'Liste dynamique' : 'Liste statique'} · {items.length} {items.length > 1 ? 'lieux' : 'lieu'}
              </span>
              {detail.isFeatured && (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2 py-0.5 text-[10.5px] font-bold text-warn-ink">
                  <Star className="h-3 w-3 fill-current" /> À la une
                </span>
              )}
              {detail.isArchived && (
                <span className="inline-flex items-center gap-1 rounded-full bg-ink/10 px-2 py-0.5 text-[10.5px] font-bold text-ink-2">
                  Archivée
                </span>
              )}
              {readOnly && (
                <span className="rounded-full bg-ink/5 px-2 py-0.5 text-[10.5px] font-semibold text-ink-3">
                  Lecture seule
                </span>
              )}
            </div>
          </div>
        </div>

        {!mobile && <div className="flex flex-wrap items-center gap-2">{shareButton}{sendButton}{otherActions}</div>}
      </header>

      {mobile && (
        <div role="group" aria-label="Affichage de la liste" className="grid grid-cols-2 px-3">
          {(['compose', 'preview'] as const).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={panel === id}
              aria-controls={`list-${id}`}
              onClick={() => setPanel(id)}
              className={cn('min-h-11 border-b-[3px] text-sm font-bold focus-visible:outline-offset-[-3px]',
                panel === id ? 'border-primary text-primary-ink' : 'border-line text-ink-2')}
            >
              {id === 'compose' ? 'Composer' : 'Aperçu'}
            </button>
          ))}
        </div>
      )}
      {/* Corps : éditeur | aperçu */}
      <div className="min-w-0 lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(340px,420px)_minmax(0,1fr)]">
        {/* Éditeur */}
        <div className="min-w-0 lg:overflow-y-auto lg:border-r">
          <div className="flow-root space-y-4 px-3 [&>:not(.sr-only):first-child]:mt-3 lg:px-5">
            {/* MET-03 — retour visible et persistant sur l'échec d'une sauvegarde/suppression/envoi ;
                la valeur locale reste affichée, sans laisser croire à une réussite. */}
            {errorMessage && (
              <div role="alert" ref={errors} className="flex items-start justify-between gap-3 rounded-xl border border-danger-border bg-danger-bg p-3 text-[12.5px] text-danger-ink">
                <span className="min-w-0 [overflow-wrap:anywhere]">{errorMessage}</span>
                <button type="button" onClick={() => {
                  if (errorMessage === incompleteSave.current) incompleteSave.current = null;
                  setErrorMessage(null);
                }} className="shrink-0 font-semibold hover:underline">
                  Fermer
                </button>
              </div>
            )}
            {visibleReviewConflict && (
              <section
                aria-labelledby="list-send-suspended-title"
                className="space-y-3 rounded-xl border border-warn-border bg-surface p-4 text-[12.5px] text-ink shadow-sm"
              >
                <h2 id="list-send-suspended-title" ref={reviewHeadingRef} tabIndex={-1} className="text-[15px] font-extrabold text-ink">
                  Envoi suspendu
                </h2>
                <p role="alert" className="text-ink-2">
                  {visibleReviewConflict.placesChanged ? 'Les premiers lieux de cette liste dynamique ont changé.'
                    : visibleReviewConflict.onlyNotes ? 'Une note a changé dans un autre onglet.' : 'La liste a changé dans un autre onglet.'}{' '}
                  Aucun e-mail n’a été envoyé.
                </p>
                {visibleReviewConflict.differences.length > 0 && (
                  <ul className="space-y-3">
                    {visibleReviewConflict.differences.map((difference) => (
                      <li key={`${difference.objectId ?? 'list'}:${difference.label}`} className="space-y-1.5">
                        <p className="font-bold text-ink [overflow-wrap:anywhere]">{difference.label}</p>
                        <div className="rounded-lg bg-ink/5 px-3 py-2">
                          <p className="text-[11px] font-semibold text-ink-2">{mobile ? 'Votre version' : 'Version relue'}</p>
                          <p className="whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{difference.reviewed ?? 'Aucun texte'}</p>
                        </div>
                        <div className="rounded-lg bg-teal-soft px-3 py-2">
                          <p className="text-[11px] font-semibold text-ink-2">{difference.label === LIST_EMAIL_PLACES_LABEL ? 'Résultats actuels'
                            : mobile ? 'Version enregistrée dans l’autre onglet' : 'Version enregistrée'}</p>
                          <p className="whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{difference.saved ?? 'Aucun texte'}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {mobile && (
                  <p>{isDirty
                    ? 'La relecture conserve vos modifications locales. Vérifiez-les avant l’envoi.'
                    : 'La relecture remplace la version affichée. Annuler la conserve.'}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    ref={retryReviewRef}
                    disabled={busy}
                    aria-busy={rereading}
                    onClick={() => void rereadSavedVersion()}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12.5px] font-bold text-primary-foreground hover:shadow-sm disabled:opacity-60"
                  >
                    {rereading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {rereading ? 'Chargement de la version enregistrée…'
                      : mobile && !isDirty ? 'Remplacer et relire' : 'Relire la version enregistrée'}
                  </button>
                  <button
                    type="button"
                    disabled={rereading}
                    onClick={cancelReviewConflict}
                    className="inline-flex min-h-11 items-center rounded-lg border px-3 py-2 text-[12.5px] font-semibold text-ink-2 hover:bg-ink/5 disabled:opacity-60"
                  >
                    {mobile ? 'Annuler et garder ma saisie' : 'Annuler'}
                  </button>
                </div>
              </section>
            )}
            {sendNotice && (
              <div
                role="status"
                ref={notice}
                tabIndex={-1}
                className={cn(
                  'flex items-start justify-between gap-3 rounded-xl border p-3 text-[12.5px]',
                  sendNotice.tone === 'success'
                    ? 'border-line bg-teal-soft text-primary-ink'
                    // Ambre réservé aux vrais avertissements (audit 3.10).
                    : sendNotice.tone === 'info' ? 'border-line bg-ink/5 text-ink' : 'border-warn-border bg-warn-bg text-warn-ink',
                )}
              >
                <span>{sendNotice.message}</span>
                <button type="button" onClick={() => setSendNotice(null)} className="shrink-0 font-semibold hover:underline">
                  Fermer
                </button>
              </div>
            )}
            {/* A11Y-01 — annonce polie de la position après un déplacement clavier/clic. */}
            <div aria-live="polite" className="sr-only">{moveAnnouncement}</div>
            {!canUse && (
              <div role="status" className="rounded-xl border border-line bg-ink/5 p-3 text-[12.5px] text-ink">
                {PROPOSAL_REVIEW_ONLY_TITLE}
              </div>
            )}
            {/* canEdit peut retomber à faux PENDANT une frappe non enregistrée (mise à la une par
                un admin, retrait…) : le dire tout de suite plutôt que de laisser croire que le
                brouillon affiché est sauvegardé — il ne le sera plus jamais tel quel (point 3,
                revue finale). Jamais de réhydratation automatique ici : le brouillon reste visible. */}
            {readOnly && isDirty && (
              <div role="status" className="rounded-xl border border-warn-border bg-warn-bg p-3 text-[12.5px] text-warn-ink">
                Vos modifications locales ne peuvent plus être enregistrées (droits d'édition perdus). Seule la version enregistrée peut être dupliquée.
              </div>
            )}
          </div>
          <div id="list-compose" hidden={mobile && panel !== 'compose'} className="space-y-6 p-3 lg:p-5">
            <div className="flex flex-wrap items-center gap-2">{templatePicker}
              {mobile && <button type="button" className="min-h-11 px-2 text-sm font-bold text-primary-ink underline"
                onClick={() => { setPanel('preview'); requestAnimationFrame(() => previewHeading.current?.focus()); }}>
                Voir l’aperçu
              </button>}
            </div>
            {shareUrl && (
              <div className="flex items-center gap-3 rounded-xl border border-line bg-teal-soft p-3">
                <Link2 className="h-4 w-4 shrink-0 text-primary-ink" />
                <code className="min-w-0 flex-1 truncate text-[12px] text-primary-ink">{shareUrl}</code>
                <button
                  type="button"
                  disabled={locked || ensureShare.isPending || share.isPending}
                  onClick={() => void shareLink('copy')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-[12px] font-semibold text-primary-foreground hover:shadow-sm disabled:opacity-60"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copié' : 'Copier'}
                </button>
              </div>
            )}

            <section className="space-y-2">
              {channel === 'email' && previewLang === 'en' && detail.lang === 'en'
                && (name !== emailPreviewName || intro !== emailPreviewIntro) && (
                <div className="space-y-1 rounded-lg bg-teal-soft p-3 text-[13px] text-ink [overflow-wrap:anywhere] lg:hidden">
                  <p className="font-bold">Texte envoyé à défaut de traduction</p>
                  {name !== emailPreviewName && <p>{emailPreviewName}</p>}
                  {intro !== emailPreviewIntro && <p className="whitespace-pre-wrap">{emailPreviewIntro}</p>}
                </div>
              )}
              <label htmlFor="list-recipient" className="block text-[11px] font-bold text-ink-3">Destinataire</label>
              {mobile && <p className="text-xs text-ink-2" id="list-recipient-help">Nom affiché sur le document. L’adresse e-mail est demandée séparément.</p>}
              <input
                aria-describedby={mobile ? 'list-recipient-help' : undefined}
                id="list-recipient"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                onBlur={() => {
                  queueFieldSave('recipient_label', detail.recipientLabel ?? '', { recipient_label: recipient });
                }}
                  disabled={busy || readOnly}
                placeholder="ex. Camille & Yann"
                className="w-full rounded-xl border px-3 py-2 text-[14px] focus:border-ring disabled:opacity-60"
              />
              <label htmlFor="list-intro" className="block pt-1 text-[11px] font-bold text-ink-3">Mot d'introduction</label>
              <textarea
                id="list-intro"
                value={intro}
                onChange={(e) => setIntro(e.target.value)}
                onBlur={() => {
                  const field = detail.lang === 'en' ? 'intro_en' : 'intro_fr';
                  queueFieldSave(field, currentListIntro(detail), { [field]: intro });
                }}
                disabled={locked || readOnly}
                rows={3}
                placeholder="Un mot chaleureux pour le voyageur…"
                className="w-full resize-y rounded-xl border px-3 py-2 text-[14px] leading-relaxed focus:border-ring disabled:opacity-60"
              />
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-ink-3">
                  Lieux <span className="text-ink-3">({items.length})</span>
                </label>
                {!isDynamic && dirtyItems && (
                  <button
                    type="button"
                    disabled={saveItems.isPending || locked || readOnly}
                    onClick={() => queueBackgroundSave((scope) => persistItems(items, scope))}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[12px] font-bold text-primary-foreground hover:shadow-sm disabled:opacity-60"
                  >
                    {saveItems.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    Enregistrer
                  </button>
                )}
              </div>

              {isDynamic && (
                <div className="rounded-xl border border-line bg-ink/5 p-3 text-[12.5px] text-ink-2">
                  Liste <b>dynamique</b> : ces lieux proviennent des filtres et se mettent à jour automatiquement.
                </div>
              )}

              {items.length === 0 ? (
                <p className="rounded-xl border border-dashed p-6 text-center text-[13px] text-ink-3">
                  {isDynamic
                    ? 'Aucun lieu publié ne correspond aux filtres pour le moment.'
                    : 'Aucun lieu. Ajoutez-en ci-dessous, ou depuis l’explorateur (sélection → « Créer une liste »).'}
                </p>
              ) : (
                <ul className="space-y-2" ref={itemsListRef}>
                  {items.map((it, i) => (
                    <li
                      key={it.objectId}
                      draggable={!isDynamic && !readOnly && !locked}
                      onDragStart={() => setDrag({ from: i, over: i })}
                      onDragOver={(e) => {
                        if (drag.from === null) return;
                        e.preventDefault();
                        setDrag((d) => (d.over === i ? d : { ...d, over: i }));
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        dropItem(i);
                      }}
                      onDragEnd={() => setDrag({ from: null, over: null })}
                      className={cn(
                        'flex gap-3 rounded-xl border bg-surface p-2.5 transition',
                        drag.from === i && 'opacity-50',
                        drag.from !== null && drag.from !== i && drag.over === i && 'border-orange ring-1 ring-orange/40',
                      )}
                    >
                      {!isDynamic && !readOnly && (
                        <span
                          className="grid w-5 shrink-0 cursor-grab place-items-center self-center text-ink-3"
                          title="Glisser pour réordonner"
                          aria-hidden
                        >
                          <GripVertical className="h-4 w-4" />
                        </span>
                      )}
                      {/* A11Y-01 — alternative clavier/clic au drag natif : bornes désactivées, nom
                          accessible explicite, focus stable géré par l'effet de réordonnancement. */}
                      {!isDynamic && !readOnly && (
                        <div className="flex shrink-0 flex-col gap-0.5 self-center">
                          <button
                            type="button"
                            data-move-item={it.objectId}
                            data-move-dir="up"
                            disabled={i === 0 || locked}
                            onClick={() => moveItem(it.objectId, 'up')}
                            aria-label={`Monter ${it.card?.name ?? 'ce lieu'} (position ${i + 1} sur ${items.length})`}
                            className="grid h-6 w-6 place-items-center rounded text-ink-3 hover:bg-ink/10 disabled:opacity-30 disabled:hover:bg-transparent"
                          >
                            <ChevronUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-move-item={it.objectId}
                            data-move-dir="down"
                            disabled={i === items.length - 1 || locked}
                            onClick={() => moveItem(it.objectId, 'down')}
                            aria-label={`Descendre ${it.card?.name ?? 'ce lieu'} (position ${i + 1} sur ${items.length})`}
                            className="grid h-6 w-6 place-items-center rounded text-ink-3 hover:bg-ink/10 disabled:opacity-30 disabled:hover:bg-transparent"
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                      <span className="h-12 w-14 shrink-0 overflow-hidden rounded-lg bg-ink/10">
                        {it.card?.image && (
                          <PhotoVariantImage
                            src={it.card.image}
                            size="small"
                            alt=""
                            width={56}
                            height={48}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-bold tabular-nums text-ink-3">{String(i + 1).padStart(2, '0')}</span>
                          <span className="line-clamp-2 text-[13px] font-bold text-ink [overflow-wrap:anywhere]">{it.card?.name ?? it.objectId}</span>
                          {it.card?.city && <span className="truncate text-[11.5px] text-ink-3">{it.card.city}</span>}
                        </div>
                        {!isDynamic && (
                          <input
                            value={(detail.lang === 'en' ? it.noteEn : it.noteFr) ?? ''}
                            onChange={(e) => setNote(it.objectId, e.target.value)}
                            disabled={locked || readOnly}
                            aria-label={`Note pour ${it.card?.name ?? 'ce lieu'}`}
                            placeholder="Note (coup de cœur)…"
                            className="mt-1.5 w-full rounded-lg border-input bg-ink/5 px-2.5 py-1.5 text-[12px] disabled:opacity-60"
                          />
                        )}
                      </div>
                      {!isDynamic && !readOnly && (
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => removeItem(it.objectId)}
                          className="grid h-7 w-7 shrink-0 place-items-center self-start rounded-lg text-ink-3 hover:bg-danger-bg hover:text-danger-ink disabled:opacity-40"
                          aria-label={`Retirer ${it.card?.name ?? 'ce lieu'}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {/* Palette d'ajout (statique) — recherche nom/commune, clic = ajout en fin de liste */}
              {!isDynamic && !readOnly && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 rounded-xl border px-3 py-2 focus-within:border-ring">
                    <Search className="h-4 w-4 shrink-0 text-ink-3" />
                    <input
                      value={addQuery}
                      aria-label="Ajouter un lieu par nom ou commune"
                      onChange={(e) => setAddQuery(e.target.value)}
                      disabled={locked}
                      placeholder="Ajouter un lieu (nom, commune…)"
                      className="w-full border-0 bg-transparent p-0 text-[13.5px] disabled:opacity-60"
                    />
                    {objectSearch.loading && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ink-3" />}
                  </div>
                  {addQuery.trim().length >= 2 && (
                    <ul className="overflow-hidden rounded-xl border bg-surface">
                      {(() => {
                        if (objectSearch.error && !objectSearch.loading) {
                          return (
                            <li className="flex items-center justify-between gap-2 px-3 text-[12.5px]">
                              <span role="alert">Recherche indisponible.</span>
                              <button type="button" disabled={locked} onClick={() => objectSearch.retry()}
                                className="min-h-11 font-semibold text-primary-ink hover:underline">
                                Réessayer
                              </button>
                            </li>
                          );
                        }
                        // Le picker global cherche published+draft (édition/relations en ont besoin),
                        // mais une liste ne peut retenir que des fiches PUBLIÉES : la base rejette
                        // désormais un brouillon ajouté (cf. mergeEnrichedListItems côté saveItems).
                        // Filtre LOCAL plutôt qu'une option sur useObjectSearch, pour ne rien changer
                        // à son usage par les autres pickers (§listes 2026-09-07, revue finale).
                        const candidates = objectSearch.results.filter(
                          (r) => r.status === 'published' && !items.some((it) => it.objectId === r.id),
                        );
                        if (candidates.length === 0) {
                          return (
                            <li className="px-3 py-2.5 text-[12.5px] text-ink-3">
                              {objectSearch.loading ? 'Recherche…' : 'Aucun résultat.'}
                            </li>
                          );
                        }
                        return candidates.map((r) => (
                          <li key={r.id}>
                            <button
                              type="button"
                              disabled={locked}
                              onClick={() => addFromSearch(r)}
                              className="flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-surface2 disabled:opacity-60"
                            >
                              <Plus className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                              <span className="truncate text-[13px] font-semibold text-ink">{r.name}</span>
                              <span className="ml-auto shrink-0 text-[11px] text-ink-3">
                                {r.type}
                                {r.city ? ` · ${r.city}` : ''}
                              </span>
                            </button>
                          </li>
                        ));
                      })()}
                    </ul>
                  )}
                </div>
              )}
            </section>

            {/* Options du rendu — couverture, carte récap, accent, langue du message (persistés) */}
            <section className="space-y-3">
              <label className="block text-[11px] font-bold text-ink-3">Options du rendu</label>

              {/* Couverture — dérivée du premier lieu illustré par défaut ; sélection explicite
                  parmi les photos des lieux, ou retour au mode automatique. Jamais persistée
                  automatiquement : seul un choix explicite écrit `cover_url`. */}
              <div className="space-y-2 rounded-xl border p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2.5 text-[13px] text-ink">
                    <Camera className="h-4 w-4 shrink-0 text-ink-3" />
                    <b className="font-bold">Couverture</b>
                  </span>
                  {!readOnly && detail.coverUrl && (
                    <button
                      type="button"
                      disabled={updateMeta.isPending || locked}
                      onClick={() => queueBackgroundSave((scope) => updateMeta.mutateAsync({ cover_url: null }, scope))}
                      className="text-[12px] font-semibold text-primary-ink hover:underline disabled:opacity-60"
                    >
                      Automatique
                    </button>
                  )}
                </div>
                <div className="relative h-24 w-full overflow-hidden rounded-lg bg-ink/10" role="img" aria-label="Aperçu de la couverture">
                  <CoverImage src={detail.effectiveCoverUrl} className="absolute inset-0 h-full w-full" />
                </div>
                {!readOnly && (() => {
                  const candidates = items
                    .map((it) => it.card?.image)
                    .filter((img): img is string => Boolean(img))
                    .filter((img, idx, arr) => arr.indexOf(img) === idx);
                  if (candidates.length === 0) return null;
                  return (
                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {candidates.map((img) => (
                        <button
                          key={img}
                          type="button"
                          disabled={updateMeta.isPending || locked}
                          aria-label="Choisir cette photo comme couverture"
                          aria-pressed={detail.coverUrl === img}
                          onClick={() => queueBackgroundSave((scope) => updateMeta.mutateAsync({ cover_url: img }, scope))}
                          className={cn(
                            'relative h-12 w-16 shrink-0 overflow-hidden rounded-md ring-2 ring-offset-1 transition',
                            detail.coverUrl === img ? 'ring-orange' : 'ring-transparent hover:ring-ink/20',
                          )}
                        >
                          <CoverImage src={img} className="absolute inset-0 h-full w-full" />
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
                <span className="flex min-w-0 items-center gap-2.5 text-[13px] text-ink">
                  <MapPin className="h-4 w-4 shrink-0 text-ink-3" />
                  <span className="min-w-0">
                    <b className="font-bold">Carte récap du parcours</b>
                    <small className="block text-[11.5px] text-ink-3">Situe les lieux sur une carte</small>
                  </span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={detail.showMap}
                  aria-label="Carte récap du parcours"
                  disabled={updateMeta.isPending || locked || readOnly}
                  onClick={() => queueBackgroundSave((scope) => updateMeta.mutateAsync({ show_map: !detail.showMap }, scope))}
                  className={cn('relative h-6 w-11 shrink-0 rounded-full transition', detail.showMap ? 'bg-primary' : 'bg-ink/20')}
                >
                  <span
                    className={cn(
                      'absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-transform',
                      detail.showMap ? 'translate-x-[20px]' : 'translate-x-0',
                    )}
                  />
                </button>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
                <span className="min-w-0 text-[13px] text-ink">
                  <b className="font-bold">Couleur d'accent</b>
                  <small className="block text-[11.5px] text-ink-3">Teinte du rendu OTI (hero, boutons, notes)</small>
                </span>
                <div className="flex shrink-0 gap-1.5">
                  {ACCENTS.map((a) => (
                    <button
                      key={a.k}
                      type="button"
                      title={a.label}
                      aria-label={`Accent ${a.label}`}
                      aria-pressed={detail.accent === a.k}
                      disabled={updateMeta.isPending || locked || readOnly}
                      onClick={() => queueBackgroundSave((scope) => updateMeta.mutateAsync({ accent: a.k }, scope))}
                      className={cn(
                        'h-6 w-6 rounded-full border-2 transition',
                        detail.accent === a.k ? 'scale-110 border-ink' : 'border-transparent hover:scale-105',
                      )}
                      style={{ backgroundColor: ACCENT_INK[a.k] }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
                <span className="min-w-0 text-[13px] text-ink">
                  <b className="font-bold">Langue du message</b>
                  <small className="block text-[11.5px] text-ink-3">Langue d'édition (intro, notes) et du rendu par défaut</small>
                </span>
                <div className="flex shrink-0 gap-0.5 rounded-lg bg-ink/5 p-0.5">
                  {(['fr', 'en'] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={detail.lang === l}
                      aria-label={`Éditer en ${l === 'fr' ? 'français' : 'anglais'}`}
                      disabled={updateMeta.isPending || locked || readOnly}
                      onClick={() => void changeListLang(l)}
                      className={cn(seg, detail.lang === l ? 'bg-surface text-primary-ink shadow-sm' : 'text-ink-3')}
                    >
                      {l.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* Aperçu live */}
        <div id="list-preview" hidden={mobile && panel !== 'preview'}
          className="relative min-w-0 bg-[#e8e2d6] [overflow-wrap:anywhere] max-lg:mx-3 max-lg:mt-3 max-lg:rounded-xl lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden">
          <div className="space-y-1.5 px-3 pt-3 text-ink lg:border-b lg:border-line lg:bg-surface lg:px-6 lg:py-2.5">
            <h2 tabIndex={-1} ref={previewHeading} className="sr-only">Voir l’aperçu</h2>
            <div className="flex flex-wrap items-center gap-2">
              <span aria-hidden="true" className="text-sm font-extrabold">Aperçu</span>
              {previewOptions}
            </div>
            <p aria-live="polite" className="sr-only">Aperçu {previewLabel} en {previewLang === 'en' ? 'anglais' : 'français'}</p>
            {visibleReviewConflict && <p className="text-sm font-bold">L’aperçu montre encore votre version.</p>}
            {serviceAvailability.email && canUse && !visibleReviewConflict && (
              <p id="list-send-hint" className="text-xs text-ink-2">
                L’e-mail contient {emailContents}. Envoi en {deliveryLanguage}, à l’adresse demandée ensuite ; toute personne ayant le lien peut consulter les fiches publiées.
                {isDynamic && ' Liste dynamique : l’aperçu montre les résultats actuels ; la sélection est actualisée à l’envoi.'}
              </p>
            )}
          </div>
          <div className="p-3 lg:flex-1 lg:overflow-auto lg:p-6">
            <div className={cn('mx-auto w-full', previewWidth)}>
              <ChannelFrame channel={channel} name={shownName} lang={previewLang} shareUrl={shareUrl} publisher={publisher}>
                {channel === 'email' ? <EmailPreview html={emailHtml} /> : (
                  <OtiTemplate
                    internalServiceLabels={channel === 'pdf'}
                    template={template}
                    lang={previewLang}
                    accent={detail.accent}
                    name={shownName}
                    recipient={recipient || null}
                    intro={shownIntro}
                    coverUrl={detail.effectiveCoverUrl}
                    items={otiPois}
                    headingLevel={2}
                    narrow={mobile}
                    showMap={detail.showMap}
                    onMapSnapshot={setMapShot}
                    advisorName={userName}
                    advisorEmail={userEmail}
                    advisorAvatarUrl={userAvatarUrl}
                    publisher={publisher}
                  />
                )}
              </ChannelFrame>
            </div>
          </div>
        </div>
      </div>

      {/* Sans aperçu PDF ou page web affiché, figer quand même la carte pour l'impression (hors écran). */}
      {canUse && detail.showMap && !(channel !== 'email' && (!mobile || panel === 'preview')) && locatedPois(otiPois).length > 0 && (
        <div aria-hidden="true" inert className="oti pointer-events-none fixed -left-[10000px] top-0 w-[794px]">
          {/* La carte cadre ses points au montage : quand les lieux changent, on la remonte. */}
          <OtiMapRecapLazy
            key={locatedPois(otiPois).map(({ poi, lat, lon }) => `${poi.id}:${lat}:${lon}`).sort().join('|')}
            pois={otiPois}
            lang={previewLang}
            onSnapshot={setMapShot}
          />
        </div>
      )}

      {mobile && (
        <>
          <section className="m-3 space-y-3 rounded-xl border bg-surface p-3 text-sm" aria-labelledby="list-more-actions">
            <h2 id="list-more-actions" className="text-base font-extrabold text-ink">Autres actions</h2>
            <div className="grid gap-2 [&>button]:flex [&>button]:min-h-11 [&>button]:w-full [&>button]:justify-start [&>button]:px-3">
              {otherActions}
            </div>
          </section>
          {/* Les deux actions principales restent au bas de l'écran. */}
          <div role="group" aria-label="Envoyer ou partager" className="sticky bottom-0 z-20 flex gap-2 border-t border-line bg-surface p-3">
            {shareButton}{sendButton}
          </div>
        </>
      )}

      <Modal title="Partager" open={partagerOpen} onOpenChange={setPartagerOpen}>
        <div className="grid gap-2 [&>button]:flex [&>button]:min-h-11 [&>button]:w-full [&>button]:justify-start [&>button]:px-3">
          {!canUse && <p className="text-sm text-ink-2">{PROPOSAL_REVIEW_ONLY_TITLE}</p>}
          <button
            type="button"
            disabled={locked || !canUse || share.isPending || ensureShare.isPending || remove.isPending}
            onClick={() => { setPartagerOpen(false); void shareLink('open'); }}
            className={SHEET_ACTION}
          >
            <Link2 className="h-4 w-4" /> {shareUrl ? 'Gérer le lien partagé' : 'Partager par lien'}
          </button>
          <button type="button" disabled={!canUse} onClick={() => { window.print(); setPartagerOpen(false); }} className={SHEET_ACTION}>
            <Printer className="h-4 w-4" /> Imprimer
          </button>
          <ListComposeEmailsButton listId={detail.id} />
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null && deleteTarget.identity === currentIdentityKey}
        title="Supprimer la liste ?"
        message={<>
          Supprimer définitivement la liste « {deleteTarget?.name} » ? Cette action est irréversible.
          {deleteError && <span className="block text-danger-ink" role="alert">{deleteError}</span>}
        </>}
        confirmLabel="Supprimer"
        cancelLabel="Annuler"
        tone="danger"
        busy={deleting}
        onCancel={() => { if (!operations.isActionLocked()) setDeleteTarget(null); }}
        onConfirm={() => void confirmDelete()}
      />

      {/* Modal de partage : lien public à copier + désactivation explicite. */}
      {/* Ouverte depuis la feuille « Partager », qui se ferme : le focus revient à son bouton. */}
      <Modal
        title="Partager par lien"
        open={shareOpen}
        onOpenChange={setShareOpen}
        onCloseAutoFocus={(event) => {
          if (!partagerRef.current) return;
          event.preventDefault();
          partagerRef.current.focus();
        }}
      >
        {shareUrl ? (
          <div className="space-y-3">
            <p className="text-[13px] leading-relaxed text-ink-3">
              Toute personne disposant de ce lien peut consulter la liste — établissements publiés uniquement,
              sans le nom du destinataire.
            </p>
            <div className="flex items-center gap-2 rounded-xl border bg-ink/5 px-3 py-2.5">
              <Link2 className="h-4 w-4 shrink-0 text-ink-3" />
              <code className="flex-1 truncate text-[12.5px] text-ink" title={shareUrl}>{shareUrl}</code>
              <button
                type="button"
                disabled={locked || ensureShare.isPending || share.isPending}
                onClick={() => void shareLink('copy')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-[12px] font-semibold text-primary-foreground hover:shadow-sm disabled:opacity-60"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copié' : 'Copier'}
              </button>
            </div>
            {/* Le lien affiché vient du cache et reste visible même révoqué/expiré ailleurs — le
                dernier échec de « Copier » (revérifié via ensureShare) doit rester lisible ICI,
                pas seulement dans la bannière globale (point 1, revue finale). */}
            {errorMessage && (
              <p className="text-[12.5px] text-danger-ink" role="alert">
                {errorMessage}
              </p>
            )}
            <div className="flex items-center justify-between gap-3 pt-1">
              <a
                href={shareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-primary-ink hover:underline"
              >
                <Globe className="h-3.5 w-3.5" /> Ouvrir la page publique
              </a>
              {/* Un lecteur ne peut ni modifier ni révoquer les réglages de partage communs —
                  le bouton n'existe même pas hors capacité éditeur (§listes 2026-09-07). */}
              {canManageSharing && (
                <button
                  type="button"
                  disabled={share.isPending}
                  onClick={() => {
                    share.mutate(false);
                    setShareOpen(false);
                  }}
                  className="text-[12.5px] font-semibold text-danger-ink hover:underline disabled:opacity-60"
                >
                  Désactiver le lien
                </button>
              )}
            </div>
          </div>
        ) : share.isError || ensureShare.isError ? (
          <p className="text-[13px] text-danger-ink">
            {ensureShare.error instanceof Error
              ? ensureShare.error.message
              : "Impossible d'activer le lien de partage. Fermez et réessayez."}
          </p>
        ) : (
          <div className="flex items-center gap-2 text-[13px] text-ink-3">
            <Loader2 className="h-4 w-4 animate-spin" /> Activation du lien de partage…
          </div>
        )}
      </Modal>

      {/* Portail d'impression : un OtiTemplate pleine largeur rendu sous <body>, révélé
          uniquement à l'impression (window.print) — cf. @media print dans oti-template.css. */}
      {mounted &&
        createPortal(
          <div className="oti-print-portal">
            {printFooterRule(publisher) && <style>{printFooterRule(publisher)}</style>}
            <OtiTemplate
              publisher={publisher}
              internalServiceLabels
              template={template}
              lang={previewLang}
              accent={detail.accent}
              name={previewName}
              recipient={recipient || null}
              intro={previewIntro}
              coverUrl={detail.effectiveCoverUrl}
              items={otiPois}
              showMap={detail.showMap}
              staticMap
              mapSnapshot={mapShot}
              advisorName={userName}
              advisorEmail={userEmail}
              advisorAvatarUrl={userAvatarUrl}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
