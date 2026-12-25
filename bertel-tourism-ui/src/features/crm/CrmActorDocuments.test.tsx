import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CrmActorDocuments } from './CrmActorDocuments';
import { CrmModal } from './CrmModal';
import { crmQueryKeys } from '../../lib/crm-query-keys';
import { Sheet, SheetContent, SheetTitle } from '../../components/ui/sheet';
import { deleteActorDocument, promoteActorDocument } from '../../services/actor-documents';
import { listActorSupport, listObjectDocumentTypes, type ActorSupportDocument } from '../../services/crm';

jest.mock('../../services/crm', () => ({
  listActorSupport: jest.fn(),
  listObjectDocumentTypes: jest.fn().mockResolvedValue([{ code: 'devis', name: 'Devis' }]),
}));
jest.mock('../../services/actor-documents', () => ({
  deleteActorDocument: jest.fn().mockResolvedValue(undefined),
  getActorDocumentUrl: jest.fn().mockResolvedValue('https://signed.example/doc'),
  promoteActorDocument: jest.fn().mockResolvedValue(undefined),
  uploadActorDocument: jest.fn().mockResolvedValue(undefined),
}));
const mockAccessToken = jest.fn((): string | null => 'token-test');
jest.mock('../../hooks/useSupabaseAccessToken', () => ({ useSupabaseAccessToken: () => mockAccessToken() }));

const firstDocument: ActorSupportDocument = {
  documentId: 'doc-1', title: 'Devis.pdf', status: 'active', notes: null,
  validFrom: null, validTo: null, intendedRoleCode: null, intendedRoleName: null,
  mimeType: 'application/pdf', sizeBytes: 1234, promotedToObjectId: null,
  promotedDocumentId: null, promotedAt: null, createdAt: null,
};
const secondDocument = { ...firstDocument, documentId: 'doc-2', title: 'Plan.pdf' };
const snapshot = (documents = [firstDocument, secondDocument]) => ({ defaultRole: null, documents });

function renderDocuments({ nested = false, crmOnly = false, canWrite = true } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['crm-actor-support', 'actor-1'], snapshot());
  const onClose = jest.fn();
  const onDrawerClose = jest.fn();
  const content = (actorId = 'actor-1', writable = canWrite) => {
    const documents = <CrmActorDocuments actorId={actorId} canWrite={writable} objects={[]} />;
    const crm = <div className="crm-app"><CrmModal title="Fiche acteur" onClose={onClose}>
      <input aria-label="Brouillon acteur" defaultValue="Marie" />{documents}
    </CrmModal></div>;
    return <QueryClientProvider client={client}>
      {nested ? <Sheet open onOpenChange={onDrawerClose}>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Suivi CRM</SheetTitle>
          {crm}
        </SheetContent>
      </Sheet> : crmOnly ? crm : documents}
    </QueryClientProvider>;
  };
  const result = render(content());
  return { client, onClose, onDrawerClose, rerenderDocuments: (actorId = 'actor-1', writable = canWrite) => result.rerender(content(actorId, writable)) };
}

beforeEach(() => {
  jest.mocked(promoteActorDocument).mockClear();
  jest.mocked(listObjectDocumentTypes).mockReset().mockResolvedValue([{ code: 'devis', name: 'Devis' }]);
  jest.mocked(deleteActorDocument).mockReset().mockResolvedValue(undefined);
  jest.mocked(listActorSupport).mockReset().mockResolvedValue(snapshot());
  mockAccessToken.mockReturnValue('token-test');
});

async function requestDeletion(title = 'Devis.pdf') {
  const opener = screen.getByRole('button', { name: `Supprimer ${title}` });
  await userEvent.click(opener);
  const confirmation = screen.getByRole('dialog', { name: 'Supprimer le document' });
  return { opener, confirmation, confirm: within(confirmation).getByRole('button', { name: 'Supprimer' }) };
}

const hotel = { objectId: 'obj-1', objectName: 'Hôtel des Fougères' };
const gite = { objectId: 'obj-2', objectName: 'Gîte des Fougères' };

async function openTransfer(objects = [hotel, gite], document: ActorSupportDocument = firstDocument) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['crm-actor-support', 'actor-1'], snapshot([document]));
  const content = (list: typeof objects, actorId = 'actor-1', canWrite = true) => <QueryClientProvider client={client}>
    <CrmActorDocuments actorId={actorId} canWrite={canWrite} objects={list} />
  </QueryClientProvider>;
  const result = render(content(objects));
  await userEvent.click(screen.getByRole('button', { name: 'Transférer' }));
  const dialog = screen.getByRole('dialog', { name: 'Transférer un document' });
  return {
    client,
    dialog,
    verify: within(dialog).getByRole('button', { name: 'Vérifier' }),
    radio: (name: string) => within(dialog).getByRole('radio', { name }),
    rerender: (list: typeof objects, actorId?: string, canWrite?: boolean) => result.rerender(content(list, actorId, canWrite)),
  };
}

