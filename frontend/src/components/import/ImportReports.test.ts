// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, jobsApi, type ServerJob } from '@/lib/api';
import { ImportReports } from './ImportReports';
import { completedReceipts, createReceipt, readReceipt, saveReceipt } from './importPayload';
import { clearImportPollBudget } from './importPollBudget';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe('completed import report receipts', () => {
  it('restores terminal outcomes only for the same user and project', () => {
    const storage = memoryStorage();
    saveReceipt(storage, { ...createReceipt('u', 'p', 'partial'), jobId: 'partial', state: 'succeeded', imported: 2, errorCount: 120 });
    saveReceipt(storage, { ...createReceipt('u', 'p', 'empty'), jobId: 'empty', state: 'succeeded', imported: 0, errorCount: 0 });
    saveReceipt(storage, { ...createReceipt('u', 'p', 'running'), jobId: 'running', state: 'running' });
    saveReceipt(storage, { ...createReceipt('other', 'p', 'other'), jobId: 'other', state: 'succeeded' });
    saveReceipt(storage, { ...createReceipt('u', 'other', 'other'), jobId: 'other-project', state: 'succeeded' });
    expect(completedReceipts(storage, 'u', 'p').map((r) => r.jobId)).toEqual(['partial', 'empty']);
    expect(completedReceipts(storage, null, 'p')).toEqual([]);
    expect(completedReceipts(storage, 'other', 'p').map((r) => r.jobId)).toEqual(['other']);
  });
});

describe('ImportReports recovery action', () => {
  let root: Root;
  let host: HTMLDivElement;
  let data: Map<string, string>;
  beforeEach(() => {
    clearImportPollBudget('u', 'p');
    vi.useFakeTimers();
    data = new Map([['codataforge.locale', 'en']]);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      get length() { return data.size; }, key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key),
    } });
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() } });
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('resumes a paused stored receipt from the visible mounted report action after reload', async () => {
    const receipt = { ...createReceipt('u', 'p', 'persisted'), jobId: 'persisted-job', state: 'running' as const };
    saveReceipt(localStorage, receipt);
    const running: ServerJob = { id: receipt.jobId, project_id: 'p', kind: 'import', state: 'running', progress: 40, report: {}, error_code: null, created_at: '', updated_at: '', finished_at: null };
    const finished: ServerJob = { ...running, state: 'succeeded', report: { imported: 4, error_count: 0 } };
    const get = vi.spyOn(jobsApi, 'get').mockImplementation(async () => get.mock.calls.length <= 60 ? running : finished);
    await act(async () => root.render(createElement(ImportReports, { userId: 'u', projectId: 'p' })));
    await act(async () => { await vi.runAllTimersAsync(); });
    expect(get).toHaveBeenCalledTimes(60);
    const retry = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Retry');
    expect(retry).toBeTruthy();
    await act(async () => retry!.click());
    await act(async () => { await vi.runAllTimersAsync(); });
    expect(get).toHaveBeenCalledTimes(61);
    expect(host.textContent).toContain('Imported 4 examples; 0 rows failed.');
  });

  it.each([404, 503])('keeps the same stored job available to resume after HTTP %s', async (status) => {
    const receipt = { ...createReceipt('u', 'p', `http-${status}`), jobId: `job-${status}`, state: 'running' as const };
    saveReceipt(localStorage, receipt);
    const finished: ServerJob = { id: receipt.jobId!, project_id: 'p', kind: 'import', state: 'succeeded', progress: 100, report: { imported: 1, error_count: 0 }, error_code: null, created_at: '', updated_at: '', finished_at: '' };
    const get = vi.spyOn(jobsApi, 'get').mockRejectedValueOnce(new ApiError(status, {}, 'request failed')).mockResolvedValue(finished);
    await act(async () => root.render(createElement(ImportReports, { userId: 'u', projectId: 'p' })));
    expect(host.textContent).toContain('Import status checks paused.');
    expect(readReceipt(localStorage, 'u', 'p', `http-${status}`)?.state).toBe('running');
    const retry = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Retry')!;
    await act(async () => retry.click());
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls.map(([id]) => id)).toEqual([receipt.jobId, receipt.jobId]);
    expect(readReceipt(localStorage, 'u', 'p', `http-${status}`)?.state).toBe('succeeded');
  });
});
