import { useState } from 'react';
import { ChipMultiSelect, Field, Fs, Select, StatCard } from '../primitives';
import type { SectionProps } from './section-types';
import { usePrinting } from '../primitives/usePrinting';
import type { ObjectWorkspaceDistinctionItem } from '../../../services/object-workspace-parser';
import { AdaptedDescriptionField } from '../widgets/AdaptedDescriptionField';
import { canEditVisitorInformation } from '../section-applicability';
import { ModuleUnavailableNotice } from './blocks/block-notes';
import { isQuietNaturalSiteSection } from '../editor-completion';

/**
 * Canonical disability-type set for LBL_TOURISME_HANDICAP / `object_classification` sub-values.
 * Codes are the English metadata.disability_type values stored in the DB; labels are display-only.
 * Also used to drive the 4 collapsible equipment panels below.
 */
const DISABILITY_TYPES = [
  { code: 'motor', label: 'Moteur' },
  { code: 'hearing', label: 'Auditif' },
  { code: 'visual', label: 'Visuel' },
  { code: 'cognitive', label: 'Mental' },
];

export function SectionAccessibility({ editor, permissions, archetype, folded, typeCode }: SectionProps) {
  const distinctions = editor.draft.distinctions;
  const visitorInformation = editor.draft.visitorInformation;
  const wheelchairAnswer = visitorInformation?.wheelchairAccess;
  const wheelchairConflict = wheelchairAnswer === 'unavailable' && visitorInformation?.wheelchairConflict;
  const characteristics = editor.draft.characteristics;
  const descriptions = editor.draft.descriptions;
  const objectScope = descriptions.object;
  // description_adapted is a CANONICAL object_description column: mirror §04's gate
  // (the saver skips the canonical leg without it). canDirectWrite fallback keeps
  // legacy permission shapes (and the allowAll test proxy) editable.
  const canEditAdapted =
    permissions.descriptions?.canEditCanonical
    ?? permissions.descriptions?.canDirectWrite
    ?? false;

  // Accessibility amenity family — identified by its familyCode (set in seeds / ref_amenity_family).
  // Each option carries a `disabilityTypes` array so we can group by panel.
  const accessibilityFamily = characteristics.amenityGroups.find((g) => g.familyCode === 'accessibility');
  const accessibilityOptions = accessibilityFamily?.options ?? [];

  // Counts for the summary pill
  const selectedAccessibilityCount = accessibilityOptions.filter((o) =>
    characteristics.selectedAmenityCodes.includes(o.code),
  ).length;

  // Track which disability-type panels are expanded (default: expand those with a selection)
  const printing = usePrinting();
  const [expandedPanels, setExpandedPanels] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      DISABILITY_TYPES.map(({ code }) => [
        code,
        accessibilityOptions.some(
          (o) => o.disabilityTypes.includes(code) && characteristics.selectedAmenityCodes.includes(o.code),
        ),
      ]),
    ),
  );

  function togglePanel(code: string) {
    setExpandedPanels((prev) => ({ ...prev, [code]: !prev[code] }));
  }

  function updateLabel(item: ObjectWorkspaceDistinctionItem, patch: Partial<ObjectWorkspaceDistinctionItem>) {
    editor.replaceModule('distinctions', {
      ...distinctions,
      accessibilityLabels: distinctions.accessibilityLabels.map((candidate) =>
        candidate === item ? { ...candidate, ...patch } : candidate,
      ),
    });
  }

  // ── Stat header values (mirroring §11 SectionSustainability KPI row) ─────────
  // "Label T&H": whether at least one accessibility label is held.
  const hasAccessibilityLabel = distinctions.accessibilityLabels.length > 0;
  // "Équipements accessibles": count of accessibility-family amenity codes currently selected.
  const accessibleEquipmentCount = accessibilityOptions.filter((o) =>
    characteristics.selectedAmenityCodes.includes(o.code),
  ).length;
  // "Couverture": union of disability types covered across all held accessibility labels.
  const coveredDisabilityTypes = Array.from(
    new Set(distinctions.accessibilityLabels.flatMap((item) => item.disabilityTypesCovered)),
  );
  const coverageLabel =
    coveredDisabilityTypes.length > 0
      ? coveredDisabilityTypes
          .map((code) => DISABILITY_TYPES.find((dt) => dt.code === code)?.label ?? code)
          .join(', ')
      : '—';

  return (
    <Fs
      num="09"
      title={archetype === 'ITI' ? 'Accessibilité du parcours' : 'Accessibilité'}
      sub={archetype === 'ITI' ? 'Conditions de cheminement, équipements adaptés et informations par handicap' : 'Équipements PMR, label Tourisme & Handicap, texte adapté multilingue'}
      folded={folded}
      pill={typeCode === 'PNA' && !wheelchairAnswer && selectedAccessibilityCount === 0 ? undefined : {
        tone: wheelchairConflict ? 'warn' : wheelchairAnswer || selectedAccessibilityCount > 0 ? 'ok' : 'warn',
        label: wheelchairConflict ? 'À vérifier'
          : wheelchairAnswer === 'unavailable' ? 'Fauteuil : accès non possible'
          : wheelchairAnswer === 'accessible' ? 'Fauteuil : accès possible'
          : accessibilityOptions.length > 0
            ? `${selectedAccessibilityCount} / ${accessibilityOptions.length} équip.`
            : 'Équipements PMR',
      }}
    >
      {visitorInformation && !visitorInformation.unavailableReason && (
        <Field
          label="Accès en fauteuil roulant"
          hint="Renseignez le résultat si les conditions d’accès ont été vérifiées."
          error={wheelchairConflict ? 'Cette réponse contredit une information d’accessibilité déjà renseignée.' : undefined}
        >
          <Select
            value={wheelchairAnswer ?? ''}
            disabled={!canEditVisitorInformation(permissions)}
            options={[
              { v: '', l: 'Inconnu' },
              { v: 'accessible', l: 'Accessible, vérifié' },
              { v: 'unavailable', l: 'Non accessible, vérifié' },
            ]}
            onChange={(value) => editor.replaceModule('visitorInformation', {
              ...visitorInformation,
              wheelchairAccess: value === 'accessible' || value === 'unavailable' ? value : null,
            })}
          />
        </Field>
      )}
      {/* ── KPI stat row — mirrors §11 SectionSustainability pattern ─────────────── */}
      {!isQuietNaturalSiteSection('09', editor.draft, typeCode) && <div className="sust-kpi">
        <StatCard label="Label T&H" value={hasAccessibilityLabel ? '✓' : '✗'} />
        <StatCard label="Équipements accessibles" value={String(accessibleEquipmentCount)} suffix={`/ ${accessibilityOptions.length}`} />
        <StatCard label="Couverture" value={coverageLabel} />
      </div>}

      <Field
        label="Description adaptée"
        hint="Texte alternatif détaillé — utilisé par Acceslibre et lecteurs d'écran. Multilingue."
      >
        <AdaptedDescriptionField
          editor={editor}
          descriptions={descriptions}
          objectScope={objectScope}
          canEdit={canEditAdapted}
        />
      </Field>

      {/* ── Tourisme & Handicap label block ───────────────────────────────────── */}
      {/* The scheme is LBL_TOURISME_HANDICAP (selection='single'); the main value is
          `granted`; sub-values carry metadata.disability_type (motor/hearing/visual/cognitive).
          We never expose a free-text valueLabel input — the label name is fixed by the scheme. */}
      {/* The T&H label is now held/added in §08 Classifications (§71 F) — no opt-in toggle here.
          Held ⇒ per-disability-type coverage chips; not held ⇒ block hidden (add it in §08);
          degraded ⇒ surface the unavailable reason. */}
      {distinctions.unavailableReason ? (
        <>
          <div className="chip-group__label" style={{ marginTop: 0 }}>Label Tourisme &amp; Handicap</div>
          <ModuleUnavailableNotice reason={distinctions.unavailableReason} />
        </>
      ) : distinctions.accessibilityLabels.length > 0 ? (
        <>
          <div className="chip-group__label" style={{ marginTop: 0 }}>Label Tourisme &amp; Handicap</div>
          {distinctions.accessibilityLabels.map((item) => (
          <div key={`${item.schemeCode}-${item.valueCode}`} style={{ marginBottom: 12 }}>
            {/* Disability-type multiselect: chips over the 4 canonical types */}
            <div className="chip-group__label" style={{ marginTop: 6, marginBottom: 4, fontSize: '0.78rem', color: 'var(--text-2, #666)' }}>
              Types de handicap couverts
            </div>
            <ChipMultiSelect
              options={DISABILITY_TYPES}
              selected={item.disabilityTypesCovered}
              onToggle={(code) =>
                updateLabel(item, {
                  disabilityTypesCovered: item.disabilityTypesCovered.includes(code)
                    ? item.disabilityTypesCovered.filter((c) => c !== code)
                    : [...item.disabilityTypesCovered, code],
                })
              }
            />

            {/* Status, award date, expiry */}
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Select
                aria-label="Statut du label Tourisme et Handicap"
                value={item.status || 'granted'}
                options={[
                  { v: 'granted', l: 'Obtenu' },
                  { v: 'requested', l: 'Demandé' },
                  { v: 'expired', l: 'Expiré' },
                ]}
                onChange={(status) => updateLabel(item, { status })}
              />
            </div>
          </div>
          ))}
        </>
      ) : null}

      {/* ── Accessible equipment panels — one collapsible panel per disability type ── */}
      {/* Each panel contains a ChipMultiSelect over the accessibility-family amenities
          that declare the matching disabilityTypes code. Selecting writes to
          characteristics.selectedAmenityCodes (→ object_amenity).
          Panel header names ("Équipements moteur" etc.) are distinct from the bare
          disability-type chip names in the T&H label block above, avoiding getByRole collisions. */}
      {DISABILITY_TYPES.map((dt, index) => {
        const panelOptions = accessibilityOptions.filter((o) => o.disabilityTypes.includes(dt.code));
        const panelSelected = panelOptions.filter((o) =>
          characteristics.selectedAmenityCodes.includes(o.code),
        ).length;
        const isOpen = printing || (expandedPanels[dt.code] ?? false);
        const panelId = `acc-panel-${dt.code}`;

        return (
          <div key={dt.code} className={`sust-cat${isOpen ? ' is-open' : ''}`}>
            <button
              type="button"
              className="sust-cat__head"
              onClick={() => togglePanel(dt.code)}
              aria-expanded={isOpen}
              aria-controls={panelId}
            >
              <span className="fs__num sust-cat__num">{(index + 1).toString().padStart(2, '0')}</span>
              <span className="sust-cat__title">
                <strong>Équipements {dt.label.toLowerCase()}</strong>
              </span>
              <span className="pill-mini sust-cat__count">
                {panelSelected} / {panelOptions.length}
              </span>
              <span className="sust-cat__chev" aria-hidden>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </span>
            </button>
            {isOpen ? (
              <div id={panelId} className="sust-cat__body">
                <ChipMultiSelect
                  options={panelOptions}
                  selected={characteristics.selectedAmenityCodes}
                  onToggle={(code) =>
                    editor.replaceModule('characteristics', {
                      ...characteristics,
                      selectedAmenityCodes: characteristics.selectedAmenityCodes.includes(code)
                        ? characteristics.selectedAmenityCodes.filter((c) => c !== code)
                        : [...characteristics.selectedAmenityCodes, code],
                    })
                  }
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </Fs>
  );
}