async function openReview(objects = [hotel]) {
  const transfer = await openTransfer(objects);
  await waitFor(() => expect(transfer.verify).toBeEnabled());
  await userEvent.click(transfer.verify);
  return { ...transfer, submit: within(transfer.dialog).getByRole('button', { name: 'Transférer' }) };
}

it('exige un choix entre deux établissements puis transfère seulement après vérification', async () => {
  const { dialog, verify, radio } = await openTransfer();
  expect(radio(hotel.objectName)).not.toBeChecked();
  expect(radio(gite.objectName)).not.toBeChecked();
  expect(verify).toBeDisabled();
  expect(within(dialog).queryByRole('button', { name: 'Transférer' })).not.toBeInTheDocument();
  expect(dialog).toHaveTextContent('Choisissez un établissement pour continuer.');
  await userEvent.click(radio(gite.objectName));
  await waitFor(() => expect(verify).toBeEnabled());
  await userEvent.click(verify);
  expect(promoteActorDocument).not.toHaveBeenCalled();
  expect(dialog).toHaveAccessibleName('Vérifiez la destination');
  const recap = within(dialog).getByRole('group', { name: 'Récapitulatif du transfert' });
  expect(recap).toHaveFocus();
  expect(recap).toHaveTextContent('Gîte des Fougères');
  expect(recap).toHaveTextContent('Devis');
  expect(recap).not.toHaveTextContent('Titre après transfert');
  expect(dialog).toHaveTextContent('historique de l\'acteur, sans dupliquer');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Transférer' }));
  await waitFor(() => expect(promoteActorDocument).toHaveBeenCalledWith({
    actorId: 'actor-1', documentId: 'doc-1', objectId: 'obj-2', roleCode: 'devis', title: 'Devis.pdf', accessToken: 'token-test',
  }));
  expect(promoteActorDocument).toHaveBeenCalledTimes(1);
});

it('présélectionne l’unique établissement', async () => {
  const { verify, radio } = await openTransfer([hotel]);
  expect(radio(hotel.objectName)).toBeChecked();
  await waitFor(() => expect(verify).toBeEnabled());
});

it('valide le titre, le montre au récapitulatif et le conserve au retour', async () => {
  const { dialog, verify, radio } = await openTransfer();
  await userEvent.click(radio(gite.objectName));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Modifier le titre' }));
  const title = within(dialog).getByRole('textbox', { name: 'Titre du document transféré' });
  expect(title).toHaveFocus();
  expect(title).toHaveValue('Devis.pdf');
  await userEvent.clear(title);
  expect(verify).toBeDisabled();
  await userEvent.type(title, 'Assurance 2026');
  await userEvent.click(verify);
  expect(dialog).toHaveTextContent('Titre après transfertAssurance 2026');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Retour' }));
  expect(radio(gite.objectName)).toBeChecked();
  expect(radio(gite.objectName)).toHaveFocus();
  expect(within(dialog).getByRole('textbox', { name: 'Titre du document transféré' })).toHaveValue('Assurance 2026');
  expect(promoteActorDocument).not.toHaveBeenCalled();
});

it('ignore le second clic d’un double-clic pour le transfert', async () => {
  const { submit } = await openReview();
  fireEvent.click(submit, { detail: 2 });
  expect(promoteActorDocument).not.toHaveBeenCalled();
});

it('bloque sans remplacer le destinataire disparu', async () => {
  const { dialog, verify, radio, rerender } = await openTransfer();
  await userEvent.click(radio(gite.objectName));
  rerender([hotel]);
  expect(radio(hotel.objectName)).not.toBeChecked();
  expect(verify).toBeDisabled();
  expect(dialog).toHaveTextContent('L’établissement choisi n’est plus disponible.');
  rerender([]);
  expect(dialog).toHaveTextContent('Aucun établissement n’est rattaché à cet acteur.');
  expect(verify).toBeDisabled();
});

it.each(['object', 'permission', 'token', 'actor', 'document', 'type'] as const)('bloque le transfert vérifié si %s change', async (change) => {
  const { client, submit, rerender } = await openReview();
  if (change === 'token') mockAccessToken.mockReturnValue(null);
  if (change === 'actor') client.setQueryData(['crm-actor-support', 'actor-2'], snapshot());
  if (change === 'document') act(() => { client.setQueryData(['crm-actor-support', 'actor-1'], snapshot([])); });
  if (change === 'type') act(() => { client.setQueryData(crmQueryKeys.objectDocumentTypes, [{ code: 'autre', name: 'Autre' }]); });
  rerender(change === 'object' ? [gite] : [hotel], change === 'actor' ? 'actor-2' : 'actor-1', change !== 'permission');
  await waitFor(() => expect(submit).toBeDisabled());
  fireEvent.click(submit);
  expect(promoteActorDocument).not.toHaveBeenCalled();
});

