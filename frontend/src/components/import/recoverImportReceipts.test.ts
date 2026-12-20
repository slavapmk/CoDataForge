import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerJob } from '@/lib/api';
import { createReceipt, readReceipt, saveReceipt } from './importPayload';
import { recoverImportReceipts, saveObservedJob } from './recoverImportReceipts';
import { clearImportPollBudget } from './importPollBudget';

function storage(): Storage {
  const data = new Map<string, string>();
  return { get length() { return data.size; }, clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null, key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => { data.delete(k); }, setItem: (k, v) => { data.set(k, v); } };
}
function job(id: string, state: ServerJob['state']): ServerJob {
  return { id, project_id: 'p', kind: 'import', state, progress: 50, report: { imported: 2, error_count: 120 }, error_code: null, created_at: '', updated_at: '', finished_at: null };
}
describe('import receipt recovery', () => {
  beforeEach(() => { clearImportPollBudget('u', 'p'); vi.useFakeTimers(); vi.stubGlobal('window', { setTimeout, clearTimeout, dispatchEvent: () => true }); vi.stubGlobal('sessionStorage', storage()); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it('checks only active receipts for this account and project, and saves a terminal report', async () => {
    const db = storage();
    for (const [u, p, id, state] of [['u','p','a','running'], ['u','p','b','succeeded'], ['other','p','c','running'], ['u','other','d','queued']] as const)
      saveReceipt(db, { ...createReceipt(u,p,id), jobId: id, state });
    const get = vi.fn().mockResolvedValue(job('a','succeeded'));
    const stop = recoverImportReceipts(db, 'u', 'p', get, vi.fn());
    await vi.runAllTimersAsync();
    expect(get.mock.calls.map(([id]) => id)).toEqual(['a']);
    expect(readReceipt(db, 'u', 'p', 'a')).toMatchObject({ state: 'succeeded', imported: 2, errorCount: 120 });
    stop();
  });
  it('bounds polling and stops timers on cleanup', async () => {
    const db = storage(); saveReceipt(db, { ...createReceipt('u','p','a'), jobId: 'a', state: 'queued' });
    const get = vi.fn().mockResolvedValue(job('a','running')); const paused = vi.fn();
    const stop = recoverImportReceipts(db, 'u', 'p', get, paused);
    await vi.runAllTimersAsync();
    expect(get).toHaveBeenCalledTimes(60); expect(paused).toHaveBeenCalledOnce(); stop();
    get.mockClear();
    clearImportPollBudget('u', 'p');
    const stopAgain = recoverImportReceipts(db, 'u', 'p', get, paused);
    await Promise.resolve(); stopAgain(); await vi.runAllTimersAsync();
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('rotates a backlog larger than the request budget across reloads', async () => {
    const db = storage();
    for (let i = 0; i < 65; i++) saveReceipt(db, { ...createReceipt('u','p',String(i)), jobId: String(i), state: 'running' });
    const get = vi.fn(async (id: string) => job(id, 'running'));
    recoverImportReceipts(db, 'u', 'p', get, vi.fn());
    await vi.runAllTimersAsync();
    expect(get).toHaveBeenCalledTimes(60);
    get.mockClear();
    clearImportPollBudget('u', 'p');
    const stop = recoverImportReceipts(db, 'u', 'p', get, vi.fn());
    await Promise.resolve();
    expect(get.mock.calls[0][0]).toBe('60');
    stop();
  });
  it('does not save a response from another project or after cleanup', async () => {
    const db = storage(); saveReceipt(db, { ...createReceipt('u','p','a'), jobId: 'a', state: 'running' });
    let resolve!: (value: ServerJob) => void;
    const stop = recoverImportReceipts(db, 'u', 'p', () => new Promise((r) => { resolve = r; }), vi.fn());
    stop(); resolve(job('a','succeeded')); await Promise.resolve();
    expect(readReceipt(db, 'u', 'p', 'a')?.state).toBe('running');
    const paused = vi.fn();
    recoverImportReceipts(db, 'u', 'p', async () => ({ ...job('a','succeeded'), project_id: 'other' }), paused);
    await vi.runAllTimersAsync();
    expect(readReceipt(db, 'u', 'p', 'a')?.state).toBe('running'); expect(paused).toHaveBeenCalledOnce();
  });
  it('rejects delayed active responses after a terminal result or a replacement attempt', async () => {
    const db = storage();
    const receipt = { ...createReceipt('u', 'p', 'a'), jobId: 'a', state: 'running' as const };
    saveReceipt(db, receipt);
    let resolve!: (value: ServerJob) => void;
    const stop = recoverImportReceipts(db, 'u', 'p', () => new Promise((r) => { resolve = r; }), vi.fn());
    expect(saveObservedJob(db, receipt, job('a', 'succeeded'))).toBe(true);
    resolve(job('a', 'running')); await Promise.resolve();
    expect(readReceipt(db, 'u', 'p', 'a')).toMatchObject({ state: 'succeeded', errorCount: 120 });
    expect(saveObservedJob(db, receipt, job('a', 'running'))).toBe(false);
    const replacement = { ...createReceipt('u', 'p', 'a'), jobId: 'b', state: 'queued' as const };
    saveReceipt(db, replacement);
    expect(saveObservedJob(db, receipt, job('a', 'succeeded'))).toBe(false);
    expect(readReceipt(db, 'u', 'p', 'a')).toMatchObject({ jobId: 'b', state: 'queued' });
    stop();
  });
});
