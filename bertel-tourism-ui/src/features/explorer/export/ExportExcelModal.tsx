'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CircleAlert, Download, ListChecks, TriangleAlert } from 'lucide-react';
import { Modal } from '../../../components/common/Modal';
import { FilterColumnGroup } from '../../../components/common/FilterColumnGroup';
import { useExplorerStore } from '../../../store/explorer-store';
import { useSessionStore } from '../../../store/session-store';
import { useExplorerExportStore } from '../../../store/explorer-export-store';
import {
  availableColumns, CLOSED_ACTOR_CAPS, EXPORT_GROUP_LABELS, EXPORT_PRESETS, presetColumnIds, purposeRequired,
  type ExportColumnDef, type ExportGroupId,
} from '../../../services/export/export-columns';
import { runSelectionXlsxExport } from '../../../services/export/export-workbook';
import { fetchActorExportCapabilities } from '../../../services/export/export-actor-contacts';
import { cn } from '@/lib/utils';
import { strictErrorMessage } from '../../../lib/strict-error-message';

/**
 * §208 — modale de l'export Excel de la sélection. L'offre de colonnes est
 * FILTRÉE par le niveau de session (jamais masquée-mais-active, §205) ; la
 * GARDE reste serveur (RLS + 16t). « Diffusion partenaire » est verrouillé et
 * recalculé du code à chaque sélection du préréglage. Une colonne à finalité
 * cochée ⇒ champ Finalité obligatoire + export journalisé (Lisez-moi porte
 * l'identifiant de journal).
 */