it('propose une liste native au-delà de trois types', async () => {
  jest.mocked(listObjectDocumentTypes).mockResolvedValue(['a', 'b', 'c', 'd'].map((code) => ({ code, name: `Type ${code}` })));
  const { dialog } = await openTransfer([hotel]);
  const select = await within(dialog).findByRole('combobox', { name: 'Type de document' });
  expect(select).toHaveValue('a');
});

it('reprend après des types indisponibles sans perdre la saisie', async () => {
  jest.mocked(listObjectDocumentTypes)
    .mockRejectedValueOnce(new Error('indisponible'))
    .mockRejectedValueOnce(new Error('toujours indisponible'));
  const { dialog, verify, radio } = await openTransfer([hotel, gite], { ...firstDocument, intendedRoleCode: 'devis' });
  await within(dialog).findByText(/Impossible de charger les types de document/);
  await userEvent.click(radio(gite.objectName));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Modifier le titre' }));
  const title = within(dialog).getByRole('textbox', { name: 'Titre du document transféré' });
  await userEvent.type(title, ' signé');
  expect(verify).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(listObjectDocumentTypes).toHaveBeenCalledTimes(2));
  await userEvent.click(await within(dialog).findByRole('button', { name: 'Réessayer' }));
  expect(await within(dialog).findByRole('radio', { name: 'Devis' })).toBeChecked();
  expect(radio(gite.objectName)).toBeChecked();
  expect(title).toHaveValue('Devis.pdf signé');
  expect(verify).toBeEnabled();
});

it('bloque après un échec de rafraîchissement des types puis reprend', async () => {
  const { client, dialog, verify } = await openTransfer([hotel]);
  await waitFor(() => expect(verify).toBeEnabled());
  jest.mocked(listObjectDocumentTypes).mockRejectedValueOnce(new Error('réseau'));
  await act(async () => { await client.refetchQueries({ queryKey: crmQueryKeys.objectDocumentTypes }); });
  await waitFor(() => expect(verify).toBeDisabled());
  await userEvent.click(within(dialog).getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(verify).toBeEnabled());
  expect(within(dialog).getByRole('radio', { name: 'Devis' })).toBeChecked();
});

it('explique pourquoi le transfert est impossible sans établissement', () => {
  renderDocuments();
  expect(screen.getByText('Rattachez d’abord un établissement pour transférer un document.')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Transférer' })[0]).toBeDisabled();
});

it('rend la confirmation partagée avec le nom, la conséquence et Annuler initialement ciblé', async () => {
  renderDocuments();
  const { confirmation, opener } = await requestDeletion();
  expect(confirmation).toHaveClass('app-modal');
  expect(confirmation).toHaveTextContent('Supprimer « Devis.pdf » ? Le fichier sera définitivement effacé.');
  expect(within(confirmation).getByRole('button', { name: 'Annuler' })).toHaveFocus();
  expect(within(confirmation).getByRole('button', { name: 'Supprimer' })).toHaveClass('primary-button--danger');
  expect(deleteActorDocument).not.toHaveBeenCalled();
  await userEvent.click(within(confirmation).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Supprimer le document' })).not.toBeInTheDocument());
  expect(opener).toHaveFocus();
  expect(deleteActorDocument).not.toHaveBeenCalled();
});

it('conserve l’apparence de confirmation application dans une fiche CRM hors Sheet', async () => {
  renderDocuments({ crmOnly: true });
  const { confirmation } = await requestDeletion();
  expect(confirmation).toHaveClass('app-modal');
  expect(within(confirmation).getByRole('button', { name: 'Annuler' })).toHaveFocus();
});

it.each([false, true])('Escape conserve le parent et le brouillon (Sheet=%s)', async (nested) => {
  const { onClose, onDrawerClose } = renderDocuments({ nested });
  if (nested) await userEvent.type(screen.getByLabelText('Brouillon acteur'), ' modifiée');
  const { opener, confirmation } = await requestDeletion();
  expect(within(confirmation).getByRole('button', { name: 'Annuler' })).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Supprimer le document' })).not.toBeInTheDocument());
  expect(opener).toHaveFocus();
  expect(onClose).not.toHaveBeenCalled();
  expect(onDrawerClose).not.toHaveBeenCalled();
  if (nested) expect(screen.getByLabelText('Brouillon acteur')).toHaveValue('Marie modifiée');
  expect(deleteActorDocument).not.toHaveBeenCalled();
});

it('un clic hors de la confirmation maison ferme seulement cette confirmation', async () => {
  renderDocuments();
  const { confirmation } = await requestDeletion();
  fireEvent.mouseDown(confirmation.parentElement!);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Supprimer le document' })).not.toBeInTheDocument());
  expect(deleteActorDocument).not.toHaveBeenCalled();
});

it('un clic sur le fond Radix conserve le Sheet, sa fiche et son brouillon', async () => {
  const { onClose, onDrawerClose } = renderDocuments({ nested: true });
  await userEvent.type(screen.getByLabelText('Brouillon acteur'), ' modifiée');
  const { confirmation, opener } = await requestDeletion();
  await userEvent.click(confirmation.previousElementSibling!);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Supprimer le document' })).not.toBeInTheDocument());
  expect(screen.getByLabelText('Brouillon acteur')).toHaveValue('Marie modifiée');
  expect(opener).toHaveFocus();
  expect(onClose).not.toHaveBeenCalled();
  expect(onDrawerClose).not.toHaveBeenCalled();
  expect(deleteActorDocument).not.toHaveBeenCalled();
});

it('supprime la bonne cible et invalide uniquement la bibliothèque de son propriétaire', async () => {
  const { client } = renderDocuments();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const { confirm } = await requestDeletion('Plan.pdf');
  await userEvent.click(confirm);
  await waitFor(() => expect(deleteActorDocument).toHaveBeenCalledWith({ actorId: 'actor-1', documentId: 'doc-2', accessToken: 'token-test' }));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['crm-actor-support', 'actor-1'] });
});

