import { beforeEach, describe, expect, it, vi } from 'vitest';

const { list, get } = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('@/lib/api', () => ({ conversationsApi: { list, get } }));

import { scanServerDuplicates } from './serverQuality';

describe('scanServerDuplicates', () => {
  beforeEach(() => { list.mockReset(); get.mockReset(); });

  it('streams two pages and detects exact records across their boundary', async () => {
    list.mockResolvedValueOnce({ items: [{ id: 'a', project_id: 'p' }, { id: 'b', project_id: 'p' }], next_cursor: 'next' })
      .mockResolvedValueOnce({ items: [{ id: 'c', project_id: 'p' }], next_cursor: null });
    get.mockImplementation(async (_project: string, id: string) => ({
      id,
      data: id === 'a' ? { messages: [{ role: 'user', content: 'same' }], type: 'sft' }
        : id === 'c' ? { type: 'sft', messages: [{ content: 'same', role: 'user' }] }
          : { messages: [{ role: 'user', content: 'different' }], type: 'sft' },
    }));
    const progress: Array<[number, number]> = [];
    const result = await scanServerDuplicates('p', (value) => progress.push([value.loaded, value.total]));
    expect(list).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ groups: [{ ids: ['a', 'c'], preview: 'same' }], scanned: 3, incomplete: false, limit: undefined });
    expect(progress.at(-1)).toEqual([3, 3]);
  });

  it('ignores a late page result after the scan is aborted', async () => {
    let finish!: (value: unknown) => void;
    list.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const controller = new AbortController();
    const progress = vi.fn();
    const scan = scanServerDuplicates('A', progress, controller.signal);
    controller.abort();
    finish({ items: [{ id: 'late', project_id: 'A' }], next_cursor: null });
    await expect(scan).rejects.toMatchObject({ name: 'AbortError' });
    expect(get).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalled();
  });
});
