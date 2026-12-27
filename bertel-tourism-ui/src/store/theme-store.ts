import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { env } from '../lib/env';
import { coerceThemeSettings, defaultThemeSettings, type ThemeSettings } from '../lib/theme';

// La démo représente l’OTi du Sud et ne charge pas de thème depuis le serveur.
const initialTheme = env.demoMode ? { ...defaultThemeSettings, primaryColor: '#0F6885' } : defaultThemeSettings;

interface ThemeState {
  theme: ThemeSettings;
  setTheme: (nextTheme: Partial<ThemeSettings>) => void;
  resetTheme: () => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: initialTheme,
      setTheme: (nextTheme) =>
        set((state) => ({
          theme: coerceThemeSettings({
            ...state.theme,
            ...nextTheme,
          }),
        })),
      resetTheme: () => set({ theme: initialTheme }),
    }),
    {
      name: 'bertel-theme-store-v2',
      storage: createJSONStorage(() => localStorage),
      merge: (persisted, current) => {
        const persistedState = (persisted as Partial<ThemeState> | undefined) ?? {};
        return {
          ...current,
          ...persistedState,
          theme: coerceThemeSettings({ primaryColor: initialTheme.primaryColor, ...persistedState.theme }),
        };
      },
    },
  ),
);
