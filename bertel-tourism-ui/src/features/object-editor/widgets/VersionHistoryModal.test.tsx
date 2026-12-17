import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { VersionHistoryModal } from './VersionHistoryModal';
import type { ObjectVersionRow } from '../../../services/object-versions';

jest.mock('../../../services/object-versions', () => {
  const actual = jest.requireActual('../../../services/object-versions');
  return { ...actual, getObjectVersionSnapshot: jest.fn() };
});
import { getObjectVersionSnapshot } from '../../../services/object-versions';
const mockSnapshot = getObjectVersionSnapshot as jest.Mock;

const VERSIONS: ObjectVersionRow[] = [
  { versionNumber: 3, createdAt: '2026-06-17T10:00:00Z', createdByName: 'Alice', changeType: 'update', changeReason: '', changedFields: ['name'] },
  { versionNumber: 2, createdAt: '2026-06-16T09:00:00Z', createdByName: '', changeType: 'update', changeReason: '', changedFields: ['region_code'] },
  { versionNumber: 1, createdAt: '2026-06-15T08:00:00Z', createdByName: 'Bob', changeType: 'insert', changeReason: '', changedFields: [] },
];

function setup(overrides: Partial<React.ComponentProps<typeof VersionHistoryModal>> = {}) {
  const onClose = jest.fn();
  const onRestore = jest.fn();
  const props = { open: true, onClose, objectId: 'PCURUN0000000001', versions: VERSIONS,
    isLoading: false, canRestore: true, restoringVersion: null, onRestore, ...overrides };
  const view = render(<VersionHistoryModal {...props} />);
  return { ...view, props, onClose, onRestore };
}

const history = [5, 4, 3].map((versionNumber, i) => ({ ...VERSIONS[i], versionNumber }));
function disclosure(version: number) {
  return screen.getByRole('button', { name: 'Voir les changements de la version ' + version });
}
function expand(version: number) {
  const button = disclosure(version);
  button.focus();
  fireEvent.click(button);
  return within(button.closest<HTMLElement>('.version-row')!);
}
function pendingReads() {
  const reads: { resolve: (value: { name: string }) => void; reject: (error: Error) => void }[] = [];
  mockSnapshot.mockImplementation(() => new Promise((resolve, reject) => { reads.push({ resolve, reject }); }));
  return async (start: number, after: string | null, before: string) => {
    await act(async () => {
      if (after === null) reads[start].reject(new Error('Unavailable snapshot'));
      else reads[start].resolve({ name: after });
      reads[start + 1].resolve({ name: before });
    });
  };
}

