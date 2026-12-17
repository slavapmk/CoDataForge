/**
 * UI-only state (Zustand). Data state lives in Dexie (useLiveQuery);
 * network state in TanStack Query. Keep this store small on purpose.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { resolveBrowserTheme, type Theme } from './theme';

export type { Theme } from './theme';

function initialTheme(): Theme {
  if (typeof window === 'undefined') return 'dark';
  const savedTheme = window.localStorage.getItem('codataforge.theme');
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  return resolveBrowserTheme(savedTheme, prefersDark);
}

interface UiState {
  theme: Theme;
  setTheme: (t: Theme) => void;
  /** Selected example ids in the data grid (bulk operations). */
  selection: Set<string>;
  setSelection: (ids: Set<string>) => void;
  clearSelection: () => void;
  /** Example id open in the inspector panel. */
  inspectorId: string | null;
  setInspectorId: (id: string | null) => void;
  /** True while the inspector holds unsaved draft edits. */
  inspectorDirty: boolean;
  setInspectorDirty: (dirty: boolean) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: initialTheme(),
      setTheme: (theme) => {
        if (typeof window !== 'undefined') window.localStorage.setItem('codataforge.theme', theme);
        set({ theme });
      },
      selection: new Set<string>(),
      setSelection: (selection) => set({ selection }),
      clearSelection: () => set({ selection: new Set() }),
      inspectorId: null,
      setInspectorId: (inspectorId) => set({ inspectorId }),
      inspectorDirty: false,
      setInspectorDirty: (inspectorDirty) => set({ inspectorDirty }),
      commandPaletteOpen: false,
      setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
    }),
    {
      name: 'codataforge-ui',
      partialize: (s) => ({ theme: s.theme }),
    },
  ),
);
