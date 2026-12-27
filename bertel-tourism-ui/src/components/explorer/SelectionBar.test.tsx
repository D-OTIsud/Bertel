import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { SelectGeolocated, SelectionBar, selectionHint } from './SelectionBar';
import { MAX_PRINT_SELECTION } from './selection-print';
import { getObjectResource } from '../../services/rpc';
import { createListFromSelection } from '@/services/lists';
import { queryClient } from '@/app/query-client';
import { useExplorerStore } from '../../store/explorer-store';
import { useSessionStore } from '../../store/session-store';

// La barre importe le routeur App Router et les services (chaîne supabase) : on les
// neutralise — ce test ne couvre que le rendu adaptatif de la barre.
const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
jest.mock('@/services/lists', () => ({
  ...jest.requireActual('@/services/lists'),
  createListFromSelection: jest.fn(),
}));
jest.mock('../../services/rpc', () => ({ getObjectResource: jest.fn() }));
jest.mock('@/features/explorer/export/ExportExcelModal', () => ({
  ExportExcelModal: ({ open }: { open: boolean }) =>
    open ? <div role="dialog" aria-label="Exporter en Excel" /> : null,
}));

describe('SelectionBar — barre adaptative', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useExplorerStore.setState({ selectedObjectIds: [], visibleObjectIds: [] });
    useSessionStore.setState({ canEditObjects: true, role: 'super_admin', orgId: 'org-1' });
  });

  it('nomme le nombre de fiches localisées, annonce le remplacement et ne touche pas le panier au focus', async () => {
    useExplorerStore.setState({ selectedObjectIds: ['loin'], visibleObjectIds: ['old'] });
    const user = userEvent.setup();
    const { rerender } = render(<SelectGeolocated markerIds={['b2', 'b1']} inHeader />);
    const button = screen.getByRole('button', { name: 'Sélectionner les 2 fiches localisées' });
    const hint = selectionHint;
    expect(hint).toMatch(/Remplace la sélection actuelle/);
    await user.tab();
    expect(button).toHaveFocus();
    expect(button).toHaveAccessibleDescription(hint);
    expect(button).toHaveAttribute('title', hint);
    const id = button.getAttribute('aria-describedby');
    expect(document.getElementById(id!)).toHaveTextContent(hint);
    rerender(<SelectGeolocated markerIds={['b2', 'b1']} inHeader />);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-describedby', id);
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['loin']);
    await user.keyboard('{Enter}');
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['b2', 'b1']);
    expect(createListFromSelection).not.toHaveBeenCalled();
  });

  it('associe chaque aide à sa propre commande, y compris avec un panier vide', () => {
    render(<><SelectGeolocated markerIds={['b2', 'b1']} inHeader /><SelectGeolocated markerIds={['b2', 'b1']} inHeader /></>);
    const controls = screen.getAllByRole('button', { name: 'Sélectionner les 2 fiches localisées' });
    expect(controls).toHaveLength(2);
    const ids = controls.map(control => control.getAttribute('aria-describedby'));
    expect(new Set(ids).size).toBe(2);
    for (const control of controls) {
      expect(control).toHaveAccessibleDescription(selectionHint);
    }
    expect(useExplorerStore.getState().selectedObjectIds).toEqual([]);
  });

  it('ne reprend jamais les anciens marqueurs et garde le panier sur une recherche vide', async () => {
    useExplorerStore.setState({ selectedObjectIds: ['far'], visibleObjectIds: ['old'] });
    const view = render(<SelectGeolocated inHeader />);
    const button = screen.getByRole('button', { name: /Sélection/ });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(button);
    view.rerender(<SelectGeolocated markerIds={[]} inHeader />);
    await userEvent.click(button);
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['far']);
    expect(createListFromSelection).not.toHaveBeenCalled();
    view.rerender(<SelectGeolocated markerIds={[' b ', '', 'c', 'b']} inHeader />);
    await userEvent.click(button);
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['b', 'c']);
  });

  it('sans sélection : aucune barre ne flotte ni ne masque la carte (audit 3.2)', () => {
    render(<SelectionBar />);

    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('avec sélection : les actions apparaissent, « Créer une liste » compris', () => {
    useExplorerStore.setState({ selectedObjectIds: ['obj-1', 'obj-2'] });
    render(<SelectionBar />);

    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Imprimer/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Excel/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Vider/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Créer une liste/ })).toBeInTheDocument();
  });

  it('« Vider » retire aussi les fiches hors page sans créer de liste', async () => {
    const user = userEvent.setup();
    useExplorerStore.setState({ selectedObjectIds: ['far', 'obj-1'], visibleObjectIds: ['obj-1'] });
    render(<SelectionBar />);
    // Une croix, pas une corbeille : vider la sélection ne supprime rien (audit 3.2).
    expect(screen.getByRole('button', { name: 'Vider' }).querySelector('.lucide-x')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Vider' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual([]);
    expect(useExplorerStore.getState().visibleObjectIds).toEqual(['obj-1']);
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(createListFromSelection).not.toHaveBeenCalled();
    expect(getObjectResource).not.toHaveBeenCalled();
  });

  it('« Excel » ouvre la modale de sélection de colonnes', async () => {
    useExplorerStore.setState({ selectedObjectIds: ['obj-1'] });
    render(<SelectionBar />);
    await userEvent.click(screen.getByRole('button', { name: /Excel/ }));
    expect(screen.getByRole('dialog', { name: /Exporter en Excel/ })).toBeInTheDocument();
  });

  // Le plafond protège la préparation (une ressource complète chargée PAR fiche) : au-delà,
  // le bouton est désactivé AVEC sa raison et aucun chargement n'est lancé.
  it(`au-delà de ${MAX_PRINT_SELECTION} fiches : « Imprimer » désactivé avec sa raison, aucun chargement`, async () => {
    const ids = Array.from({ length: MAX_PRINT_SELECTION + 1 }, (_, index) => `obj-${index}`);
    useExplorerStore.setState({ selectedObjectIds: ids });
    render(<SelectionBar />);

    const print = screen.getByRole('button', { name: new RegExp(`Imprimer \\(max ${MAX_PRINT_SELECTION}\\)`) });
    expect(print).toBeDisabled();
    expect(print).toHaveAttribute('title', expect.stringContaining(`${MAX_PRINT_SELECTION} fiches`));

    await userEvent.click(print);
    expect(getObjectResource).not.toHaveBeenCalled();
    // Les autres actions restent disponibles — le plafond ne vise QUE l'impression.
    expect(screen.getByRole('button', { name: /Créer une liste/ })).toBeEnabled();
  });

  it(`exactement ${MAX_PRINT_SELECTION} fiches : « Imprimer » reste disponible (le plafond est inclusif)`, () => {
    const ids = Array.from({ length: MAX_PRINT_SELECTION }, (_, index) => `obj-${index}`);
    useExplorerStore.setState({ selectedObjectIds: ids });
    render(<SelectionBar />);

    expect(screen.getByRole('button', { name: /^Imprimer$/ })).toBeEnabled();
  });

  // Les cartes imprimées n'affichent aucun horaire : pas une lecture de fuseau par fiche en plus.
  it('« Imprimer » charge les fiches sans demander leur fuseau', async () => {
    const print = jest.spyOn(window, 'print').mockImplementation(() => undefined);
    (getObjectResource as jest.Mock).mockImplementation(async (id: string) => ({ id, name: id, raw: {} }));
    useExplorerStore.setState({ selectedObjectIds: ['obj-1', 'obj-2'] });
    render(<SelectionBar />);

    await userEvent.click(screen.getByRole('button', { name: /^Imprimer$/ }));

    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(getObjectResource).toHaveBeenCalledTimes(2);
    expect(getObjectResource).toHaveBeenCalledWith('obj-1', expect.any(Array), { businessTimezone: false });
    print.mockRestore();
  });

  it('un éditeur avec sélection voit le bouton E-mails', () => {
    useSessionStore.setState({ canEditObjects: true });
    useExplorerStore.setState({ selectedObjectIds: ['obj-1'] });
    render(<SelectionBar />);
    expect(screen.getByRole('button', { name: /E-mails/ })).toBeInTheDocument();
  });

  it('un lecteur seul ne voit PAS le bouton E-mails, même avec une sélection', () => {
    useSessionStore.setState({ canEditObjects: false });
    useExplorerStore.setState({ selectedObjectIds: ['obj-1'] });
    render(<SelectionBar />);
    expect(screen.queryByRole('button', { name: /E-mails/ })).toBeNull();
  });
});

