'use client';

/**
 * Le plombier de la fiche : état d'édition, brouillon local, navigation par `?rubrique=`,
 * et l'envoi. Tout le rendu vit dans `PortalFicheHub`.
 *
 * Monté par compte et par fiche. `useObjectEditorState` est INIT-ONCE : elle prend un
 * instantané des modules au premier rendu et ne se resynchronise jamais. Changer de fiche
 * sans changer de clé garderait le brouillon de la précédente.
 *
 * La page ne se démonte JAMAIS entre deux rubriques : `?rubrique=` est lu par
 * `useSearchParams`, et la navigation passe par `router.push` / `<Link>` (navigation DOUCE).
 * Un `<a href>` nu serait une navigation complète dans l'App Router : la page remonterait,
 * l'état d'édition repartirait de zéro et le brouillon en mémoire serait perdu.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PortalFicheHub, type PortalRejection } from './PortalFicheHub';
import { PortalSendModal } from './PortalSendModal';
import { buildPortalRubrics, isPortalRubricSendable, portalTypeLabel, PORTAL_RUBRICS } from './portal-rubrics';
import {
  dropPortalSent,
  readPortalSent,
  usePortalDraft,
  usePortalFormCache,
  type PortalSentSnapshot,
} from './usePortalDraft';
import { readPublicContact } from './portal-bindings';
import { holdsSentValue, latestByModule, matchingSentValues, settledSentModules, withSentValues } from './portal-sent-values';
import { getPortalPhotoWorkspace } from '../../services/portal-photos';
import { MODULE_KEY_MAP } from '../object-editor/editor-state';
import { useObjectEditorState } from '../object-editor/useObjectEditorState';
import type { ObjectEditorState } from '../object-editor/useObjectEditorState';
import type { ObjectWorkspaceModules } from '../../services/object-workspace-parser';
import { useSessionStore } from '../../store/session-store';
import type { ArchetypeCode } from '../object-editor/archetypes';
import type { MySubmission, PortalFiche, PortalVisibility } from '../../services/portal';
import type { ObjectWorkspaceResource, WorkspaceModuleId } from '../../services/object-workspace';
import type { ObjectWorkspaceContactsModule, ObjectWorkspaceMediaModule } from '../../services/object-workspace-parser';

export interface PortalFicheEditorProps {
  objectId: string;
  archetype: ArchetypeCode;
  resource: ObjectWorkspaceResource;
  visibility: PortalVisibility;
  submissions: MySubmission[];
  fiche: PortalFiche | null;
  ficheCount: number;
  /** La fiche vient du cache et le rafraîchissement a échoué. */
  refreshFailed?: boolean;
}

/** L'envoi OUVERT de cette fiche, et le dernier RÉSOLU — deux lectures distinctes. */
function splitSubmissions(submissions: MySubmission[], openId: string | null) {
  const open =
    submissions.find((entry) => (openId ? entry.id === openId : entry.status === 'pending' && !entry.resolvedAt)) ?? null;
  const resolved = submissions.find((entry) => entry.resolvedAt !== null) ?? null;
  return { open, resolved };
}

