import { describe, expect, it } from 'vitest';
import { resolveBrowserTheme } from './theme';

describe('resolveBrowserTheme', () => {
  it('uses an explicit saved browser choice before the system preference', () => {
    expect(resolveBrowserTheme('light', true)).toBe('light');
    expect(resolveBrowserTheme('dark', false)).toBe('dark');
  });

  it('uses the system preference when no valid browser choice is saved', () => {
    expect(resolveBrowserTheme(null, true)).toBe('dark');
    expect(resolveBrowserTheme(undefined, false)).toBe('light');
    expect(resolveBrowserTheme('system', false)).toBe('light');
  });
});
