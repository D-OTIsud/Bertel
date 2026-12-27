import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useObjectEditorState } from '../useObjectEditorState';
import { SectionLegal } from './SectionLegal';
import { readLegalScalar } from './legal-edit';
import { LEGAL_SUMMARY_UNAVAILABLE, workspaceSaveBlockedReason } from '../../../services/object-workspace-safety';
import { allowAll, fullModulesFixture } from './section-fixture.test-utils';
import type { ObjectWorkspaceLegalModule, ObjectWorkspaceModules } from '../../../services/object-workspace-parser';
import { getObjectDocumentUrl } from '../../../services/object-documents';
jest.mock('../../../services/object-documents', () => ({ getObjectDocumentUrl: jest.fn() }));

function legalModule(overrides: Partial<ObjectWorkspaceLegalModule> = {}): ObjectWorkspaceLegalModule {
  return {
    // `description` (§209) = l'aide « quand demander cette pièce », rendue en hint du sélecteur de
    // la modale. Libellés repris du catalogue ref_legal_type réel.
    typeOptions: [
      {
        id: 'id-siret', code: 'siret', label: 'SIRET',
        description: 'Identifiant établissement (14 chiffres = SIREN 9 + NIC 5).',
        category: 'business', isPublic: true, isRequired: true,
      },
      {
        id: 'id-siren', code: 'siren', label: 'SIREN',
        description: 'Identifiant entreprise (9 chiffres), dérivable des 9 premiers chiffres du SIRET.',
        category: 'business', isPublic: true, isRequired: false,
      },
      {
        id: 'id-rs', code: 'raison_sociale', label: 'Raison sociale',
        description: 'Dénomination ou raison sociale de la personne morale exploitante.',
        category: 'business', isPublic: false, isRequired: false,
      },
      {
        id: 'id-vat', code: 'vat_number', label: 'Numéro TVA',
        description: 'Numéro de TVA intracommunautaire.',
        category: 'business', isPublic: false, isRequired: false,
      },
      {
        id: 'id-tax', code: 'tourist_tax', label: 'Taxe de séjour',
        description: "Numéro d'enregistrement ou d'autorisation de collecte de la taxe de séjour.",
        category: 'accommodation', isPublic: true, isRequired: true,
      },
      {
        id: 'id-li', code: 'attestation_assurance', label: "Attestation d'assurance",
        description: "Attestation d'assurance en cours de validité couvrant l'activité : responsabilité civile professionnelle. Renouvellement annuel.",
        category: 'insurance', isPublic: false, isRequired: false,
      },
    ],
    records: [
      {
        recordId: 'r-siret', typeId: 'id-siret', typeCode: 'siret', typeLabel: 'SIRET', category: 'business',
        isPublic: true, isRequired: true, valueJson: JSON.stringify({ value: '44851998300012' }), documentId: '',
        documentUrl: '', documentTitle: '',
        validFrom: '', validTo: '', validityMode: 'forever', status: 'active', documentRequestedAt: '',
        documentDeliveredAt: '', note: '', daysUntilExpiry: '',
      },
    ],
    compliance: { complianceStatus: 'unknown', requiredCount: 0, validCount: 0, expiringCount: 0, missingCount: 0, compliancePercentage: 0, details: [] },
    unavailableReason: null,
    ...overrides,
  };
}

function modulesWithLegal(overrides: Partial<ObjectWorkspaceLegalModule> = {}): ObjectWorkspaceModules {
  return { ...fullModulesFixture(), legal: legalModule(overrides) };
}

