import { describe, expect, it, vi } from 'vitest';
import { ThemePreferenceCoordinator } from './themePreference';
import type { Theme } from './theme';

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function setup(user: string | null = 'user-a', initial: Theme = 'dark') {
  const coordinator = new ThemePreferenceCoordinator();
  let theme = initial;
  const set = vi.fn((value: Theme) => { theme = value; });
  const save = vi.fn((_value: Theme): Promise<unknown> => Promise.resolve());
  const fail = vi.fn();
  const unmount = coordinator.mount(user, initial);
  const choose = (value: Theme, id = user) => coordinator.choose(value, theme, id, set, save, fail);
  return { coordinator, choose, set, save, fail, unmount, theme: () => theme };
}

describe('theme preference coordination', () => {
  it('serializes and coalesces choices from all surfaces, suppressing an obsolete failure', async () => {
    const s = setup();
    const first = deferred(); const last = deferred();
    s.save.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
    const settings = s.choose; const header = s.choose; const topBar = s.choose; const palette = s.choose;
    settings('light'); header('dark'); topBar('light'); palette('dark');
    expect(s.save.mock.calls).toEqual([['light']]);
    first.reject(new Error('offline')); await flush();
    expect(s.theme()).toBe('dark');
    expect(s.fail).not.toHaveBeenCalled();
    expect(s.save.mock.calls).toEqual([['light'], ['dark']]);
    last.resolve(); await flush();
    expect(s.theme()).toBe('dark');
    expect(s.coordinator.getFailure()).toBe(false);
  });

  it('preserves the last light choice after the first light request fails', async () => {
    const s = setup(); const first = deferred(); const last = deferred();
    s.save.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
    s.choose('light'); s.choose('dark'); s.choose('light');
    first.reject(new Error('offline')); await flush();
    expect(s.save.mock.calls).toEqual([['light'], ['light']]);
    expect(s.theme()).toBe('light');
    expect(s.fail).not.toHaveBeenCalled();
    last.resolve(); await flush();
    expect(s.theme()).toBe('light');
  });

  it('keeps pending work when surfaces are replaced in the same commit', async () => {
    const s = setup(); const first = deferred();
    s.save.mockReturnValueOnce(first.promise);
    s.choose('light'); s.choose('dark');
    s.unmount();
    const unmount = s.coordinator.mount('user-a', 'dark');
    await flush(); first.resolve(); await flush();
    expect(s.save.mock.calls).toEqual([['light'], ['dark']]);
    unmount();
  });

  it('waits for a delayed success and rolls the latest failure back to the confirmed theme', async () => {
    const s = setup(); const first = deferred(); const last = deferred();
    s.save.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
    s.choose('light'); s.choose('dark');
    expect(s.save).toHaveBeenCalledTimes(1);
    first.resolve(); await flush();
    expect(s.save.mock.calls).toEqual([['light'], ['dark']]);
    last.reject(new Error('offline')); await flush();
    expect(s.theme()).toBe('light');
    expect(s.fail).toHaveBeenCalledTimes(1);
    expect(s.coordinator.getFailure()).toBe(true);
    s.choose('dark');
    expect(s.coordinator.getFailure()).toBe(false);
  });

  it('discards queued work and ignores old failures after switching accounts', async () => {
    const s = setup(); const old = deferred();
    s.save.mockReturnValueOnce(old.promise);
    s.choose('light'); s.choose('dark');
    s.unmount(); await flush();
    const unmountB = s.coordinator.mount('user-b', 'light');
    s.coordinator.choose('dark', 'light', 'user-b', s.set, s.save, s.fail);
    old.reject(new Error('offline')); await flush();
    expect(s.save.mock.calls).toEqual([['light'], ['dark']]);
    expect(s.theme()).toBe('dark');
    expect(s.fail).not.toHaveBeenCalled();
    unmountB();
  });

  it('keeps guest choices local', () => {
    const s = setup(null);
    s.choose('light');
    expect(s.theme()).toBe('light');
    expect(s.save).not.toHaveBeenCalled();
  });
});
