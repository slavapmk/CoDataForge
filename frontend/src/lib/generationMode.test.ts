import { describe, expect, it } from 'vitest';
import { localOnlyOperationsEnabled } from './generationMode';

describe('generation destination switching', () => {
  it('enables browser-backed operations only in the browser destination', () => {
    expect(localOnlyOperationsEnabled('local')).toBe(true);
    expect(localOnlyOperationsEnabled('server')).toBe(false);
  });

  it('restores browser-backed operations when switching back from the server', () => {
    let destination: 'local' | 'server' = 'server';
    expect(localOnlyOperationsEnabled(destination)).toBe(false);
    destination = 'local';
    expect(localOnlyOperationsEnabled(destination)).toBe(true);
  });
});
