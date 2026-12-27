import { useState } from 'react';
import { usePrinting } from '../primitives/usePrinting';
import { Pencil, Trash2 } from 'lucide-react';
import { Chip, Field, Fs, Input, Readout } from '../primitives';
import { LegalDocumentEditModal } from '../widgets/LegalDocumentEditModal';
import { ObjectDocumentLink } from '../../../components/common/ObjectDocumentLink';
import type { SectionProps } from './section-types';
import { LEGAL_SUMMARY_UNAVAILABLE, workspaceSaveBlockedReason } from '../../../services/object-workspace-safety';
import {
  normalizeInseeDigits,
  type ObjectWorkspaceLegalRecord,
} from '../../../services/object-workspace-parser';
import {
  buildNewDocumentRecord,
  computeLegalExpiryFlag,
  findLapsedDocument,
  formatLegalValidity,
  hasExpiredRequiredDocument,
  hasExpiringRequiredDocument,
  isIdentityLegalType,
  readLegalReference,
  readLegalScalar,
  upsertLegalScalar,
  upsertSiretWithDerivedSiren,
  type LegalExpiryTone,
} from './legal-edit';

/**
 * Section 18 — "Juridique" (renommée depuis « Fournisseur / Prestataire »).
 *
 * Édite l'identité juridique de l'OBJET via le module `legal` (object_legal), ENREGISTRABLE
 * (`saveObjectWorkspaceLegal` réconcilie les lignes sous la policy `owner_write_legal`). Deux
 * familles de lignes :
 *  - Identité (SIRET, SIREN, raison sociale, n° TVA, n° taxe de séjour pour HEB) : champs plats,
 *    valeur scalaire, sans expiration.
 *  - Documents légaux (licences, assurances, certificats…) : affichage compact + modale d'édition
 *    (type, référence, validité, statut, note et un JUSTIFICATIF uploadé — `document_id` →
 *    ref_document via /api/document/upload, comme la §08). Un document OBLIGATOIRE (type
 *    `ref_legal_type.is_required`) expiré porte un drapeau rouge et bascule la pastille d'en-tête.
 *
 * Forme juridique / code NAF NE sont PAS surfacés : aucun `ref_legal_type` ne les porte (un champ
 * éditable serait un write-trap). « Obligatoire » est en lecture seule (dérivé du type, pas de
 * colonne par ligne) — décision PO 2026-06-17.
 */

const LEGAL_DOC_COLS = '1.5fr 1fr 1.3fr 130px auto';

/** Map an expiry flag tone to its `class-status` modifier (the design uses `--red` for expired). */
const FLAG_TONE_CLASS: Record<LegalExpiryTone, string> = { ok: 'ok', warn: 'warn', expired: 'red' };

function docListHeader(showActions: boolean) {
  const labels = ['Document', 'Référence', 'Validité', 'État', showActions ? '' : ''];
  return (
    <div
      className="rep-table__head"
      style={{
        display: 'grid',
        gridTemplateColumns: LEGAL_DOC_COLS,
        gap: 8,
        padding: '6px 12px',
        fontSize: 12,
        fontWeight: 700,
        color: 'var(--ink-4)',
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
      }}
    >
      {labels.map((label, index) => (
        <span key={label || `col-${index}`}>{label}</span>
      ))}
    </div>
  );
}

