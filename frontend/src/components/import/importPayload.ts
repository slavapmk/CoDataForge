import type { Example } from '@/engine/types';
import { buildCanonicalRows, toJsonl } from '@/engine/exporters/jsonl';

export type ImportReceipt = {
  userId: string;
  projectId: string;
  fingerprint: string;
  key: string;
  jobId?: string;
  state?: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  imported?: number | null;
  errorCount?: number;
};

export function importRows(examples: Example[]) {
  const canonical = buildCanonicalRows(examples, {
    options: { framework: 'jsonl', datasetType: examples[0]?.type ?? 'sft', includeReasoning: true, stripPriorThinking: false, includeSystem: true, splitFiles: false, projectName: '' },
  });
  return canonical.map((row, index) => ({ ...row, type: examples[index].type, split: examples[index].split, tags: examples[index].tags, meta: examples[index].meta }));
}

export function importFingerprint(examples: Example[]) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(toJsonl(importRows(examples)))).then((digest) =>
    Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join(''),
  );
}

export function receiptStorageKey(userId: string, projectId: string, fingerprint: string) {
  return `codataforge.import.${encodeURIComponent(userId)}.${encodeURIComponent(projectId)}.${fingerprint}`;
}

export function readReceipt(storage: Pick<Storage, 'getItem'>, userId: string | null, projectId: string, fingerprint: string): ImportReceipt | null {
  if (!userId) return null;
  try {
    const raw = storage.getItem(receiptStorageKey(userId, projectId, fingerprint));
    if (!raw) return null;
    const value = JSON.parse(raw) as ImportReceipt;
    return value.userId === userId && value.projectId === projectId && value.fingerprint === fingerprint ? value : null;
  } catch { return null; }
}

export function createReceipt(userId: string, projectId: string, fingerprint: string): ImportReceipt {
  return { userId, projectId, fingerprint, key: crypto.randomUUID() };
}

export function getOrCreateReceipt(storage: Pick<Storage, 'getItem' | 'setItem'>, userId: string, projectId: string, fingerprint: string) {
  const receipt = readReceipt(storage, userId, projectId, fingerprint) ?? createReceipt(userId, projectId, fingerprint);
  storage.setItem(receiptStorageKey(userId, projectId, fingerprint), JSON.stringify(receipt));
  return receipt;
}

export function saveReceipt(storage: Pick<Storage, 'setItem'>, receipt: ImportReceipt) {
  storage.setItem(receiptStorageKey(receipt.userId, receipt.projectId, receipt.fingerprint), JSON.stringify(receipt));
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('codataforge:import-receipt'));
}

/** Read only valid receipts belonging to the current account and project. */
export function projectReceipts(storage: Pick<Storage, 'length' | 'key' | 'getItem'>, userId: string | null, projectId: string): ImportReceipt[] {
  if (!userId) return [];
  const prefix = `codataforge.import.${encodeURIComponent(userId)}.${encodeURIComponent(projectId)}.`;
  const result: ImportReceipt[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const fingerprint = key.slice(prefix.length);
    const receipt = readReceipt(storage, userId, projectId, fingerprint);
    if (receipt && typeof receipt.jobId === 'string' && receipt.jobId && ['queued', 'running', 'succeeded', 'failed', 'cancelled'].includes(receipt.state ?? '')) result.push(receipt);
  }
  return result;
}

export function completedReceipts(storage: Pick<Storage, 'length' | 'key' | 'getItem'>, userId: string | null, projectId: string): ImportReceipt[] {
  return projectReceipts(storage, userId, projectId).filter((r) => r.state !== 'queued' && r.state !== 'running');
}
