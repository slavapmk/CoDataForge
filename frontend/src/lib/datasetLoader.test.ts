import { describe, expect, it, vi } from 'vitest';
import { DatasetLoader } from './datasetLoader';
function deferred<T>() { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
type Page = { items: string[]; next_cursor: string | null };
const page = (item: string, next_cursor: string | null = null): Page => ({ items: [item], next_cursor });
describe('dataset loading lifecycle', () => {
  it('ignores reverse-order responses and errors across filter changes', async () => {
    const requests = Array.from({ length: 5 }, () => deferred<Page>());
    const fetch = vi.fn().mockImplementation(() => requests[fetch.mock.calls.length - 1].promise);
    const loader = new DatasetLoader<string, string>(fetch);
    const pending = ['search', 'status', 'trash', 'project', 'latest'].map((key) => loader.start(key, key));
    requests[4].resolve(page('latest', 'next')); await pending[4];
    requests[3].reject(new Error('obsolete')); requests[2].resolve(page('trash')); requests[1].resolve(page('status')); requests[0].resolve(page('search')); await Promise.all(pending);
    expect(loader.snapshot()).toMatchObject({ key: 'latest', items: ['latest'], cursor: 'next', loading: false, error: null });
  });
  it('clears old rows during a delayed filter change and ignores old pagination', async () => {
    const more = deferred<Page>(); const filtered = deferred<Page>();
    const fetch = vi.fn().mockResolvedValueOnce(page('old', 'cursor')).mockReturnValueOnce(more.promise).mockReturnValueOnce(filtered.promise);
    const loader = new DatasetLoader<string, string>(fetch); await loader.start('old', 'old');
    const append = loader.load(true); expect(fetch).toHaveBeenLastCalledWith('old', 'cursor');
    const next = loader.start('new', 'new'); expect(loader.snapshot()).toMatchObject({ items: [], cursor: null, loading: true });
    more.resolve(page('old page')); await append; expect(loader.snapshot()).toMatchObject({ items: [], cursor: null, loading: true });
    filtered.resolve(page('new')); await next; expect(loader.snapshot()).toMatchObject({ items: ['new'], loading: false });
  });
  it('surfaces initial and pagination errors and retries the correct cursor', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('initial')).mockResolvedValueOnce(page('one', 'next')).mockRejectedValueOnce(new Error('page')).mockResolvedValueOnce(page('two'));
    const loader = new DatasetLoader<string, string>(fetch); await loader.start('key', 'filter');
    expect(loader.snapshot()).toMatchObject({ items: [], error: new Error('initial'), loading: false, failedAppend: false });
    await loader.load(); await loader.load(true);
    expect(loader.snapshot()).toMatchObject({ items: ['one'], cursor: 'next', error: new Error('page'), failedAppend: true });
    await loader.load(true); expect(fetch).toHaveBeenLastCalledWith('filter', 'next');
    expect(loader.snapshot()).toMatchObject({ items: ['one', 'two'], cursor: null, error: null, loading: false });
  });
  it('prevents duplicate pagination and retains loaded rows on refresh failure', async () => {
    const delayed = deferred<Page>(); const fetch = vi.fn().mockResolvedValueOnce(page('one', 'next')).mockReturnValueOnce(delayed.promise).mockRejectedValueOnce(new Error('refresh'));
    const loader = new DatasetLoader<string, string>(fetch); await loader.start('key', 'filter');
    const append = loader.load(true); await loader.load(true); expect(fetch).toHaveBeenCalledTimes(2);
    loader.invalidate(); delayed.resolve(page('stale')); await append; await loader.load();
    expect(loader.snapshot()).toMatchObject({ items: ['one'], error: new Error('refresh'), loading: false });
  });
});