export function ExportExcelModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const selectedObjectIds = useExplorerStore((s) => s.selectedObjectIds);
  const langPrefs = useSessionStore((s) => s.langPrefs);
  // Sélection PAR CHAMP (jamais un littéral objet dans le sélecteur) : avec Zustand 5, un
  // sélecteur qui alloue un nouvel objet à chaque appel casse la détection de "tearing" de
  // useSyncExternalStore et boucle le rendu à l'infini (Maximum update depth exceeded,
  // constaté à l'exécution) — même piège que celui déjà évité ailleurs dans l'Exploreur
  // (SelectionBar/CapacityCriteria sélectionnent chaque champ séparément).
  const orgId = useSessionStore((s) => s.orgId);
  const canEditObjects = useSessionStore((s) => s.canEditObjects);
  const role = useSessionStore((s) => s.role);
  const session = useMemo(() => ({ orgId, canEditObjects, role }), [orgId, canEditObjects, role]);
  const { presetId, columnIds, applyPreset, toggleColumn } = useExplorerExportStore();

  const [purpose, setPurpose] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [caps, setCaps] = useState(CLOSED_ACTOR_CAPS);
  const abortRef = useRef<AbortController | null>(null);
  // Bilan d'un fichier incomplet : reste affiché jusqu'à fermeture. `traced` fige le
  // choix de colonnes de CET export.
  const [report, setReport] = useState<{ exported: number; requested: number; traced: boolean } | null>(null);
  const reportRef = useRef<HTMLDivElement>(null);
  // Contrôle guidé déplié sous le bilan (aucune requête, aucune relance).
  const [checking, setChecking] = useState(false);
  const guideRef = useRef<HTMLDivElement>(null);
  const checkButtonRef = useRef<HTMLButtonElement>(null);
  // Identité de l'ouverture en cours (null : fermée ou démontée). Un export ne pilote
  // la fenêtre que si l'ouverture qui l'a lancé est toujours celle-ci.
  const openingRef = useRef<object | null>(null);
  useLayoutEffect(() => {
    openingRef.current = open ? {} : null;
    return () => { openingRef.current = null; };
  }, [open]);
  // Ajusté pendant le rendu (pas dans un effet) : aucun ancien bilan visible à la
  // réouverture, et le contenu ne change pas pendant la fermeture.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setReport(null);
      setChecking(false);
    }
  }
  // Le bouton « Télécharger » disparaît : le focus va sur le bilan, sans action au clavier.
  useEffect(() => {
    if (report) reportRef.current?.focus();
  }, [report]);
  useEffect(() => {
    if (checking) guideRef.current?.focus();
  }, [checking]);
  const missing = report ? report.requested - report.exported : 0;

  // R2 — préflight serveur à l'ouverture : l'offre de colonnes acteur suit la
  // consultation RÉELLE de la sélection (mêmes prédicats que les gates). Échec
  // ⇒ fermé. Le RPC plafonne à 500 ids : `fetchActorExportCapabilities` DÉCOUPE
  // (même constante que l'export) et réduit par OR — sans quoi un « tout
  // sélectionner » sur le corpus publié faisait lever BATCH_TOO_LARGE et retirait
  // les colonnes acteur en silence (revue 3e vague).
  // Garde anti-course : `stale` est passé AU DÉCOUPAGE, pas seulement testé à
  // l'arrivée — avec plusieurs lots, « périmé » signifie « TOUT lot d'une
  // sélection remplacée » : dès la bascule, aucun lot supplémentaire n'est posé
  // et aucun verdict, même partiel, n'est appliqué.
  useEffect(() => {
    if (!open || selectedObjectIds.length === 0) {
      setCaps(CLOSED_ACTOR_CAPS);
      return;
    }
    let stale = false;
    setCaps(CLOSED_ACTOR_CAPS);
    fetchActorExportCapabilities(selectedObjectIds, { isStale: () => stale })
      .then((result) => { if (!stale) setCaps(result); })
      .catch(() => { if (!stale) setCaps(CLOSED_ACTOR_CAPS); });
    return () => { stale = true; };
  }, [open, selectedObjectIds]);

  // Finding 1 (revue tâche 10) — la finalité est une justification PAR EXPORT,
  // inscrite au journal serveur (16t) : le composant reste MONTÉ entre deux
  // ouvertures (Modal possède son propre cycle de présence), donc sans ce reset
  // un texte tapé pour un export survivrait, pré-rempli et déjà valide, à la
  // réouverture suivante — journalisant une justification périmée contre une
  // toute autre sélection de fiches. Toute ouverture repart d'une finalité vide.
  useEffect(() => {
    if (open) setPurpose('');
  }, [open]);

  // R2.1 — `caps` est passé À availableColumns (il OUVRE les clearances acteur),
  // il ne filtre pas une liste déjà amputée par la session.
  const offered = useMemo(() => availableColumns(session, caps), [session, caps]);
  const locked = presetId === 'diffusion';
  // Verrouillé ⇒ on ignore l'état persisté et on recalcule (jamais restauré du localStorage).
  // Mémoïsé : sans lui la référence change à CHAQUE rendu (donc à chaque frappe dans
  // Finalité, qui ne touche à rien ici) et invalide `groupsContent` ci-dessous en pure perte.
  const effectiveIds = useMemo(
    () => (locked ? presetColumnIds('diffusion', session, caps) : columnIds.filter((id) => offered.some((c) => c.id === id))),
    [locked, session, caps, columnIds, offered],
  );
  const needsPurpose = purposeRequired(effectiveIds);
  const exporting = progress !== null;
  // R1 : 5 caractères minimum — le serveur revalide (REASON_REQUIRED), la modale n'est que l'ergonomie.
  const canDownload = effectiveIds.length > 0 && !exporting && (!needsPurpose || purpose.trim().length >= 5);

  const byGroup = useMemo(() => {
    const map = new Map<ExportGroupId, ExportColumnDef[]>();
    for (const col of offered) {
      map.set(col.group, [...(map.get(col.group) ?? []), col]);
    }
    return map;
  }, [offered]);

  // Perf (tâche 11b) — 121 colonnes possibles réparties sur 14 groupes : mesuré à
  // ~35 ms de reconciliation React PAR rendu (React Profiler, corpus complet acteur
  // ouvert). Sans ce cache, chaque frappe dans Finalité (état purement local, plus
  // bas) réexécute ce map et force React à re-diffier les ~120 lignes de case à
  // cocher alors qu'AUCUNE de leurs données (byGroup/effectiveIds/locked/toggleColumn)
  // n'a changé. Mémoïser l'ARBRE RENDU (pas seulement les données sources) permet à
  // React de bail out sur ce sous-arbre par égalité référentielle des éléments —
  // même mécanisme que « passer des enfants déjà rendus » (aucun changement de
  // logique R2.1/R2 : `offered`/`effectiveIds` restent calculés exactement comme
  // avant, seule la RESTITUTION est mise en cache).
  const groupsContent = useMemo(() => {
    if (byGroup.size === 0) return null;
    return [...byGroup.entries()].map(([groupId, cols]) => {
      const checkedCount = cols.filter((c) => effectiveIds.includes(c.id)).length;
      return (
        <FilterColumnGroup
          key={groupId}
          label={EXPORT_GROUP_LABELS[groupId]}
          count={checkedCount || undefined}
          collapsible
          // R2.1 — le groupe 'acteur' n'existe dans byGroup QUE lorsque le préflight vient
          // d'OUVRIR une clearance (il est absent tant que caps est fermé) : à son premier
          // montage checkedCount vaut toujours 0 (aucune colonne acteur n'est jamais
          // pré-cochée par un préréglage). Le laisser sous checkedCount>0 le monterait
          // replié en permanence — l'offre que le préflight vient d'ouvrir resterait
          // cachée derrière un disclosure que rien n'invite à ouvrir. Le préflight doit
          // pouvoir OUVRIR l'offre, pas seulement l'annoncer sous un repli.
          defaultOpen={checkedCount > 0 || groupId === 'acteur'}
        >
          <div className="export-modal__columns">
            {cols.map((col) => (
              <label key={col.id} className={cn('export-modal__column', locked && 'is-locked')}>
                <input type="checkbox" checked={effectiveIds.includes(col.id)} disabled={locked} onChange={() => toggleColumn(col.id)} />
                {col.label}
                {col.requiresPurpose ? <span aria-hidden="true" className="export-modal__trace-badge">tracé</span> : null}
              </label>
            ))}
          </div>
        </FilterColumnGroup>
      );
    });
  }, [byGroup, effectiveIds, locked, toggleColumn]);

  async function handleDownload() {
    if (!canDownload) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const opening = openingRef.current;
    setProgress({ done: 0, total: selectedObjectIds.length });
    try {
      const { exported, requested } = await runSelectionXlsxExport({
        ids: selectedObjectIds,
        columnIds: effectiveIds,
        langPrefs,
        purpose: needsPurpose ? purpose.trim() : '',
        onProgress: (done, total) => setProgress({ done, total }),
        signal: controller.signal,
      });
      const sameOpening = opening !== null && openingRef.current === opening;
      if (exported === requested) {
        toast.success(`Export terminé — ${exported} fiche${exported > 1 ? 's' : ''} sur ${requested}.`);
        if (sameOpening) onOpenChange(false);
      } else if (sameOpening) {
        setReport({ exported, requested, traced: needsPurpose });
      } else {
        // Ouverture d'origine quittée : avertir sans toucher à la fenêtre ni au focus.
        toast.warning(
          `Fichier incomplet — ${exported} fiche${exported > 1 ? 's écrites' : ' écrite'} sur ${requested} après dédoublonnage. À vérifier avant diffusion.`,
          { duration: Infinity, closeButton: true },
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        toast.error(strictErrorMessage(error, "L'export a échoué."));
      }
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  }

  function handleCancel() {
    abortRef.current?.abort();
  }

  return (
    <Modal open={open} title={report ? 'Fichier incomplet' : 'Exporter en Excel'} onOpenChange={onOpenChange} size="wide" className={cn('export-modal', report && 'export-modal--report')}
      footer={report ? (
        // Aucune relance ici : un export tracé ne se rejoue que sur demande explicite.
        // Les `key` évitent que React réutilise les boutons de la configuration.
        <>
          <button key="report-close" type="button" className="ghost-button" onClick={() => onOpenChange(false)}>Fermer</button>
          <button key="report-check" ref={checkButtonRef} type="button" className="primary-button"
            aria-expanded={checking} aria-controls={checking ? 'export-report-guide' : undefined}
            onClick={() => setChecking((value) => !value)}>
            <ListChecks className="flex-none" size={18} aria-hidden /> Vérifier la sélection
          </button>
        </>
      ) : (
        <>
          <span className="export-modal__summary">
            {exporting
              ? `Chargement ${progress.done}/${progress.total}…`
              : effectiveIds.length === 0
                // Finding 2 (revue tâche 10) — une sélection stockée peut devenir entièrement
                // invisible après une bascule de clearance (le garde-fou « jamais 0 colonne »
                // du store porte sur les ids STOCKÉS, pas sur ceux réellement OFFERTS pour la
                // session/caps courants) : le bouton se désactive sans qu'aucun groupe ne
                // s'affiche pour l'expliquer. Dire la raison plutôt que de bloquer en silence.
                ? 'Aucune colonne disponible pour cette sélection — choisissez un préréglage.'
                : `${effectiveIds.length} colonne${effectiveIds.length > 1 ? 's' : ''} · ${selectedObjectIds.length} ligne${selectedObjectIds.length > 1 ? 's' : ''}`}
          </span>
          {exporting ? (
            <button type="button" className="ghost-button" onClick={handleCancel}>Annuler l'export</button>
          ) : (
            <button type="button" className="ghost-button" onClick={() => onOpenChange(false)}>Annuler</button>
          )}
          <button type="button" className="primary-button" disabled={!canDownload} onClick={() => void handleDownload()}>
            <Download size={14} aria-hidden /> Télécharger .xlsx
          </button>
        </>
      )}
    >
      {report ? (
        <div ref={reportRef} tabIndex={-1} role="group" aria-label="Bilan de l'export" className="export-modal__report">
          <div className="export-modal__score">
            <div className="export-modal__score-head">
              <strong className="export-modal__count">{report.exported} / {report.requested}</strong>
              <span className="export-modal__missing">
                <CircleAlert size={18} aria-hidden /> {missing} absente{missing > 1 ? 's' : ''}
              </span>
            </div>
            <p>Fiches écrites sur les fiches demandées après dédoublonnage.</p>
          </div>
          <div className="export-modal__warning">
            <TriangleAlert size={20} aria-hidden />
            <div>
              <h4>À vérifier avant diffusion</h4>
              <p>
                {missing > 1
                  ? `${missing} fiches manquent au fichier. Le bilan ne permet pas de les identifier.`
                  : "1 fiche manque au fichier. Le bilan ne permet pas de l'identifier."}
              </p>
            </div>
          </div>
          <div className="export-modal__explain">
            <h4>Colonnes du fichier</h4>
            <p>
              {report.traced
                ? 'Pour les colonnes à accès tracé, la feuille «\u00A0Lisez-moi\u00A0» peut indiquer le nombre d’autorisations et de refus d’accès aux données d’acteur. Ces données peuvent manquer sur une fiche présente. Le bilan ci-dessus compte uniquement les fiches.'
                : "Aucune colonne de coordonnées à accès tracé n'a été choisie. Le choix des colonnes ne retire aucune fiche."}
            </p>
          </div>
          {checking ? (
            <div ref={guideRef} id="export-report-guide" tabIndex={-1} role="region" aria-label="Contrôle de la sélection" className="export-modal__guide">
              <h4>Contrôle de la sélection</h4>
              <ol>
                <li>Notez ce bilan : {report.exported} / {report.requested}. Il disparaît à la fermeture.</li>
                <li>Ouvrez le fichier Excel, feuille «&nbsp;Fiches&nbsp;».</li>
                <li>Fermez cette fenêtre, puis comparez le fichier avec la sélection dans l'Explorateur.</li>
              </ol>
              <button type="button" className="ghost-button" onClick={() => { setChecking(false); checkButtonRef.current?.focus(); }}>
                Revenir au bilan
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
      <p className="export-modal__intro">
        {selectedObjectIds.length} fiche{selectedObjectIds.length > 1 ? 's' : ''} sélectionnée{selectedObjectIds.length > 1 ? 's' : ''} — une ligne par fiche, valeurs en clair.
      </p>

      <div className="export-modal__presets" role="group" aria-label="Partir d'un modèle">
        {EXPORT_PRESETS.map((preset) => (
          <button key={preset.id} type="button"
            aria-pressed={presetId === preset.id}
            className={cn('ghost-button export-modal__preset', presetId === preset.id && 'is-active')}
            onClick={() => applyPreset(preset.id, session, caps)}
          >
            {preset.label}{preset.locked ? <span aria-hidden="true"> 🔒</span> : null}
          </button>
        ))}
      </div>

      {groupsContent}

      {needsPurpose ? (
        <div className="export-modal__notice">
          <label className="field-block export-modal__purpose" htmlFor="export-purpose">
            Finalité de l'export (obligatoire — inscrite au journal)
            <textarea id="export-purpose" rows={2} value={purpose} onChange={(e) => setPurpose(e.target.value)}
              className="textarea"
              placeholder="Campagne relance adhésions 2026" />
          </label>
          <p className="pref__hint">
            Colonnes réservées à votre organisation — cet export de coordonnées est tracé (qui, quand, quelles fiches).
          </p>
        </div>
      ) : null}
        </>
      )}
    </Modal>
  );
}
