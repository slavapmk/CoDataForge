import { describe, expect, it } from 'vitest';
import { consumeShareTokenFromHash } from './shareContext';

describe('share link startup URL handling', () => {
  it('removes only the share parameter before router search updates', () => {
    const result = consumeShareTokenFromHash('/p/project/data?share=synthetic-token&ex=record&q=hello');

    expect(result.token).toBe('synthetic-token');
    expect(result.cleanHash).toBe('/p/project/data?ex=record&q=hello');
  });

  it('keeps unrelated hashes unchanged when no share token is present', () => {
    const hash = '/p/project/data?ex=record&q=hello';

    expect(consumeShareTokenFromHash(hash)).toEqual({ token: null, cleanHash: hash });
  });
});
