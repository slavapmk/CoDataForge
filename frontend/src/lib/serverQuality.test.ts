import { beforeEach, describe, expect, it, vi } from 'vitest';

const { list, get } = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('@/lib/api', () => ({ conversationsApi: { list, get } }));

import { scanServerDuplicates } from './serverQuality';

describe('scanServerDuplicates', () => {
  beforeEach(() => { list.mockReset(); get.mockReset(); });

  it('follows every cursor and groups full data independent of object key order', async () => {
    list.mockResolvedValueOnce({ items: [{ id: 'a', project_id: 'p' }, { id: 'b', project_id: 'p' }], next_cursor: 'b' })
      .mockResolvedValueOnce({ items: [{ id: 'c', project_id: 'p' }], next_cursor: null });
    get.mockImplementation(async (_project: string, id: string) => ({
      id,
      data: id === 'a' ? { messages: [{ role: 'user', content: 'hello' }], type: 'sft' }
        : id === 'b' ? { type: 'sft', messages: [{ content: 'hello', role: 'user' }] }
          : { messages: [{ role: 'user', content: 'different' }], type: 'sft' },
    }));
    const progress: number[] = [];
    const groups = await scanServerDuplicates('p', (value) => progress.push(value.loaded));
    expect(list).toHaveBeenCalledTimes(2);
    expect(groups).toEqual([{ ids: ['a', 'b'], preview: 'hello' }]);
    expect(progress).toEqual([3]);
  });
});