it.each(['permission', 'token', 'owner', 'missing', 'promoted'] as const)('refuse la suppression après changement de %s', async (change) => {
  const { client, rerenderDocuments } = renderDocuments();
  const { confirmation, confirm } = await requestDeletion();
  if (change === 'token') mockAccessToken.mockReturnValue(null);
  if (change === 'owner') client.setQueryData(['crm-actor-support', 'actor-2'], snapshot());
  if (change === 'missing' || change === 'promoted') {
    act(() => client.setQueryData(['crm-actor-support', 'actor-1'], snapshot(change === 'missing' ? [] : [{ ...firstDocument, status: 'promoted' }])));
  }
  rerenderDocuments(change === 'owner' ? 'actor-2' : 'actor-1', change !== 'permission');
  await userEvent.click(confirm);
  expect(within(confirmation).getByRole('alert')).toBeInTheDocument();
  expect(deleteActorDocument).not.toHaveBeenCalled();
});

it('ne propose pas la suppression aux lecteurs ni pour un document transféré', async () => {
  const { client } = renderDocuments({ canWrite: false });
  expect(screen.getByRole('button', { name: 'Supprimer Devis.pdf' })).toBeDisabled();
  act(() => client.setQueryData(['crm-actor-support', 'actor-1'], snapshot([{ ...firstDocument, status: 'promoted' }])));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Supprimer Devis.pdf' })).not.toBeInTheDocument());
});

it('conserve une erreur récupérable et bloque les doubles activations avant le rendu busy', async () => {
  let resolveDelete!: () => void;
  jest.mocked(deleteActorDocument).mockRejectedValueOnce(new Error('Stockage indisponible'))
    .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveDelete = resolve; }));
  const { client } = renderDocuments();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const { confirmation, confirm } = await requestDeletion();
  await userEvent.click(confirm);
  expect(await within(confirmation).findByRole('alert')).toHaveTextContent('Stockage indisponible');
  expect(invalidate).not.toHaveBeenCalled();
  act(() => { fireEvent.click(confirm); fireEvent.click(confirm); });
  await waitFor(() => expect(deleteActorDocument).toHaveBeenCalledTimes(2));
  expect(confirm).toHaveAttribute('aria-disabled', 'true');
  expect(invalidate).not.toHaveBeenCalled();
  await act(async () => resolveDelete());
  await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
});

it.each([false, true])('après rafraîchissement tardif, déplace le focus vers le document voisin (Sheet=%s)', async (nested) => {
  const { client, onClose, onDrawerClose } = renderDocuments({ nested });
  const { confirm } = await requestDeletion();
  await userEvent.click(confirm);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Supprimer le document' })).not.toBeInTheDocument());
  act(() => client.setQueryData(['crm-actor-support', 'actor-1'], snapshot([secondDocument])));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ouvrir' })).toHaveFocus());
  expect(onClose).not.toHaveBeenCalled();
  expect(onDrawerClose).not.toHaveBeenCalled();
});
