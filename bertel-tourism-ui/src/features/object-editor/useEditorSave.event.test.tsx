import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getSupabaseClient } from '../../lib/supabase';
import { submitPendingChange } from '../../services/moderation';
import { useSessionStore } from '../../store/session-store';
import { cloneModules } from './editor-state';
import { allowAll, fullModulesFixture } from './sections/section-fixture.test-utils';
import { useEditorSave, type EditorSaveResult } from './useEditorSave';

jest.mock('../../lib/supabase', () => ({ getSupabaseClient: jest.fn(), getApiClient: jest.fn() }));
jest.mock('../../services/moderation', () => ({ submitPendingChange: jest.fn() }));
jest.mock('../../services/notification-delivery', () => ({ pingNotifyDrain: jest.fn() }));
jest.mock('../../services/write-compatibility', () => ({
  ...jest.requireActual('../../services/write-compatibility'),
  readWriteCompatibility: jest.fn(async () => ({
    compatible: true, clientVersion: 2, minimumClientVersion: 2, serverWriteContractVersion: 2,
  })),
}));

const objectId = 'FMA-RECURRENCE';
const session = useSessionStore.getState();
beforeEach(() => {
  jest.clearAllMocks();
  useSessionStore.setState({ demoMode: false });
});
afterEach(() => useSessionStore.setState(session));

function fixture() {
  const upsert = jest.fn().mockResolvedValue({ error: null });
  const insert = jest.fn().mockResolvedValue({ error: null });
  const remove = jest.fn(() => ({ eq: jest.fn().mockResolvedValue({ error: null }) }));
  const from = jest.fn((table: string) => {
    if (table === 'object_fma') return { upsert };
    if (table === 'object_fma_occurrence') return { insert, delete: remove };
    throw new Error(table);
  });
  jest.mocked(getSupabaseClient).mockReturnValue({ from } as never);
  const loaded = fullModulesFixture();
  loaded.event.occurrences = [
    { recordId: 'X', startAt: '2026-10-12T10:00:00Z', endAt: '', state: 'scheduled' },
    { recordId: 'Y', startAt: '2026-10-13T10:00:00Z', endAt: '', state: 'custom' },
  ];
  const baseline = cloneModules(loaded);
  const draft = cloneModules(loaded);
  draft.event.recurring = true;
  const client = new QueryClient();
  const view = renderHook(() => useEditorSave(objectId), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });

  async function save(direct = true) {
    const original = JSON.stringify({ loaded, draft, baseline });
    let outcome!: EditorSaveResult;
    await act(async () => {
      outcome = await view.result.current.save(['event'], allowAll, draft, {
        baseline, loadedEvent: loaded.event, canWriteCanonicalDirect: direct,
      });
    });
    expect(JSON.stringify({ loaded, draft, baseline })).toEqual(original);
    view.unmount();
    client.clear();
    return outcome;
  }
  return { upsert, from, remove, insert, loaded, baseline, draft, save };
}

it.each(['enable', 'pattern', 'disable', 'empty'])('leaves occurrence IDs and notes untouched for recurrence-only edits (%s)', async mode => {
  const { loaded, baseline, draft, from, upsert, save } = fixture();
  if (mode === 'pattern') {
    loaded.event.recurring = baseline.event.recurring = true;
    draft.event.recurrenceText = 'weekly';
  }
  if (mode === 'disable') {
    loaded.event.recurring = baseline.event.recurring = true;
    draft.event.recurring = false;
  }
  if (mode === 'empty') {
    for (const snapshot of [loaded, baseline, draft]) snapshot.event.occurrences = [];
  }
  expect(await save()).toMatchObject({ saved: ['event'], failed: [], submitted: [] });
  expect(from.mock.calls).toEqual([['object_fma']]);
  expect(upsert).toHaveBeenCalledWith({
    object_id: objectId, event_start_date: null, event_end_date: null,
    event_start_time: null, event_end_time: null, is_recurring: mode !== 'disable',
    recurrence_pattern: mode === 'pattern' ? 'weekly' : null,
  }, { onConflict: 'object_id' });
});

it.each(['startAt', 'endAt', 'state'] as const)('still dispatches a simultaneous %s change', async field => {
  const { draft, save, insert } = fixture();
  const value = field === 'state' ? 'cancelled' : '2026-10-12T11:00:00Z';
  draft.event.occurrences[0][field] = value;
  expect((await save()).saved).toEqual(['event']);
  const column = { startAt: 'start_at', endAt: 'end_at', state: 'state' }[field];
  expect(insert.mock.calls[0][0][0]).toMatchObject({ object_id: objectId, [column]: value });
});

it('does not acknowledge a rejected parent write', async () => {
  const { from, upsert, save } = fixture();
  upsert.mockResolvedValueOnce({ error: { code: '42501', message: 'refused' } });
  expect(await save()).toMatchObject({ saved: [], failed: [{ module: 'event' }] });
  expect(from.mock.calls).toEqual([['object_fma']]);
});

it('submits the original event for review without any direct write', async () => {
  const { from, draft, save } = fixture();
  expect(await save(false)).toMatchObject({ saved: [], submitted: ['event'] });
  expect(from).not.toHaveBeenCalled();
  expect(submitPendingChange).toHaveBeenCalledWith(expect.objectContaining({ payload: draft.event }));
});

it.each([
  ['startDate', 'event_start_date', '2026-10-10'],
  ['endDate', 'event_end_date', '2026-10-11'],
  ['startTime', 'event_start_time', '09:45'],
  ['endTime', 'event_end_time', '17:00'],
] as const)('saves a standalone %s edit without replacing any occurrences', async (field, column, value) => {
  const { draft, from, upsert, save } = fixture();
  draft.event.recurring = false;
  draft.event[field] = value;
  expect(await save()).toMatchObject({ saved: ['event'], failed: [] });
  expect(from.mock.calls).toEqual([['object_fma']]);
  expect(upsert).toHaveBeenCalledWith(
    expect.objectContaining({ object_id: objectId, [column]: value, is_recurring: false }),
    { onConflict: 'object_id' },
  );
});

it('does not drop an occurrence edit when changing the event time', async () => {
  const { draft, insert, save } = fixture();
  draft.event.recurring = false;
  draft.event.startTime = '09:45';
  draft.event.occurrences[1].state = 'cancelled';
  expect((await save()).saved).toEqual(['event']);
  expect(insert.mock.calls[0][0][1]).toMatchObject({ object_id: objectId, state: 'cancelled' });
});
