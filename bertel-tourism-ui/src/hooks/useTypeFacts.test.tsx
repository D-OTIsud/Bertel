import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTypeFacts } from './useTypeFacts';
import { fetchTypeFactRows, type TypeFactRows } from '../services/explorer-type-facts';
import { useSessionStore } from '../store/session-store';
import type { ObjectCard } from '../types/domain';

jest.mock('../services/explorer-type-facts', () => ({
  ...jest.requireActual('../services/explorer-type-facts'),
  fetchTypeFactRows: jest.fn(),
}));

const fetchMock = fetchTypeFactRows as jest.MockedFunction<typeof fetchTypeFactRows>;
const iti = (id: string): ObjectCard => ({ id, type: 'ITI', name: id }) as ObjectCard;
const result = (ids: string[], km: number): TypeFactRows => ({
  fmaIds: [], itiIds: ids, fma: [], occurrences: [],
  iti: ids.map((object_id) => ({ object_id, distance_km: km, duration_min: 60 })),
});

function setup(cards: ObjectCard[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(({ list }) => useTypeFacts(list), {
    initialProps: { list: cards },
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

afterEach(() => act(() => useSessionStore.setState(useSessionStore.getInitialState(), true)));

it('garde les faits pendant qu’une page de plus se charge', async () => {
  useSessionStore.setState({ userId: 'u1', orgId: 'ORG-A' });
  fetchMock.mockResolvedValueOnce(result(['a'], 4)).mockReturnValueOnce(new Promise(() => {}));
  const hook = setup([iti('a')]);
  await waitFor(() => expect(hook.result.current.a).toBeDefined());
  hook.rerender({ list: [iti('a'), iti('b')] });
  expect(hook.result.current.a).toBeDefined();
});

it('ne reporte rien d’une organisation à l’autre', async () => {
  useSessionStore.setState({ userId: 'u1', orgId: 'ORG-A' });
  fetchMock.mockResolvedValueOnce(result(['a'], 4)).mockReturnValueOnce(new Promise(() => {}));
  const hook = setup([iti('a')]);
  await waitFor(() => expect(hook.result.current.a).toBeDefined());
  act(() => useSessionStore.setState({ orgId: 'ORG-B' }));
  expect(hook.result.current).toEqual({});
});
