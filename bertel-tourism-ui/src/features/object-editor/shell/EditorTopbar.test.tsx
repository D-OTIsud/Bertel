import { render, screen, fireEvent } from '@testing-library/react';
import { EditorTopbar } from './EditorTopbar';

const baseProps = {
  objectName: 'Domaine du Bel Air',
  archetypeCodeName: 'Hotel',
  mode: 'complet' as const,
  dirtyCount: 0,
  onModeChange: jest.fn(),
  onPreview: jest.fn(),
  onCancel: jest.fn(),
  onPublish: jest.fn(),
  onSaveDraft: () => {},
};

describe('EditorTopbar', () => {
  it('renders breadcrumbs without Explorer and shows type code', () => {
    render(<EditorTopbar {...baseProps} />);
    const crumbs = document.querySelector('.edit-top__crumbs');
    expect(crumbs?.textContent).toMatch(/Hotel/);
    expect(crumbs?.textContent).toMatch(/Domaine du Bel Air/);
    expect(crumbs?.textContent).toMatch(/Modifier/);
    expect(crumbs?.textContent).not.toMatch(/Explorer/);
  });

  it('fires onModeChange when the other mode is clicked', () => {
    const onModeChange = jest.fn();
    render(<EditorTopbar {...baseProps} onModeChange={onModeChange} />);
    fireEvent.click(screen.getByRole('button', { name: /Rapide/ }));
    expect(onModeChange).toHaveBeenCalledWith('rapide');
  });

  it('reflects the active mode via aria-pressed on the mode toggle buttons', () => {
    render(<EditorTopbar {...baseProps} mode="complet" />);
    expect(screen.getByRole('button', { name: 'Rapide' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Complet' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows last update in edit-top__save when clean', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-05-20T12:00:00Z'));
    render(<EditorTopbar {...baseProps} lastSavedAt="2026-05-20T11:45:00Z" lastUpdatedSource="manual" />);
    expect(screen.getByText(/Dernière mise à jour · il y a 15 min/)).toBeInTheDocument();
    jest.useRealTimers();
  });

  it('renders an Enregistrer button that calls onSaveDraft and is disabled when nothing is dirty', () => {
    const onSaveDraft = jest.fn();
    render(<EditorTopbar {...baseProps} dirtyCount={2} onSaveDraft={onSaveDraft} />);
    const btn = screen.getByRole('button', { name: 'Enregistrer' });
    fireEvent.click(btn);
    expect(onSaveDraft).toHaveBeenCalledTimes(1);

    render(<EditorTopbar {...baseProps} dirtyCount={0} onSaveDraft={onSaveDraft} />);
    expect(screen.getAllByRole('button', { name: 'Enregistrer' }).at(-1)).toBeDisabled();
  });

  it('keeps Publier clickable even with blockers and calls onPublish', () => {
    const onPublish = jest.fn();
    render(<EditorTopbar {...baseProps} blockerCount={3} onPublish={onPublish} />);
    const publish = screen.getByRole('button', { name: 'Publier' });
    expect(publish).not.toBeDisabled();
    fireEvent.click(publish);
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it('6.1 : Enregistrer est l’action primaire, Publier un acte secondaire', () => {
    render(<EditorTopbar {...baseProps} dirtyCount={2} />);
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toHaveClass('primary');
    expect(screen.getByRole('button', { name: 'Publier' })).not.toHaveClass('primary');
  });

  it('6.1 : le libellé occupé de Publier est « Publication… »', () => {
    render(<EditorTopbar {...baseProps} publishing />);
    expect(screen.getByRole('button', { name: 'Publication…' })).toBeInTheDocument();
  });

  it('makes the validation chip a button that calls onShowBlockers', () => {
    const onShowBlockers = jest.fn();
    render(<EditorTopbar {...baseProps} blockerCount={2} onShowBlockers={onShowBlockers} />);
    fireEvent.click(screen.getByRole('button', { name: /2 blocages/ }));
    expect(onShowBlockers).toHaveBeenCalledTimes(1);
  });

  it('shows a spinner and "Enregistrement…" while saveFeedback is pending', () => {
    render(<EditorTopbar {...baseProps} saveFeedback="pending" onSaveDraft={() => {}} />);
    expect(screen.getByRole('button', { name: /Enregistrement…/ })).toBeInTheDocument();
  });

  it('shows a check and "Enregistré" for success, never alongside the spinner', () => {
    render(<EditorTopbar {...baseProps} saveFeedback="success" onSaveDraft={() => {}} />);
    const button = screen.getByRole('button', { name: /Enregistré/ });
    expect(button).toBeInTheDocument();
    expect(button.querySelector('[data-icon="spinner"]')).not.toBeInTheDocument();
  });

  it('shows an alert and "Échec — réessayer" for error', () => {
    render(<EditorTopbar {...baseProps} saveFeedback="error" onSaveDraft={() => {}} />);
    expect(screen.getByRole('button', { name: /Échec — réessayer/ })).toBeInTheDocument();
  });

  it('applies the same pending/success/error treatment to Publier via publishFeedback', () => {
    render(<EditorTopbar {...baseProps} publishFeedback="success" />);
    expect(screen.getByRole('button', { name: /Publié/ })).toBeInTheDocument();
  });
});

describe('EditorTopbar — design validé (état local, publication, actions)', () => {
  it('ne demande jamais de « Publier pour enregistrer » et décrit l’état local', () => {
    const { container } = render(<EditorTopbar {...baseProps} dirtyCount={2} lastSavedAt="2026-01-02" />);
    expect(container).not.toHaveTextContent(/Publier pour enregistrer/);
    expect(screen.getByText('2 modifications non enregistrées')).toBeInTheDocument();
  });

  it('n’affiche pas le point vert quand la date est inconnue', () => {
    const { container } = render(<EditorTopbar {...baseProps} lastSavedAt={null} />);
    expect(screen.getByText('Aucune modification')).toBeInTheDocument();
    expect(container.querySelector('.edit-top__save .pulse')).toBeNull();
    expect(container).not.toHaveTextContent('Dernière mise à jour · —');
  });

  it('affiche le point vert seulement avec une date connue et sans modification', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-05-20T12:00:00Z'));
    const { container, rerender } = render(<EditorTopbar {...baseProps} lastSavedAt="2026-05-20T11:45:00Z" />);
    expect(container.querySelector('.edit-top__save .pulse')).not.toBeNull();
    rerender(<EditorTopbar {...baseProps} lastSavedAt="2026-05-20T11:45:00Z" dirtyCount={1} />);
    expect(container.querySelector('.edit-top__save .pulse')).toBeNull();
    jest.useRealTimers();
  });

  it('annonce l’état local et l’état de publication dans des régions live polies', () => {
    render(<EditorTopbar {...baseProps} publicationStatus="draft" blockerCount={3} onShowBlockers={jest.fn()} />);
    const regions = screen.getAllByRole('status');
    expect(regions.some((region) => /Aucune modification/.test(region.textContent ?? ''))).toBe(true);
    expect(regions.some((region) => /Brouillon.*3 blocages avant publication/.test(region.textContent ?? ''))).toBe(true);
    for (const region of regions) expect(region).toHaveAttribute('aria-live', 'polite');
  });

  it('ligne d’état : statut réel + même compteur de blocages, ouvre la modale avec le bouton déclencheur', () => {
    const onShowBlockers = jest.fn();
    render(<EditorTopbar {...baseProps} publicationStatus="draft" blockerCount={3} onShowBlockers={onShowBlockers} />);
    const line = screen.getByRole('button', { name: 'Brouillon 3 blocages avant publication — Ouvrir le bilan' });
    fireEvent.click(line);
    expect(onShowBlockers).toHaveBeenCalledWith(line);
  });

  it('ligne d’état sans blocage : « Aucun blocage », sans faux lien quand rien n’est ouvrable', () => {
    render(<EditorTopbar {...baseProps} publicationStatus="published" blockerCount={0} warningCount={0} />);
    expect(screen.getByText('Publié — en ligne')).toBeInTheDocument();
    expect(screen.getByText('Aucun blocage')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Aucun blocage/ })).toBeNull();
    expect(document.querySelector('.edit-top__chev')).toBeNull();
  });

  it('distingue les conseils des blocages', () => {
    render(<EditorTopbar {...baseProps} publicationStatus="draft" blockerCount={0} warningCount={2} onShowBlockers={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Brouillon 2 conseils — Ouvrir le bilan' })).toBeInTheDocument();
  });

  it('garde l’accès au bilan sans aucune correction restante', () => {
    render(<EditorTopbar {...baseProps} publicationStatus="draft" blockerCount={0} warningCount={0}
      onShowBlockers={jest.fn()} reviewLabel="Retour au bilan" />);
    expect(screen.getByRole('button', { name: 'Brouillon Aucun blocage — Retour au bilan' })).toBeInTheDocument();
  });

  it('un seul « quitter » : la flèche de retour, sans bouton « Annuler » doublon', () => {
    const onCancel = jest.fn();
    render(<EditorTopbar {...baseProps} onCancel={onCancel} />);
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "Retour à l'Explorer" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('garde un nom accessible complet pour l’aperçu et le groupe de modes', () => {
    render(<EditorTopbar {...baseProps} />);
    const preview = screen.getByRole('button', { name: 'Aperçu fiche' });
    // Both words belong to one flex item so the button gap does not add a second space.
    expect(preview.firstElementChild).toHaveTextContent('Aperçu fiche');
    expect(screen.getByRole('group', { name: "Mode d'édition" })).toBeInTheDocument();
  });

  it('relie Enregistrer à l’état local et Publier à la ligne de publication', () => {
    render(<EditorTopbar {...baseProps} publicationStatus="draft" blockerCount={1} onShowBlockers={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toHaveAccessibleDescription('Aucune modification');
    expect(screen.getByRole('button', { name: 'Publier' })).toHaveAccessibleDescription('Brouillon 1 blocage avant publication');
  });

  it('pendant l’enregistrement, les deux actions sont désactivées et Enregistrer est occupé', () => {
    render(<EditorTopbar {...baseProps} dirtyCount={1} savingDraft saveFeedback="pending" />);
    const save = screen.getByRole('button', { name: /Enregistrement…/ });
    expect(save).toBeDisabled();
    expect(save).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Publier' })).toBeDisabled();
  });

  it('mode contributeur : conserve « Proposer une modification » et son retour de succès', () => {
    const { rerender } = render(<EditorTopbar {...baseProps} dirtyCount={1} contributorMode />);
    expect(screen.getByRole('button', { name: 'Proposer une modification' })).toHaveClass('primary');
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    rerender(<EditorTopbar {...baseProps} dirtyCount={0} contributorMode saveFeedback="success" />);
    expect(screen.getByRole('button', { name: /Proposition envoyée/ })).toBeInTheDocument();
  });

  it('respecte les droits : Publier reste désactivé quand publishDisabled', () => {
    render(<EditorTopbar {...baseProps} publishDisabled />);
    expect(screen.getByRole('button', { name: 'Publier' })).toBeDisabled();
  });

  // Audit 3.5 : « Publier » n'a plus de sens sur une fiche publiée.
  it('sur une fiche publiée, remplace « Publier » par un menu qui propose de dépublier', () => {
    const onUnpublish = jest.fn();
    render(<EditorTopbar {...baseProps} publicationStatus="published" onUnpublish={onUnpublish} />);
    expect(screen.queryByRole('button', { name: 'Publier' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Plus d’actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dépublier…' }));
    expect(onUnpublish).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Dépublier…' })).toBeNull();
  });

  it('sur une fiche publiée sans droit de publication, ni « Publier » ni menu', () => {
    render(<EditorTopbar {...baseProps} publicationStatus="published" />);
    expect(screen.queryByRole('button', { name: 'Publier' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Plus d’actions' })).toBeNull();
  });

  it('sur une fiche publiée, les points restants sont à corriger, pas « avant publication »', () => {
    render(<EditorTopbar {...baseProps} publicationStatus="published" blockerCount={2} onShowBlockers={jest.fn()} />);
    expect(screen.getByRole('button', { name: /2 blocages/ })).toHaveTextContent('2 blocages à corriger');
  });

  it('place Publier puis Enregistrer côte à côte dans la zone de validation', () => {
    const { container } = render(<EditorTopbar {...baseProps} dirtyCount={1} />);
    const actions = container.querySelector('.edit-top__commit-actions') as HTMLElement;
    expect(Array.from(actions.querySelectorAll('button'), (b) => b.textContent)).toEqual(['Publier', 'Enregistrer']);
  });
});
