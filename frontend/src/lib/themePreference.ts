import type { Theme } from './theme';

/** Apply immediately, but restore the previous local choice if the account write fails. */
export async function applyThemePreference(
  next: Theme,
  current: Theme,
  userId: string | null,
  setTheme: (theme: Theme) => void,
  save: (theme: Theme) => Promise<unknown>,
): Promise<void> {
  setTheme(next);
  if (!userId) return;

  try {
    await save(next);
  } catch (error) {
    setTheme(current);
    throw error;
  }
}