// Revue 2026-12-24 — barre d'outils ARIA, barre étroite et ancrage en mode partagé.
describe('SelectionBar — barre d’outils et placement', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useExplorerStore.setState({ selectedObjectIds: ['obj-1', 'obj-2'], visibleObjectIds: [] });
    useSessionStore.setState({ canEditObjects: true, role: 'super_admin', orgId: 'org-1' });
  });

  const tabStops = () =>
    screen.getAllByRole('button').filter((button) => button.closest('[role="toolbar"]') && button.tabIndex === 0);

  it('une seule étape de tabulation, flèches avec bouclage, Début et Fin', async () => {
    const user = userEvent.setup();
    render(<SelectionBar docked />);
    const create = screen.getByRole('button', { name: 'Créer une liste' });
    const clear = screen.getByRole('button', { name: 'Vider' });

    await user.tab();
    expect(create).toHaveFocus();
    expect(tabStops()).toEqual([create]);

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'Imprimer' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(clear).toHaveFocus();
    expect(tabStops()).toEqual([clear]);
    await user.keyboard('{ArrowRight}');
    expect(create).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(clear).toHaveFocus();
    await user.keyboard('{Home}');
    expect(create).toHaveFocus();

    // Tab quitte la barre ; Maj+Tab y revient sur le dernier bouton actif.
    await user.keyboard('{ArrowRight}');
    await user.tab();
    expect(document.body).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Imprimer' })).toHaveFocus();
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['obj-1', 'obj-2']);
  });

  it('ordre de lecture de la barre étroite : compteur, Créer une liste, puis Imprimer, Excel, E-mails, Vider', () => {
    render(<SelectionBar docked />);
    const toolbar = screen.getByRole('toolbar', { name: 'Actions de sélection' });
    expect(within(toolbar).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Créer une liste', 'Imprimer', 'Excel', 'E-mails', 'Vider',
    ]);
    // Barre ancrée : la commande géolocalisée vit dans l'en-tête des résultats.
    expect(within(toolbar).queryByRole('button', { name: /fiches? localisées?/ })).toBeNull();
    expect(toolbar.parentElement).toHaveClass('selection-bar-dock');
    expect(screen.getByRole('button', { name: 'Vider' })).toHaveClass('selection-bar__action--clear');
  });

  it('lecteur : E-mails reste masqué et la rangée d’actions passe à trois cellules', () => {
    useSessionStore.setState({ canEditObjects: false });
    render(<SelectionBar docked />);
    const actions = screen.getByRole('button', { name: 'Vider' }).parentElement!;
    expect(actions).toHaveClass('selection-bar__actions');
    expect(within(actions).getAllByRole('button').map((button) => button.textContent)).toEqual(['Imprimer', 'Excel', 'Vider']);
  });

  it('la barre ancrée sous les résultats reste complète', () => {
    render(<SelectionBar docked />);
    const toolbars = screen.getAllByRole('toolbar', { name: 'Actions de sélection' });
    expect(toolbars).toHaveLength(1);
    expect(toolbars[0].parentElement).toHaveClass('selection-bar-dock');
    expect(within(toolbars[0]).getByRole('button', { name: 'Excel' })).toBeInTheDocument();
    expect(within(toolbars[0]).getByRole('button', { name: 'E-mails' })).toBeInTheDocument();
  });

  it('carte seule : la barre flottante porte toutes les actions, la commande géolocalisée reste en en-tête', () => {
    render(<SelectionBar />);
    const toolbar = screen.getByRole('toolbar', { name: 'Actions de sélection' });
    expect(toolbar.parentElement).toHaveClass('selection-bar-float');
    for (const name of ['Créer une liste', 'Imprimer', 'Excel', 'E-mails', 'Vider']) {
      expect(within(toolbar).getByRole('button', { name })).toBeInTheDocument();
    }
    expect(within(toolbar).queryByRole('button', { name: /localisées?/ })).toBeNull();
  });

  it('« Vider » ferme la barre et rend le focus à la commande de l’en-tête', async () => {
    const user = userEvent.setup();
    render(<><SelectGeolocated markerIds={['a']} inHeader /><SelectionBar /></>);
    await user.click(screen.getByRole('button', { name: 'Vider' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual([]);
    expect(screen.queryByRole('toolbar')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sélectionner 1 fiche localisée' })).toHaveFocus());
  });

  it('les touches saisies dans une modale ouverte par la barre ne déplacent pas le focus', async () => {
    const user = userEvent.setup();
    render(<SelectionBar docked />);
    const excel = screen.getByRole('button', { name: 'Excel' });
    await user.click(excel);
    const dialog = screen.getByRole('dialog', { name: /Exporter en Excel/ });
    fireEvent.keyDown(dialog, { key: 'End' });
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(excel).toHaveFocus();
  });

  it('« Tout sélectionner » dit ce qu’il remplace et garde « Annuler »', async () => {
    const info = jest.spyOn(toast, 'info').mockImplementation(() => '');
    render(<SelectGeolocated markerIds={['a', 'b']} inHeader />);
    await userEvent.click(screen.getByRole('button', { name: 'Sélectionner les 2 fiches localisées' }));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['a', 'b']);
    const options = info.mock.calls[0][1];
    expect(options?.description).toBe('La sélection précédente (2 fiches) a été remplacée.');
    const action = options?.action;
    if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('Annuler absent');
    expect(action.label).toBe('Annuler');
    act(() => action.onClick({} as React.MouseEvent<HTMLButtonElement>));
    expect(useExplorerStore.getState().selectedObjectIds).toEqual(['obj-1', 'obj-2']);
    info.mockRestore();
  });
});

// Listes 2026-09-07 règle 1 — création ouverte à tout membre connecté d'une organisation, y
// compris un lecteur ; seule l'absence d'organisation active masque le bouton (ex-garde 17l
// superuser-only, retirée).
describe('SelectionBar — création de liste ouverte à tout membre d’une organisation', () => {
  it('un lecteur ordinaire voit « Créer une liste » dès qu’il a une organisation active', () => {
    useSessionStore.setState({ canEditObjects: false, role: 'tourism_agent', orgId: 'org-1' });
    useExplorerStore.setState({ selectedObjectIds: ['obj-1', 'obj-2'] });
    render(<SelectionBar />);
    expect(screen.getByRole('button', { name: /Créer une liste/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Imprimer/ })).toBeInTheDocument();
  });

  it('un superuser plateforme le voit aussi', () => {
    useSessionStore.setState({ canEditObjects: true, role: 'super_admin', orgId: 'org-1' });
    useExplorerStore.setState({ selectedObjectIds: ['obj-1'] });
    render(<SelectionBar />);
    expect(screen.getByRole('button', { name: /Créer une liste/ })).toBeInTheDocument();
  });

  it('sans organisation active, le bouton disparaît', () => {
    useSessionStore.setState({ canEditObjects: false, role: 'tourism_agent', orgId: null });
    useExplorerStore.setState({ selectedObjectIds: ['obj-1'] });
    render(<SelectionBar />);
    expect(screen.queryByRole('button', { name: /Créer une liste/ })).not.toBeInTheDocument();
  });
});

// Audit 3.9 : la liste reçoit son nom au premier enregistrement.
async function createNamed(name = 'Week-end en famille') {
  await userEvent.click(screen.getByRole('button', { name: /Créer une liste/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Nommer la liste' });
  await userEvent.type(within(dialog).getByRole('textbox', { name: 'Nom de la liste' }), name);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Créer la liste' }));
}

// Revue finale (§listes 2026-09-07) — handleCreateList n'avait aucun catch : un échec restait
// une rejection non gérée, sans retour visible pour l'utilisateur.
describe('SelectionBar — création de liste : erreurs et invalidation (revue finale)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useExplorerStore.setState({ selectedObjectIds: ['obj-1'], visibleObjectIds: [] });
    useSessionStore.setState({ canEditObjects: true, role: 'tourism_agent', orgId: 'org-1', userId: 'user-1' });
  });

  it('demande un nom avant de créer la liste', async () => {
    jest.mocked(createListFromSelection).mockResolvedValue('id-1');
    render(<SelectionBar />);
    await userEvent.click(screen.getByRole('button', { name: /Créer une liste/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Nommer la liste' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Créer la liste' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Donnez un nom à la liste.');
    expect(createListFromSelection).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Nom de la liste' }), '  Week-end en famille ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Créer la liste' }));
    await waitFor(() => expect(createListFromSelection).toHaveBeenCalledWith('Week-end en famille', ['obj-1']));
  });

  it('un échec de création affiche un message visible (toast), pas de crash silencieux', async () => {
    jest.mocked(createListFromSelection).mockRejectedValue(new Error('réseau indisponible'));
    const errorSpy = jest.spyOn(toast, 'error').mockImplementation(() => '');
    render(<SelectionBar />);

    await createNamed();

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('réseau indisponible'));
    expect(push).not.toHaveBeenCalled();
  });

  it('une création réussie invalide la grille « mes listes » avant de naviguer', async () => {
    jest.mocked(createListFromSelection).mockResolvedValue('new-list-id');
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    render(<SelectionBar />);

    await createNamed();

    await waitFor(() => expect(push).toHaveBeenCalledWith('/listes/new-list-id'));
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['my-lists', 'org-1', 'user-1'] }),
    );
    invalidateSpy.mockRestore();
  });
});