describe('SectionLegal', () => {
  it('opens its existing private justification in the legal context while the summary alone is unavailable', async () => {
    const record = { ...legalModule().records[0], typeId: 'id-li', typeCode: 'attestation_assurance', typeLabel: 'Synthetic legal document', category: 'insurance', documentId: 'synthetic-document', documentUrl: 'private:synthetic-document', isPublic: false };
    const { result } = renderHook(() => useObjectEditorState('HOTRUN0000000001', modulesWithLegal({ records: [record], unavailableReason: LEGAL_SUMMARY_UNAVAILABLE })));
    const target = { opener: null, closed: false, close: jest.fn(), location: { replace: jest.fn() } };
    const open = jest.spyOn(window, 'open').mockReturnValue(target as never);
    jest.mocked(getObjectDocumentUrl).mockResolvedValueOnce('https://example.invalid/signed?token=synthetic');
    try {
      render(<SectionLegal editor={result.current} permissions={{ ...allowAll, legal: allowAll.legal, generalInfo: { ...allowAll.generalInfo, canDirectWrite: false } }} />);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Voir le justificatif' })); });
      expect(getObjectDocumentUrl).toHaveBeenCalledWith('HOTRUN0000000001', 'synthetic-document', expect.any(AbortSignal), 'legal');
      expect(screen.getByText('Résumé de conformité indisponible. Les données juridiques restent modifiables.')).toBeInTheDocument();
    } finally { open.mockRestore(); }
  });
  it('shows route documents on ITI without asking for business identity, preserving existing records', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal()));
    render(<SectionLegal editor={result.current} permissions={allowAll} archetype="ITI" />);
    expect(screen.getByText('Réglementation & documents')).toBeInTheDocument();
    expect(screen.queryByLabelText('SIRET')).not.toBeInTheDocument();
    expect(screen.queryByText(/SIRET manquant/)).not.toBeInTheDocument();
    expect(result.current.draft.legal.records[0].recordId).toBe('r-siret');
  });
  it('renders the Juridique heading and the editable SIRET from object_legal', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal()));
    render(<SectionLegal editor={result.current} permissions={allowAll} />);

    expect(screen.getByText('Juridique')).toBeInTheDocument();
    expect(screen.getByLabelText('SIRET')).toHaveValue('44851998300012');
  });

  it('keeps only digits (max 14) when editing the SIRET', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ records: [] })));
    render(<SectionLegal editor={result.current} permissions={allowAll} />);

    act(() => {
      fireEvent.change(screen.getByLabelText('SIRET'), { target: { value: 'AB 123-456-789-000-12-99' } });
    });

    expect(readLegalScalar(result.current.draft.legal.records, 'siret')).toBe('12345678900012');
  });

  it('auto-fills the SIREN from the SIRET (first 9 digits) as the user types', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ records: [] })));
    render(<SectionLegal editor={result.current} permissions={allowAll} />);

    act(() => {
      fireEvent.change(screen.getByLabelText('SIRET'), { target: { value: '44851998300012' } });
    });

    expect(readLegalScalar(result.current.draft.legal.records, 'siret')).toBe('44851998300012');
    expect(readLegalScalar(result.current.draft.legal.records, 'siren')).toBe('448519983');
  });

  it('shows and saves the tourist-tax number for accommodation objects only', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ records: [] })));
    const view = render(<SectionLegal editor={result.current} permissions={allowAll} archetype="HEB" />);

    act(() => {
      fireEvent.change(screen.getByLabelText('N° de taxe de séjour'), { target: { value: 'TAX-RUN-2026-42' } });
    });
    expect(readLegalScalar(result.current.draft.legal.records, 'tourist_tax')).toBe('TAX-RUN-2026-42');

    view.rerender(<SectionLegal editor={result.current} permissions={allowAll} archetype="RES" />);
    expect(screen.queryByLabelText('N° de taxe de séjour')).toBeNull();
  });

  it('adds a legal document via the modal ("Ajouter un document" → "Ajouter")', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal()));
    render(<SectionLegal editor={result.current} permissions={allowAll} />);

    const documentsBefore = result.current.draft.legal.records.filter((record) => record.typeCode === 'attestation_assurance');
    expect(documentsBefore).toHaveLength(0);

    // Opening the modal must NOT mutate state — only saving commits the row.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /Ajouter un document/ }));
    });
    expect(result.current.draft.legal.records.filter((r) => r.typeCode === 'attestation_assurance')).toHaveLength(0);
    expect(screen.getByLabelText('Type de document')).toBeInTheDocument();
    // La section passe bien les options COMPLÈTES à la modale : l'aide §209 du type présélectionné
    // est rendue (sans elle, le catalogue arriverait amputé de sa description).
    expect(screen.getByRole('button', { name: 'Aide : Type de document' }))
      .toHaveAccessibleDescription(/responsabilité civile professionnelle/);

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
    });

    const documentsAfter = result.current.draft.legal.records.filter((record) => !['siret', 'siren', 'raison_sociale', 'vat_number'].includes(record.typeCode));
    expect(documentsAfter).toHaveLength(1);
    expect(documentsAfter[0].typeCode).toBe('attestation_assurance');
    expect(documentsAfter[0].validityMode).toBe('forever');
  });

  it('shows an "Obligatoire" chip and an expiry flag, and raises the §18 alert pill for an expired mandatory document', () => {
    const expiredInsurance: ObjectWorkspaceLegalModule['records'][number] = {
      recordId: 'r-li', typeId: 'id-li', typeCode: 'attestation_assurance', typeLabel: "Attestation d'assurance", category: 'insurance',
      isPublic: false, isRequired: true, valueJson: JSON.stringify({ value: 'POL-1' }), documentId: '',
      documentUrl: '', documentTitle: '', validFrom: '2024-01-01', validTo: '2000-01-01', validityMode: 'fixed_end_date',
      status: 'active', documentRequestedAt: '', documentDeliveredAt: '', note: '', daysUntilExpiry: '',
    };
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal()));
    act(() => {
      result.current.replaceModule('legal', { ...result.current.draft.legal, records: [...result.current.draft.legal.records, expiredInsurance] });
    });
    render(<SectionLegal editor={result.current} permissions={allowAll} />);

    expect(screen.getByText("Attestation d'assurance")).toBeInTheDocument();
    expect(screen.getByText('Obligatoire')).toBeInTheDocument();
    expect(screen.getByText('Expiré')).toBeInTheDocument();
    expect(screen.getByText('Document obligatoire expiré')).toBeInTheDocument();
  });

  // Since no document type is mandatory, a lapsed insurance must still be announced (audit 3.5).
  it.each([['expired', 'Document expiré'], ['revoked', 'Document révoqué']])('announces an optional document that is %s', (status, label) => {
    const [siret] = legalModule().records;
    const insurance = { ...siret, recordId: 'r-ins', typeCode: 'insurance', typeLabel: 'Assurance', isRequired: false, status, validityMode: 'forever' };
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ records: [siret, insurance] })));
    render(<SectionLegal editor={result.current} permissions={allowAll} />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText('SIRET renseigné')).not.toBeInTheDocument();
  });

  it('opens the edit modal on a document row and commits changes via "Appliquer"', () => {
    const insurance: ObjectWorkspaceLegalModule['records'][number] = {
      recordId: 'r-li', typeId: 'id-li', typeCode: 'attestation_assurance', typeLabel: "Attestation d'assurance", category: 'insurance',
      isPublic: false, isRequired: true, valueJson: '', documentId: '', documentUrl: '', documentTitle: '',
      validFrom: '', validTo: '', validityMode: 'forever', status: 'active', documentRequestedAt: '',
      documentDeliveredAt: '', note: '', daysUntilExpiry: '',
    };
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal()));
    act(() => {
      result.current.replaceModule('legal', { ...result.current.draft.legal, records: [...result.current.draft.legal.records, insurance] });
    });
    render(<SectionLegal editor={result.current} permissions={allowAll} />);

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /Modifier le document/ }));
    });
    act(() => {
      fireEvent.change(screen.getByLabelText('Référence du document'), { target: { value: 'POL-2026-99' } });
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    });

    const saved = result.current.draft.legal.records.find((r) => r.typeCode === 'attestation_assurance');
    expect(saved?.valueJson).toBe(JSON.stringify({ value: 'POL-2026-99' }));
  });

  it('is read-only (no SIRET input) when the legal module is unavailable', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ unavailableReason: 'Indisponible pour ce profil.' })));
    render(<SectionLegal editor={result.current} permissions={allowAll} />);

    expect(screen.getByText(/Lecture seule/)).toBeInTheDocument();
    expect(screen.queryByLabelText('SIRET')).toBeNull();
    expect(screen.getByText('44851998300012')).toBeInTheDocument();
  });

  it('keeps loaded records editable and saveable when only the optional summary fails', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ unavailableReason: LEGAL_SUMMARY_UNAVAILABLE })));
    render(<SectionLegal editor={result.current} permissions={allowAll} />);
    expect(screen.getByText('Résumé de conformité indisponible. Les données juridiques restent modifiables.')).toBeInTheDocument();
    expect(screen.queryByText(/Lecture seule/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('SIRET'), { target: { value: '12345678900012' } });
    expect(readLegalScalar(result.current.draft.legal.records, 'siret')).toBe('12345678900012');
    expect(result.current.dirtySections.legal).toBe(true);
    expect(workspaceSaveBlockedReason('legal', result.current.draft.legal)).toBeNull();
  });

  it('keeps a current permission refusal read-only even when only the summary failed', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ unavailableReason: LEGAL_SUMMARY_UNAVAILABLE })));
    render(<SectionLegal editor={result.current} permissions={{ ...allowAll, legal: {
      ...allowAll.legal, canDirectWrite: false, disabledReason: 'Permission juridique refusée.',
    } }} />);
    expect(screen.getByText(/Lecture seule/)).toBeInTheDocument();
    expect(screen.getByText(/Permission juridique refusée/)).toBeInTheDocument();
    expect(screen.queryByLabelText('SIRET')).not.toBeInTheDocument();
    expect(screen.queryByText('Résumé de conformité indisponible. Les données juridiques restent modifiables.')).not.toBeInTheDocument();
  });

  // The header status is a fact too: on paper it must not come from a reserved document.
  it('does not announce an expired reserved document on paper', () => {
    const [siret] = legalModule().records;
    const reserved = { ...siret, recordId: 'r-ins', typeCode: 'attestation_assurance', typeLabel: 'Pièce réservée', isPublic: false, isRequired: true, validityMode: 'fixed_end_date', validTo: '2020-01-01' };
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ records: [siret, reserved] })));
    render(<SectionLegal editor={result.current} permissions={allowAll} />);
    expect(screen.getByText('Document obligatoire expiré')).toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(screen.queryByText('Document obligatoire expiré')).not.toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(screen.getByText('Document obligatoire expiré')).toBeInTheDocument();
  });

  // What the print leaves out (editor-print.css hides [data-internal]) follows ref_legal_type.is_public.
  it.each([true, false])('marks reserved identity numbers and documents as off paper (editable: %s)', (editable) => {
    const [siret] = legalModule().records;
    const records = [
      siret,
      { ...siret, recordId: 'r-vat', typeCode: 'vat_number', typeLabel: 'Numéro TVA', isPublic: false, valueJson: '{"value":"FR00999999999"}' },
      { ...siret, recordId: 'r-ins', typeCode: 'attestation_assurance', typeLabel: 'Pièce réservée', isPublic: false, valueJson: '{"value":"REF-RESERVEE"}' },
    ];
    const { result } = renderHook(() => useObjectEditorState('o1', modulesWithLegal({ records })));
    const permissions = { ...allowAll, legal: { ...allowAll.legal, canDirectWrite: editable } };
    const view = render(<SectionLegal editor={result.current} permissions={permissions} />);
    const field = (label: string) => screen.getByText(label, { selector: 'label' }).closest('.field');
    expect(field('SIRET')).not.toHaveAttribute('data-internal');
    expect(field('Numéro de TVA')).toHaveAttribute('data-internal');
    // No public document at all: the heading, its help and the column titles go with the rows.
    expect(screen.getByText('Documents légaux').closest('[data-internal]')).toContainElement(screen.getByText('REF-RESERVEE'));
    view.unmount();

    const mixed = [...records, { ...siret, recordId: 'r-pub', typeCode: 'public_doc', typeLabel: 'Pièce publique' }];
    const second = renderHook(() => useObjectEditorState('o2', modulesWithLegal({ records: mixed })));
    render(<SectionLegal editor={second.result.current} permissions={permissions} />);
    expect(screen.getByText('Documents légaux').closest('[data-internal]')).toBeNull();
    expect(screen.getByText('Pièce publique').closest('[data-internal]')).toBeNull();
    expect(screen.getByText('REF-RESERVEE').closest('[data-internal]')).toHaveClass('rep-row');
  });
});
