import { hydrateRoot } from 'react-dom/client';
import { TextEncoder } from 'node:util';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSessionStore } from '@/store/session-store';
import SettingsPage from './SettingsPage';

jest.mock('./RefCatalogAdmin', () => ({ RefCatalogAdmin: () => null }));
jest.mock('./ThesaurusAdmin', () => ({ ThesaurusAdmin: () => null }));
jest.mock('@/features/settings/MfaSettings', () => ({ MfaSettings: () => null }));
jest.mock('@/features/settings/ProfileEditModal', () => ({ ProfileEditModal: () => null }));

it('remonte en haut de la page quand on change de rubrique', async () => {
  useSessionStore.setState({ role: 'tourism_agent', status: 'ready', userId: 'agent', orgId: null, adminRank: null });
  window.history.replaceState(null, '', '/settings?section=preferences');
  render(<QueryClientProvider client={new QueryClient()}><main><SettingsPage /></main></QueryClientProvider>);
  const scrollTo = jest.fn();
  Object.assign(screen.getByRole('main'), { scrollTo });

  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /Mentions légales/ })[0]); });

  expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
});

it('ouvre la rubrique d’un lien direct sans écart entre le serveur et le navigateur', async () => {
  useSessionStore.setState({ role: 'tourism_agent', status: 'ready', userId: 'agent', orgId: null, adminRank: null });
  const tree = <QueryClientProvider client={new QueryClient()}><SettingsPage /></QueryClientProvider>;
  // Le rendu serveur de React réclame ces API absentes de jsdom.
  // Le port réel de Node garderait Jest ouvert ; renderToString n'en a pas besoin.
  Object.assign(globalThis, { TextEncoder, MessageChannel: class { port1 = {}; port2 = { postMessage: () => undefined }; } });
  const { renderToString } = jest.requireActual<typeof import('react-dom/server')>('react-dom/server');
  window.history.replaceState(null, '', '/settings'); // le serveur ne voit pas l’adresse du navigateur
  const container = document.body.appendChild(document.createElement('main'));
  container.innerHTML = renderToString(tree);
  window.history.replaceState(null, '', '/settings?section=session');
  const mismatches: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot> | null = null;
  await act(async () => { root = hydrateRoot(container, tree, { onRecoverableError: (error) => mismatches.push(error) }); });
  expect(mismatches).toEqual([]);
  expect(within(container).getByRole('heading', { level: 2, name: 'Session & rôle' })).toBeInTheDocument();
  act(() => root?.unmount());
  container.remove();
});
