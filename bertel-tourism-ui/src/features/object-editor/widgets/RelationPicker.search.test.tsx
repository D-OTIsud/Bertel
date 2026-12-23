import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { listExplorerCards } from '../../../services/rpc';
import { RelationPicker } from './RelationPicker';

jest.mock('../../../services/rpc', () => ({ listExplorerCards: jest.fn() }));
jest.mock('../../../store/session-store', () => ({
  useSessionStore: (select: (s: { langPrefs: string[] }) => unknown) => select({ langPrefs: ['fr'] }),
}));

const rpc = jest.mocked(listExplorerCards);
const typeSearch = (value:string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
const advance = async () => {
  await act(async () => { await jest.advanceTimersByTimeAsync(250); });
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
};
let client: QueryClient;
const onPick = jest.fn();
beforeEach(() => {
  jest.useFakeTimers();
  onPick.mockClear();
  rpc.mockReset().mockResolvedValue([{ id:'a', name:'Alpha', type:'HOT' }]);
  client = new QueryClient({defaultOptions:{ queries:{ retry:false, gcTime:Infinity } }});
  render(<QueryClientProvider client={client}><RelationPicker currentObjectId="self" onPick={onPick}/></QueryClientProvider>);
});
afterEach(() => { client.clear(); jest.useRealTimers(); });

it('does not report zero matches before the first request', () => {
  typeSearch('Al');
  expect(rpc).not.toHaveBeenCalled();
  expect(screen.queryByText('Aucune fiche trouvée.')).toBeNull();
  expect(screen.getByText('Recherche…')).toBeTruthy();
});
it.each(['Beta', ''])('never offers an old link after the input becomes "%s"', async next => {
  typeSearch('Alpha');
  await advance();
  expect(screen.getByText('Alpha')).toBeTruthy();
  typeSearch(next);
  const stale = screen.queryByText('Alpha');
  if (stale) fireEvent.click(stale);
  expect(onPick).not.toHaveBeenCalled();
  expect(stale).toBeNull();
});
it('distinguishes a failed search from a valid empty result', async () => {
  rpc.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([{ id:'b', name:'Beta', type:'HOT' }]);
  typeSearch('Beta');
  await advance();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Aucune fiche trouvée.')).toBeNull();
  expect(screen.getByText(/indisponible|[ée]chou|erreur|impossible/i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  await advance();
  expect(screen.getByText('Beta')).toBeTruthy();
  expect(rpc).toHaveBeenCalledTimes(2);
});
it('still reports a real empty response', async () => {
  rpc.mockResolvedValueOnce([]);
  typeSearch('Beta');
  await advance();
  expect(screen.getByText('Aucune fiche trouvée.')).toBeTruthy();
});
