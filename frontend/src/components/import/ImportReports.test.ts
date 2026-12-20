import { describe, expect, it } from 'vitest';
import { completedReceipts, createReceipt, saveReceipt } from './importPayload';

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