describe('VersionHistoryModal', () => {
  it.each([false, true])('describes the dialog with its visible restore warning (loading %s)', (isLoading) => {
    const { onRestore } = setup({ isLoading });
    const dialog = screen.getByRole('dialog', { name: 'Versions / historique' });
    const warning = within(dialog).getByText('champs principaux uniquement').closest('p');
    expect(warning).toBeVisible();
    expect(dialog).toHaveAccessibleDescription(/champs principaux uniquement.*crée une nouvelle version/);
    expect(dialog).toHaveAttribute('aria-describedby', warning!.id);
    expect(onRestore).not.toHaveBeenCalled();
    expect(mockSnapshot).not.toHaveBeenCalled();
  });

  beforeEach(() => mockSnapshot.mockReset());

  it('renders a timeline row per version with number, author, and change type', () => {
    setup();
    expect(screen.getByText('v3')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getAllByText('Modification').length).toBeGreaterThan(0);
    expect(screen.getByText('Création')).toBeInTheDocument();
  });

  it('fetches both snapshots and renders the canonical diff when a version is expanded', async () => {
    mockSnapshot.mockImplementation((_id: string, n: number) =>
      Promise.resolve(n === 3 ? { name: 'New', region_code: 'RUN' } : { name: 'Old', region_code: 'RUN' }),
    );
    setup();
    fireEvent.click(screen.getByRole('button', { name: /Voir les changements de la version 3/i }));
    expect(await screen.findByText('name')).toBeInTheDocument();
    expect(screen.getByText('Old')).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
    expect(mockSnapshot).toHaveBeenCalledWith('PCURUN0000000001', 3);
    expect(mockSnapshot).toHaveBeenCalledWith('PCURUN0000000001', 2);
  });

  it('shows the canonical-only restore warning and fires onRestore', () => {
    const { onRestore } = setup();
    expect(screen.getByText(/champs principaux uniquement/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Restaurer la version 1/i }));
    expect(onRestore).toHaveBeenCalledWith(1);
  });

  it('disables restore with the supplied reason when canRestore is false', () => {
    setup({ canRestore: false, restoreDisabledReason: 'Lecture seule.' });
    const btn = screen.getByRole('button', { name: /Restaurer la version 1/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', 'Lecture seule.');
  });

  it('renders an empty state when there are no versions', () => {
    setup({ versions: [] });
    expect(screen.getByText(/Aucun historique/i)).toBeInTheDocument();
  });

  it.each([
    { oldFirst: false, oldFails: false }, { oldFirst: true, oldFails: false },
    { oldFirst: false, oldFails: true }, { oldFirst: true, oldFails: true },
  ])('02.4 preserves v4 when v5 settles first=$oldFirst and fails=$oldFails', async ({ oldFirst, oldFails }) => {
    const settle = pendingReads();
    const { onRestore, props } = setup({ versions: history });
    expand(5);
    const row = expand(4);
    expect(mockSnapshot.mock.calls).toEqual([5, 4, 4, 3].map(n => [props.objectId, n]));
    const old = () => settle(0, oldFails ? null : 'Five', 'Four');
    if (oldFirst) {
      await old();
      expect(row.getByText('Chargement du détail…')).toBeInTheDocument();
      expect(row.queryByText(/Impossible|Five/)).toBeNull();
    }
    await settle(2, 'Four', 'Three');
    if (!oldFirst) await old();
    expect(row.getByText('Three').parentElement).toHaveTextContent('Three→Four');
    expect(row.queryByText(/Five|Impossible|Chargement du détail/)).toBeNull();
    expect(disclosure(4)).toHaveFocus();
    expect(onRestore).not.toHaveBeenCalled();
    fireEvent.click(row.getByRole('button', { name: 'Restaurer la version 4' }));
    expect(onRestore.mock.calls).toEqual([[4]]);
  });

  it('keeps the active error after obsolete success and allows another read', async () => {
    const settle = pendingReads();
    const { onRestore } = setup({ versions: history });
    expand(5);
    const row = expand(4);
    await settle(2, null, 'Three');
    await settle(0, 'Five', 'Four');
    expect(row.getByText('Impossible de charger le détail de cette version.')).toBeInTheDocument();
    expand(4);
    expect(disclosure(4)).toHaveAttribute('aria-expanded', 'false');
    expand(4);
    await settle(4, 'Four', 'Three');
    expect(row.getByText('Four')).toBeInTheDocument();
    expect(row.queryByText(/Impossible/)).toBeNull();
    expect(onRestore).not.toHaveBeenCalled();
  });

  it.each(['collapse', 'switch'])('a second v5 read is independent after %s', async action => {
    const settle = pendingReads();
    const { onRestore } = setup({ versions: history });
    expand(5);
    expand(action === 'collapse' ? 5 : 4);
    const row = expand(5);
    await settle(0, 'Obsolete', 'Four');
    if (action === 'switch') await settle(2, null, 'Three');
    expect(row.getByText('Chargement du détail…')).toBeInTheDocument();
    await settle(action === 'collapse' ? 2 : 4, 'Current', 'Four');
    expect(row.getByText('Current')).toBeInTheDocument();
    expect(row.queryByText(/Obsolete|Impossible/)).toBeNull();
    expect(disclosure(5)).toHaveAttribute('aria-expanded', 'true');
    expect(onRestore).not.toHaveBeenCalled();
  });

  it.each(['close', 'object', 'predecessor'])('invalidates the comparison across %s changes', async transition => {
    const settle = pendingReads();
    const { props, rerender, onRestore } = setup({ versions: history });
    expect(mockSnapshot).not.toHaveBeenCalled();
    expand(5);
    const firstPair = [[props.objectId, 5], [props.objectId, 4]];
    expect(mockSnapshot.mock.calls).toEqual(firstPair);
    if (transition === 'close') rerender(<VersionHistoryModal {...props} open={false} />);
    const next = { ...props,
      objectId: transition === 'object' ? 'PCURUN0000000002' : props.objectId,
      versions: transition === 'predecessor' ? [history[0], history[2]] : history };
    rerender(<VersionHistoryModal {...next} />);
    // Invalidation alone may never start another read, even while the old pair is pending.
    expect(mockSnapshot.mock.calls).toEqual(firstPair);
    expect(onRestore).not.toHaveBeenCalled();
    expect(disclosure(5)).toHaveTextContent('Détail');
    expect(screen.queryByText(/Chargement du détail/)).toBeNull();
    const row = expand(5);
    const bothPairs = [...firstPair, [next.objectId, 5], [next.objectId, next.versions[1].versionNumber]];
    expect(mockSnapshot.mock.calls).toEqual(bothPairs);
    await settle(2, 'Current', 'Previous');
    await settle(0, 'Obsolete', 'Four');
    expect(row.getByText('Previous').parentElement).toHaveTextContent('Previous→Current');
    expect(row.queryByText('Obsolete')).toBeNull();
    expect(mockSnapshot.mock.calls).toEqual(bothPairs);
    expect(onRestore).not.toHaveBeenCalled();
  });

  it('reads only the current version after its predecessor disappears, with no reads on collapse', async () => {
    mockSnapshot.mockResolvedValue({ name: 'Current' });
    const { props, rerender, onRestore } = setup({ versions: history });
    const initial = expand(5);
    await initial.findByText('Aucun changement de champ principal.');
    const firstPair = [[props.objectId, 5], [props.objectId, 4]];
    rerender(<VersionHistoryModal {...props} versions={[history[0]]} />);
    expect(mockSnapshot.mock.calls).toEqual(firstPair);
    const only = expand(5);
    expect((await only.findByText('Current')).parentElement).toHaveTextContent('—→Current');
    expect(mockSnapshot.mock.calls).toEqual([...firstPair, [props.objectId, 5]]);
    expand(5);
    expect(mockSnapshot).toHaveBeenCalledTimes(3);
    expect(onRestore).not.toHaveBeenCalled();
  });

  it.each(['footer', 'escape'])('closing by %s invalidates pending details before the parent hides the modal', async action => {
    const settle = pendingReads();
    const { onClose, onRestore } = setup({ versions: history });
    expand(5);
    if (action === 'footer') fireEvent.click(screen.getByText('Fermer', { selector: 'button' }));
    else fireEvent.keyDown(disclosure(5), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(disclosure(5)).toHaveAttribute('aria-expanded', 'false');
    await settle(0, null, 'Four');
    expect(screen.queryByText(/Impossible|Chargement du détail/)).toBeNull();
    expect(onRestore).not.toHaveBeenCalled();
    expect(mockSnapshot).toHaveBeenCalledTimes(2);
  });


  it('ignores a late result after unmount without restoring anything', async () => {
    const settle = pendingReads();
    const { unmount, onRestore } = setup({ versions: history });
    expand(5);
    unmount();
    await settle(0, 'Five', 'Four');
    expect(onRestore).not.toHaveBeenCalled();
    expect(mockSnapshot).toHaveBeenCalledTimes(2);
  });

  it('uses the preceding listed version, reads the oldest once and preserves restore disablement', async () => {
    mockSnapshot.mockResolvedValue({ name: 'Same' });
    const { props, onRestore } = setup({ versions: [history[0], history[2]], restoringVersion: 3 });
    const recent = expand(5);
    expect(await recent.findByText('Aucun changement de champ principal.')).toBeInTheDocument();
    const oldest = expand(3);
    expect((await oldest.findByText('Same')).parentElement).toHaveTextContent('—→Same');
    expect(mockSnapshot.mock.calls).toEqual([5, 3, 3].map(n => [props.objectId, n]));
    for (const button of screen.getAllByRole('button', { name: /Restaurer la version/ })) expect(button).toBeDisabled();
    expect(onRestore).not.toHaveBeenCalled();
  });
});