export function SectionLegal({ editor, permissions, archetype, folded }: SectionProps) {
  const legal = editor.draft.legal;
  const access = permissions.legal;
  const blockedReason = workspaceSaveBlockedReason('legal', legal);
  const canWrite = Boolean(access?.canDirectWrite) && !blockedReason;
  const summaryUnavailable = legal.unavailableReason === LEGAL_SUMMARY_UNAVAILABLE;
  const isAccommodation = archetype === 'HEB';
  const isItinerary = archetype === 'ITI';
  const today = new Date().toISOString().slice(0, 10);

  const siret = readLegalScalar(legal.records, 'siret');
  const documentEntries = legal.records
    .map((record, index) => ({ record, index }))
    .filter((entry) => !isIdentityLegalType(entry.record.typeCode));
  const documentTypeOptions = legal.typeOptions.filter((option) => !isIdentityLegalType(option.code));
  // ref_legal_type.is_public : ce qui n'est pas public reste à l'écran, hors de l'export papier.
  const isReserved = (typeCode: string) =>
    legal.records.some((record) => record.typeCode.toLowerCase() === typeCode && !record.isPublic);
  const noPublicDocument = !documentEntries.some((entry) => entry.record.isPublic);

  // 'add' opens a blank modal; a number opens the modal on legal.records[index].
  const [docModal, setDocModal] = useState<'add' | number | null>(null);

  function setScalar(typeCode: string, value: string) {
    editor.replaceModule('legal', upsertLegalScalar(legal, typeCode, value));
  }

  function commitRecordAt(index: number, record: ObjectWorkspaceLegalRecord) {
    editor.replaceModule('legal', {
      ...legal,
      records: legal.records.map((current, position) => (position === index ? record : current)),
    });
  }

  function removeRecordAt(index: number) {
    editor.replaceModule('legal', {
      ...legal,
      records: legal.records.filter((_, position) => position !== index),
    });
  }

  function addRecord(record: ObjectWorkspaceLegalRecord) {
    editor.replaceModule('legal', { ...legal, records: [...legal.records, record] });
  }

  /** Fresh draft for the "add" modal: pick the first unused document type (else the first one). */
  function buildAddDraft(): ObjectWorkspaceLegalRecord | null {
    const used = new Set(legal.records.map((record) => record.typeCode.toLowerCase()));
    const option = documentTypeOptions.find((item) => !used.has(item.code.toLowerCase())) ?? documentTypeOptions[0];
    return option ? buildNewDocumentRecord(option) : null;
  }

  // La pastille d'en-tête dit aussi un fait : sur papier elle ne part que des pièces publiques.
  const printing = usePrinting();
  const headerRecords = printing ? legal.records.filter((record) => record.isPublic) : legal.records;
  const headerDocumentCount = printing ? documentEntries.filter((entry) => entry.record.isPublic).length : documentEntries.length;
  const requiredExpired = hasExpiredRequiredDocument(headerRecords, today);
  const requiredExpiring = hasExpiringRequiredDocument(headerRecords, today);
  const lapsed = findLapsedDocument(headerRecords, today);
  const pill = requiredExpired
    ? { tone: 'req' as const, label: 'Document obligatoire expiré' }
    : lapsed
      ? { tone: 'warn' as const, label: `Document ${lapsed.label.toLowerCase()}` }
      : requiredExpiring
      ? { tone: 'warn' as const, label: 'Document obligatoire à renouveler' }
      : isItinerary
        ? { tone: 'ok' as const, label: `${headerDocumentCount} document(s)` }
        : siret
        ? { tone: 'ok' as const, label: 'SIRET renseigné' }
        : { tone: 'warn' as const, label: 'SIRET manquant' };

  return (
    <Fs
      num="18"
      title={isItinerary ? 'Réglementation & documents' : 'Juridique'}
      sub={isItinerary ? 'Autorisations, arrêtés et documents relatifs au parcours' : "Identité juridique de l'établissement (SIRET/SIREN, raison sociale) et documents légaux"}
      folded={folded}
      pill={pill}
    >
      {(!canWrite || summaryUnavailable) && (
        <p
          style={{
            fontSize: 12,
            color: 'var(--ink-4)',
            margin: '0 0 12px',
            padding: '8px 12px',
            borderRadius: 'var(--r-md)',
            background: 'var(--bg-tint)',
            border: '1px solid var(--line-soft)',
          }}
        >
          {canWrite ? 'Résumé de conformité indisponible. Les données juridiques restent modifiables.' : <>
            <strong style={{ color: 'var(--ink-3)' }}>Lecture seule.</strong>{' '}
            {access?.disabledReason ?? blockedReason ?? "Vous n'avez pas le droit de modifier la conformité juridique."}
          </>}
        </p>
      )}

      {!isItinerary && <>
      <div className="chip-group__label" style={{ marginTop: 0 }}>Identité de la personne morale</div>
      {canWrite ? (
        <>
          <div className="grid-2">
            <Field label="SIRET" internal={isReserved('siret')} hint="14 chiffres = SIREN (9) + NIC (5). Le SIREN se remplit automatiquement.">
              <Input
                value={siret}
                placeholder="12345678900012"
                mono
                aria-label="SIRET"
                onChange={(value) => editor.replaceModule('legal', upsertSiretWithDerivedSiren(legal, value))}
              />
            </Field>
            <Field label="SIREN" internal={isReserved('siren')} hint="9 chiffres — renseigné automatiquement depuis le SIRET, modifiable.">
              <Input
                value={readLegalScalar(legal.records, 'siren')}
                placeholder="123456789"
                mono
                aria-label="SIREN"
                onChange={(value) => setScalar('siren', normalizeInseeDigits(value).slice(0, 9))}
              />
            </Field>
          </div>
          <div className="grid-2" style={{ marginTop: 10 }}>
            <Field label="Raison sociale" internal={isReserved('raison_sociale')}>
              <Input
                value={readLegalScalar(legal.records, 'raison_sociale')}
                placeholder="Dénomination de l'exploitant"
                aria-label="Raison sociale"
                onChange={(value) => setScalar('raison_sociale', value)}
              />
            </Field>
            <Field label="Numéro de TVA" internal={isReserved('vat_number')}>
              <Input
                value={readLegalScalar(legal.records, 'vat_number')}
                placeholder="FR00123456789"
                mono
                aria-label="Numéro de TVA"
                onChange={(value) => setScalar('vat_number', value)}
              />
            </Field>
          </div>
          {isAccommodation && (
            <div className="grid-2" style={{ marginTop: 10 }}>
              <Field label="N° de taxe de séjour" internal={isReserved('tourist_tax')} hint="Numéro d'enregistrement ou d'autorisation de collecte.">
                <Input
                  value={readLegalScalar(legal.records, 'tourist_tax')}
                  placeholder="Numéro de taxe de séjour"
                  mono
                  aria-label="N° de taxe de séjour"
                  onChange={(value) => setScalar('tourist_tax', value)}
                />
              </Field>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="grid-2">
            <Field label="SIRET" internal={isReserved('siret')}>
              <Readout value={siret} mono placeholder="—" />
            </Field>
            <Field label="SIREN" internal={isReserved('siren')}>
              <Readout value={readLegalScalar(legal.records, 'siren')} mono placeholder="—" />
            </Field>
            <Field label="Raison sociale" internal={isReserved('raison_sociale')}>
              <Readout value={readLegalScalar(legal.records, 'raison_sociale')} placeholder="—" />
            </Field>
            <Field label="Numéro de TVA" internal={isReserved('vat_number')}>
              <Readout value={readLegalScalar(legal.records, 'vat_number')} mono placeholder="—" />
            </Field>
          </div>
          {isAccommodation && (
            <div className="grid-2" style={{ marginTop: 10 }}>
              <Field label="N° de taxe de séjour" internal={isReserved('tourist_tax')}>
                <Readout value={readLegalScalar(legal.records, 'tourist_tax')} mono placeholder="—" />
              </Field>
            </div>
          )}
        </>
      )}

      </>}
      <div data-internal={noPublicDocument || undefined}>
      <div className="chip-group__label" style={{ marginTop: 16 }}>{isItinerary ? 'Documents du parcours' : 'Documents légaux'}</div>
      <p data-print-hide style={{ fontSize: 12, color: 'var(--ink-4)', margin: '0 0 8px' }}>
        {isItinerary ? 'Arrêtés, autorisations et justificatifs du parcours. On enregistre le type, la référence, la validité et le justificatif' : 'Licences, assurances, certificats… On enregistre le type, la référence, la validité et le justificatif'}{' '}
        (PDF ou image, 10 Mo max). Un document expiré est signalé en tête de rubrique.
      </p>

      {documentEntries.length > 0 ? (
        <div className="rep-table">
          {docListHeader(canWrite)}
          <div className="repeater">
            {documentEntries.map((entry) => {
              const { record, index } = entry;
              const flag = computeLegalExpiryFlag(record, today);
              return (
                <div
                  key={`${record.recordId ?? 'doc'}-${index}`}
                  className="rep-row"
                  data-internal={!record.isPublic || undefined}
                  style={{ gridTemplateColumns: LEGAL_DOC_COLS, alignItems: 'center' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600 }}>{record.typeLabel || record.typeCode}</span>
                    {record.isRequired && <Chip label="Obligatoire" sm />}
                  </div>
                  <div data-cell-label="Référence">{readLegalReference(record) || '—'}</div>
                  <div data-cell-label="Validité" style={{ fontSize: 12 }}>
                    <span className="mono">{formatLegalValidity(record)}</span>
                    {record.documentUrl && (
                      <ObjectDocumentLink
                        accessContext="legal"
                        objectId={editor.objectId}
                        documentId={record.documentId}
                        href={record.documentUrl}
                        className="legal-document-link"
                        style={{ display: 'block', color: 'var(--accent)', textDecoration: 'underline', marginTop: 2 }}
                      >
                        Voir le justificatif
                      </ObjectDocumentLink>
                    )}
                  </div>
                  <div>
                    <span className={`class-status class-status--${FLAG_TONE_CLASS[flag.tone]}`}>{flag.label}</span>
                  </div>
                  <div className="rep-row__act">
                    {canWrite && (
                      <>
                        <button
                          type="button"
                          aria-label={`Modifier le document ${record.typeLabel || record.typeCode}`}
                          onClick={() => setDocModal(index)}
                          style={{ fontSize: 12, padding: '2px 6px', cursor: 'pointer' }}
                        >
                          <Pencil size={14} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="del"
                          aria-label={`Supprimer le document ${record.typeLabel || record.typeCode}`}
                          onClick={() => removeRecordAt(index)}
                        >
                          <Trash2 size={14} aria-hidden />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p style={{ fontSize: 12, color: 'var(--ink-4)' }}>Aucun document légal enregistré.</p>
      )}

      {canWrite &&
        (documentTypeOptions.length === 0 ? (
          <p style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 8 }}>
            Catalogue des types juridiques indisponible — l&apos;ajout de documents est désactivé.
          </p>
        ) : (
          <button type="button" className="rep-add" onClick={() => setDocModal('add')}>
            + Ajouter un document
          </button>
        ))}
      </div>

      {docModal === 'add' && (() => {
        const draft = buildAddDraft();
        if (!draft) return null;
        return (
          <LegalDocumentEditModal
            open
            mode="add"
            draft={draft}
            typeOptions={documentTypeOptions}
            objectId={editor.objectId}
            onClose={() => setDocModal(null)}
            onSave={(record) => {
              addRecord(record);
              setDocModal(null);
            }}
          />
        );
      })()}

      {typeof docModal === 'number' && legal.records[docModal] && (
        <LegalDocumentEditModal
          open
          mode="edit"
          draft={legal.records[docModal]}
          typeOptions={documentTypeOptions}
          objectId={editor.objectId}
          onClose={() => setDocModal(null)}
          onSave={(record) => {
            commitRecordAt(docModal, record);
            setDocModal(null);
          }}
        />
      )}
    </Fs>
  );
}
