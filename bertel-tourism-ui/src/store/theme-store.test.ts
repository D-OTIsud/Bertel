import { defaultThemeSettings } from '../lib/theme';

function openStore(demoMode: boolean) {
  jest.resetModules();
  jest.doMock('../lib/env', () => ({ env: { demoMode } }));
  return jest.requireActual<typeof import('./theme-store')>('./theme-store').useThemeStore;
}

afterEach(() => {
  localStorage.removeItem('bertel-theme-store-v2');
  jest.dontMock('../lib/env');
});

it('réserve le bleu pétrole à la démo et préserve le thème enregistré', () => {
  const store = openStore(true);
  expect(store.getState().theme.primaryColor).toBe('#0F6885');
  store.getState().setTheme({ primaryColor: '#734245' });
  const restored = openStore(true);
  expect(restored.getState().theme.primaryColor).toBe('#734245');
  restored.getState().resetTheme();
  expect(restored.getState().theme.primaryColor).toBe('#0F6885');
});

it('conserve le thème de la plateforme hors démonstration', () => {
  expect(openStore(false).getState().theme).toEqual(defaultThemeSettings);
});
