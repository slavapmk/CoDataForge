import { describe, expect, it, vi } from 'vitest';
import { applyThemePreference } from './themePreference';

describe('applyThemePreference', () => {
  it('persists an authenticated choice after applying it locally', async () => {
    const setTheme = vi.fn();
    const save = vi.fn().mockResolvedValue({ theme: 'light' });

    await applyThemePreference('light', 'dark', 'user-1', setTheme, save);

    expect(setTheme).toHaveBeenCalledExactlyOnceWith('light');
    expect(save).toHaveBeenCalledExactlyOnceWith('light');
  });

  it('keeps an unauthenticated choice local', async () => {
    const setTheme = vi.fn();
    const save = vi.fn();

    await applyThemePreference('light', 'dark', null, setTheme, save);

    expect(setTheme).toHaveBeenCalledExactlyOnceWith('light');
    expect(save).not.toHaveBeenCalled();
  });

  it('restores the previous local choice when account persistence fails', async () => {
    const setTheme = vi.fn();
    const save = vi.fn().mockRejectedValue(new Error('request failed'));

    await expect(applyThemePreference('light', 'dark', 'user-1', setTheme, save)).rejects.toThrow('request failed');

    expect(setTheme.mock.calls).toEqual([['light'], ['dark']]);
    expect(save).toHaveBeenCalledExactlyOnceWith('light');
  });
});