export function PortalFicheEditor({
  objectId,
  archetype,
  resource,
  visibility,
  submissions,
  fiche,
  ficheCount,
  refreshFailed = false,
}: PortalFicheEditorProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const userId = useSessionStore((state) => state.userId);

  /**
   * L'appareil ne peut plus rien retenir (mémoire pleine, stockage refusé). L'écriture
   * échouait EN SILENCE : la saisie redevenait volatile sans que rien ne le dise — le
   * problème d'origine, en pire, parce qu'invisible.
   */
  const [storageFailed, setStorageFailed] = useState(false);
  const reportStorageFailure = useCallback(() => setStorageFailed(true), []);

  // Une valeur envoyée mais pas encore en ligne revient dans les champs. La décision est
  // prise à l'ouverture de la fiche : elle ne change pas sous les doigts du partenaire.
  const [sentAtOpen] = useState(() => ({ sent: readPortalSent(userId, objectId), latest: latestByModule(submissions) }));
  const editorModules = useMemo(
    () => withSentValues(resource.modules, sentAtOpen.sent, sentAtOpen.latest, archetype, visibility),
    [resource.modules, sentAtOpen, archetype, visibility],
  );
  const editor = useObjectEditorState(objectId, editorModules);
  /** L'envoi confirmé par le serveur, tant que l'historique relu ne le porte pas encore. */
  const [confirmed, setConfirmed] = useState<{ submissionId: string; modules: WorkspaceModuleId[] } | null>(null);
  // Référence de la saisie suivante : ce que le partenaire a ouvert, y compris les
  // valeurs d'un envoi confirmé pendant cette visite. Les photos gardent leur CAS serveur.
  const draftReference = useMemo(() => {
    let reference = editorModules;
    for (const module of confirmed?.modules ?? []) {
      if (module === 'media') continue;
      const key = MODULE_KEY_MAP[module];
      reference = { ...reference, [key]: editor.baseline[key] };
    }
    return reference;
  }, [editorModules, confirmed, editor.baseline]);
  const draft = usePortalDraft({
    userId,
    objectId,
    serverModules: draftReference,
    editor,
    onStorageFailure: reportStorageFailure,
  });
  const mergeSavedModule = useCallback<ObjectEditorState['mergeSavedModule']>((key, update) => {
    editor.mergeSavedModule(key, update);
    void queryClient.invalidateQueries({ queryKey: ['object-workspace', objectId] });
    void queryClient.invalidateQueries({ queryKey: ['portal-fiches'] });
  }, [editor.mergeSavedModule, queryClient, objectId]);
  const portalEditor: ObjectEditorState = {
    ...editor,
    mergeSavedModule,
    replaceModule: <K extends keyof ObjectWorkspaceModules>(key: K, value: ObjectWorkspaceModules[K]) => {
      editor.replaceModule(key, value);
      const module = (Object.keys(MODULE_KEY_MAP) as WorkspaceModuleId[]).find((entry) => MODULE_KEY_MAP[entry] === key);
      if (module) draft.resolveConflict(module);
    },
  };

  const [sendOpen, setSendOpen] = useState(false);
  const [justSent, setJustSent] = useState(false);
  const [storedSent, setStoredSent] = useState<PortalSentSnapshot | null>(sentAtOpen.sent);

  const activeRubricId = searchParams.get('rubrique');
  const hubHref = `/espace/fiches/${objectId}`;

  /**
   * La saisie EN COURS d'une rubrique — PERSISTÉE, pas seulement gardée en mémoire.
   *
   * Le brouillon n'est écrit que depuis `editor.dirtySections`, qui ne bouge qu'au clic sur
   * « Valider ». Une `Map` en mémoire survivait au changement d'écran, mais pas à un
   * rechargement, ni à un onglet tué par le système, ni à un appel entrant — le scénario
   * le plus probable des quatre sur un téléphone.
   */
  const formCache = usePortalFormCache({
    userId,
    objectId,
    serverModules: draftReference,
    publishedModules: resource.modules,
    onStorageFailure: reportStorageFailure,
  });

  useEffect(() => {
    // Le remerciement appartient au geste qui vient d'avoir lieu : ouvrir une rubrique
    // tourne la page.
    if (activeRubricId) setJustSent(false);
  }, [activeRubricId]);

  const { open, resolved } = useMemo(
    () => splitSubmissions(submissions, fiche?.openSubmission?.id ?? null),
    [submissions, fiche?.openSubmission?.id],
  );

  const pendingModules = useMemo(() => {
    const set = new Set<WorkspaceModuleId>();
    for (const change of open?.changes ?? []) {
      if (change.status === 'pending' && change.section) set.add(change.section as WorkspaceModuleId);
    }
    if (confirmed && !submissions.some((entry) => entry.id === confirmed.submissionId)) {
      for (const module of confirmed.modules) set.add(module);
    }
    return set;
  }, [open, confirmed, submissions]);

  const rejectedModules = useMemo(() => {
    const set = new Set<WorkspaceModuleId>();
    for (const change of resolved?.changes ?? []) {
      // Une correction RENVOYÉE n'est plus « à reprendre » : elle est repartie en
      // vérification, et le verrou « une seule vérification ouverte » interdirait
      // précisément le geste que « À reprendre » invite à faire.
      if (change.status === 'rejected' && change.section && !pendingModules.has(change.section as WorkspaceModuleId)) {
        set.add(change.section as WorkspaceModuleId);
      }
    }
    return set;
  }, [resolved, pendingModules]);

  /**
   * Acceptés par l'office mais pas encore RECOPIÉS sur la fiche. C'est la forme dominante
   * (5 rubriques sur 7 sont reportées à la main) et elle n'a aucun état au registre : sans
   * ce signal, la rubrique retombe sur la donnée publiée — l'ANCIENNE valeur — avec le
   * badge « Rempli », et le partenaire ressaisit.
   */
  // Le DERNIER envoi de chaque rubrique fait foi : envoyer ensuite d'autres rubriques ne doit
  // pas faire oublier qu'un tarif accepté attend toujours d'être recopié.
  const latest = useMemo(() => latestByModule(submissions), [submissions]);
  const approvedModules = useMemo(() => {
    const set = new Set<string>();
    for (const [module, change] of latest) {
      // `applied` = la machine a déjà réécrit la fiche : il n'y a rien à annoncer.
      if (change.status !== 'approved' || pendingModules.has(module as WorkspaceModuleId)) continue;
      const entry = storedSent?.[module];
      // Une recopie manuelle peut laisser la décision à « approved ».
      if (entry?.submissionId === change.submissionId && holdsSentValue(resource.modules, module, entry)) continue;
      set.add(module);
    }
    return set;
  }, [latest, pendingModules, resource.modules, storedSent]);

  const settledAt = !fiche?.openSubmission ? fiche?.lastResolved?.resolvedAt : null;
  useEffect(() => {
    // Refusée, reportée sur la fiche ou remplacée : la rubrique n'a plus rien à montrer.
    const snapshot = readPortalSent(userId, objectId);
    if (!snapshot) return;
    const obsolete = settledSentModules(snapshot, submissions, settledAt);
    if (obsolete.length) {
      dropPortalSent(userId, objectId, obsolete);
      setStoredSent(readPortalSent(userId, objectId));
    }
  }, [userId, objectId, submissions, settledAt]);

  const sentSnapshot = useMemo(() => matchingSentValues(storedSent, latest,
    confirmed && !submissions.some((entry) => entry.id === confirmed.submissionId) ? confirmed.submissionId : undefined),
    [storedSent, latest, confirmed, submissions]);

  /** La date de l'envoi qui porte la rubrique — jamais celle d'un envoi suivant. */
  const sentDates = useMemo(() => {
    const dates = new Map<string, string>();
    for (const [module, change] of latest) dates.set(module, change.submittedAt);
    for (const [module, entry] of Object.entries(sentSnapshot ?? {})) {
      // Envoi à l'instant, pas encore relu dans l'historique.
      if (entry?.submissionId && !submissions.some((submission) => submission.id === entry.submissionId)) {
        dates.set(module, entry.submittedAt);
      } else if (entry && !dates.has(module)) {
        dates.set(module, entry.submittedAt);
      }
    }
    return dates;
  }, [latest, sentSnapshot, submissions]);

  const rubrics = useMemo(
    () =>
      buildPortalRubrics({
        archetype,
        draft: editor.draft,
        baseline: editor.baseline,
        dirty: editor.dirtySections,
        masked: visibility.maskedModules,
        floor: visibility.floorModules,
        pendingModules,
        rejectedModules,
      }),
    [archetype, editor.draft, editor.baseline, editor.dirtySections, visibility, pendingModules, rejectedModules],
  );

  // Reuse the album's caller-scoped cache. Unknown/failed reads never promise writes.
  const photoRubric = rubrics.find(rubric => rubric.id === 'photos');
  const photoWorkspace = useQuery({
    queryKey: ['portal-photo-workspace', userId, objectId],
    queryFn: () => getPortalPhotoWorkspace(objectId),
    enabled: !activeRubricId && Boolean(photoRubric && photoRubric.state !== 'unavailable' && !photoRubric.readOnlyReason)
      && !editor.baseline.media.unavailableReason,
    refetchOnWindowFocus: true,
  });

  const rejections = useMemo<PortalRejection[]>(() => {
    const seen = new Set<string>();
    const list: PortalRejection[] = [];
    for (const change of resolved?.changes ?? []) {
      if (change.status !== 'rejected' || !change.section || seen.has(change.section)) continue;
      // Une correction DÉJÀ renvoyée n'est plus un retour à traiter : la laisser ici avec
      // son lien « Corriger » enverrait le partenaire refaire un geste que le verrou
      // « une seule vérification ouverte » refuse (PT409).
      if (pendingModules.has(change.section as WorkspaceModuleId)) continue;
      seen.add(change.section);
      const candidates = PORTAL_RUBRICS.filter((entry) => entry.module === change.section && entry.archetypes.includes(archetype));
      const rubric = candidates.find((entry) => entry.title === change.field) ?? candidates[0] ?? null;
      list.push({
        module: change.section,
        rubricId: rubric?.id ?? null,
        // Le libellé du registre d'abord : `field` porte désormais la projection lisible
        // du portail, mais un envoi ANCIEN peut encore porter le libellé de l'éditeur.
        title: change.field === candidates.map((entry) => entry.title).join(' · ') ? change.field : rubric?.title ?? change.field,
        note: change.reviewNote,
      });
    }
    return list;
  }, [resolved, archetype, pendingModules]);

  /**
   * Combien d'entrées d'historique CETTE page a poussées (0 ou 1, jamais plus).
   *
   * Enchaîner deux rubriques par la liste collante poussait une SECONDE entrée : « Retour à
   * la fiche » et le retour automatique après « Valider » ramenaient alors sur la rubrique
   * précédente, et il fallait appuyer deux fois. Une rubrique ouverte depuis une autre
   * REMPLACE donc l'entrée au lieu d'en ajouter une : l'historique tient au plus
   * `hub → rubrique`, et un seul `back()` revient toujours à la fiche.
   */
  const depthRef = useRef(0);

  /** Les rubriques dont le brouillon n'a pas été repris — nommées, pas tues. */
  const discardedRubrics = useMemo(
    () =>
      draft.discardedModules
        .map(
          (module) =>
            PORTAL_RUBRICS.filter((entry) => entry.module === module && entry.archetypes.includes(archetype))
              .map((entry) => entry.title).join(' · ') || null,
        )
        .filter((title): title is string => Boolean(title)),
    [draft.discardedModules, archetype],
  );

  const handleBackToHub = useCallback(() => {
    // `back()` défait l'unique entrée poussée par cette page. Sans elle — arrivée directe
    // sur `?rubrique=` par un lien partagé ou un signet — `back()` ferait SORTIR du site.
    if (depthRef.current > 0) {
      depthRef.current = 0;
      router.back();
      return;
    }
    router.push(hubHref, { scroll: false });
  }, [router, hubHref]);

  /**
   * Ouvrir une destination depuis la fiche. Le hub délègue ici pour que l'historique reste
   * la propriété d'un seul endroit.
   */
  const handleNavigate = useCallback(
    (href: string) => {
      if (href === hubHref) {
        handleBackToHub();
        return;
      }
      if (activeRubricId) {
        // Rubrique → rubrique : on REMPLACE, l'historique n'enfle pas.
        router.replace(href, { scroll: false });
        return;
      }
      router.push(href, { scroll: false });
      depthRef.current = 1;
    },
    [router, hubHref, activeRubricId, handleBackToHub],
  );

  const handleDiscard = useCallback(() => {
    for (const rubric of rubrics) {
      if (isPortalRubricSendable(rubric)) editor.resetModule(MODULE_KEY_MAP[rubric.module]);
    }
    // La copie EN MÉMOIRE des saisies non validées part aussi : « Effacer » dit « tout ».
    for (const rubric of rubrics) {
      if (formCache.get(rubric.id) !== undefined) formCache.delete(rubric.id);
    }
    draft.clear();
  }, [rubrics, editor, draft, formCache]);

  // Lu à l'ouverture de la fenêtre d'envoi seulement : un envoi réussi purge ces saisies.
  const unvalidated = sendOpen
    ? rubrics.filter((rubric) => rubric.state !== 'unavailable' && !rubric.readOnlyReason && formCache.get(rubric.id) !== undefined)
    : [];

  /** « Reprendre » : à la vraie fermeture de la fenêtre, le focus va au titre de la
   *  rubrique demandée au lieu de revenir au bouton d'envoi. */
  const resumeRubricRef = useRef<string | null>(null);
  const [focusRubric, setFocusRubric] = useState<string | null>(null);
  const handleSendCloseAutoFocus = useCallback((event: Event) => {
    if (!resumeRubricRef.current) return;
    event.preventDefault();
    setFocusRubric(resumeRubricRef.current);
    resumeRubricRef.current = null;
  }, []);
  // La navigation peut aboutir après la fermeture : on attend que la rubrique soit affichée.
  useEffect(() => {
    if (!focusRubric || focusRubric !== activeRubricId) return;
    document.getElementById('portal-rubric-title')?.focus();
    setFocusRubric(null);
  }, [focusRubric, activeRubricId]);

  const handleSent = useCallback(
    ({ submissionId, modules, memoryOnly }: { submissionId: string; modules: WorkspaceModuleId[]; memoryOnly?: PortalSentSnapshot }) => {
      setConfirmed({ submissionId, modules });
      // Sous 1024 px, l'en-tête de fiche — donc la carte « Merci ! » — est masqué en vue
      // rubrique : envoyer depuis un écran de rubrique ne changeait RIEN à l'écran, et le
      // focus tombait dans le vide sur un élément `display:none`. On revient à la fiche.
      if (activeRubricId) router.push(hubHref, { scroll: false });
      setJustSent(true);
      if (memoryOnly) {
        setStorageFailed(true);
        setStoredSent((previous) => ({ ...previous, ...memoryOnly }));
      } else {
        setStoredSent(readPortalSent(userId, objectId));
      }
      draft.clear();
      // L'accueil doit refléter tout de suite « Envoyé — en vérification », sans attendre
      // le rafraîchissement : le partenaire y revient souvent dans la seconde.
      queryClient.setQueryData<PortalFiche[]>(['portal-fiches'], (old) =>
        (old ?? []).map((entry) =>
          entry.id === objectId
            ? { ...entry, openSubmission: { id: submissionId, submittedAt: new Date().toISOString() } }
            : entry,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ['portal-fiches'] });
      // Par PRÉFIXE : la clé porte l'id de la fiche, l'invalidation couvre toutes les fiches.
      void queryClient.invalidateQueries({ queryKey: ['portal-submissions'] });
    },
    [userId, objectId, draft, queryClient, activeRubricId, router, hubHref],
  );

  const location = (resource.modules as unknown as { location?: { main?: Record<string, string> } }).location?.main ?? {};
  const address = [location.address1, [location.postcode, location.city].filter(Boolean).join(' ')]
    .filter((part) => part && part.trim())
    .join(', ');

  // useRubricForm fige ses valeurs initiales. Le monter après la reprise du brouillon,
  // y compris pour un lien direct vers une rubrique.
  if (!editor.isHydrated) return null;

  return (
    <>
      <PortalFicheHub
        fiche={{
          id: objectId,
          name: resource.name,
          typeLabel: portalTypeLabel(resource.type),
          locality: location.city ?? '',
          address,
          // Le téléphone PUBLIÉ, lu sur les modules du serveur : le brouillon local porte
          // ce qui n'est pas encore vérifié, et cette carte parle de ce qui est en ligne.
          publicPhone: readPublicContact(resource.modules.contacts as ObjectWorkspaceContactsModule, 'phone'),
          officeEmail: fiche?.officeEmail ?? null,
          officePhone: fiche?.officePhone ?? null,
          count: ficheCount,
          openSubmission: fiche?.openSubmission ?? (open ? { id: open.id, submittedAt: open.submittedAt } : null),
        }}
        archetype={archetype}
        rubrics={rubrics}
        activeRubricId={activeRubricId}
        editor={portalEditor}
        rejections={rejections}
        approvedModules={approvedModules}
        discardedRubrics={discardedRubrics}
        conflictModules={draft.discardedModules}
        refreshFailed={refreshFailed}
        storageFailed={storageFailed}
        formCache={formCache}
        media={resource.modules.media as ObjectWorkspaceMediaModule}
        photoWritesEnabled={photoWorkspace.data?.writesEnabled === true && !photoWorkspace.isError}
        note={draft.note}
        onNoteChange={draft.setNote}
        savedAt={draft.savedAt}
        draftDiscarded={draft.discarded}
        sentSnapshot={sentSnapshot}
        sentDates={sentDates}
        justSent={justSent}
        onSend={() => {
          resumeRubricRef.current = null;
          setFocusRubric(null);
          setSendOpen(true);
        }}
        onDiscard={handleDiscard}
        onBackToHub={handleBackToHub}
        onNavigate={handleNavigate}
      />
      <PortalSendModal
        open={sendOpen}
        onOpenChange={setSendOpen}
        objectId={objectId}
        userId={userId}
        archetype={archetype}
        editor={portalEditor}
        rubrics={rubrics}
        note={draft.note}
        onNoteChange={draft.setNote}
        onSent={handleSent}
        recoveryConflicts={draft.discardedModules}
        serverModules={resource.modules}
        unvalidated={unvalidated}
        onCloseAutoFocus={handleSendCloseAutoFocus}
        onOpenRubric={(id) => {
          resumeRubricRef.current = id;
          setSendOpen(false);
          if (id !== activeRubricId) handleNavigate(`${hubHref}?rubrique=${id}`);
        }}
      />
    </>
  );
}
