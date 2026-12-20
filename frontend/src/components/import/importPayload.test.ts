import { describe, expect, it } from 'vitest';
import { createExample } from '@/engine/types';
import { createReceipt, getOrCreateReceipt, importRows, readReceipt, receiptStorageKey, saveReceipt } from './importPayload';

describe('server import payload and retry receipt', () => {
  it('keeps preference type and supported row metadata in canonical JSONL rows', () => {
    const example = createExample({
      projectId: 'project-a', type: 'preference', messages: [{ role: 'user', content: 'Choose' }],
      chosen: [{ role: 'assistant', content: 'A' }], rejected: [{ role: 'assistant', content: 'B' }],
      split: 'validation', tags: ['reviewed'], meta: { source: 'custom', batch: 7 },
    });
    const [row] = importRows([example]);
    expect(row).toMatchObject({ type: 'preference', split: 'validation', tags: ['reviewed'], meta: { source: 'custom', batch: 7 }, chosen: [{ role: 'assistant', content: 'A' }], rejected: [{ role: 'assistant', content: 'B' }] });
  });

  it('reuses the same attempt after a failed request and isolates account and project receipts', () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    const first = getOrCreateReceipt(storage, 'user-a', 'project-a', 'fingerprint');
    const retry = getOrCreateReceipt(storage, 'user-a', 'project-a', 'fingerprint');
    expect(retry.key).toBe(first.key);
    expect(readReceipt(storage, 'user-b', 'project-a', 'fingerprint')).toBeNull();
    expect(readReceipt(storage, 'user-a', 'project-b', 'fingerprint')).toBeNull();
    expect(values.get(receiptStorageKey('user-a', 'project-a', 'fingerprint'))).not.toContain('access_token');
    expect(values.get(receiptStorageKey('user-a', 'project-a', 'fingerprint'))).not.toContain('messages');
  });

  it('gives an explicit new attempt a new idempotency key', () => {
    const first = createReceipt('user-a', 'project-a', 'fingerprint');
    const next = createReceipt('user-a', 'project-a', 'fingerprint');
    expect(next.key).not.toBe(first.key);
  });

  it('persists partial outcomes with the same retry receipt', () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    const attempt = { ...createReceipt('user-a', 'project-a', 'fingerprint'), jobId: 'job-1', state: 'succeeded' as const, imported: 3, errorCount: 2 };
    saveReceipt(storage, attempt);
    expect(readReceipt(storage, 'user-a', 'project-a', 'fingerprint')).toMatchObject({ jobId: 'job-1', imported: 3, errorCount: 2 });
  });
});
