import { conversationsApi } from '@/lib/api';

export type ServerDuplicate = { ids: string[]; preview: string };
export type ServerScanProgress = { loaded: number; total: number };
export type ServerScanResult = { groups: ServerDuplicate[]; scanned: number; incomplete: boolean; limit?: 'records' | 'bytes' };
export const SERVER_SCAN_MAX_RECORDS = 10_000;
export const SERVER_SCAN_MAX_BYTES = 32 * 1024 * 1024;
const PAGE_SIZE = 100;
const CONCURRENCY = 4;

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function fingerprint(value: string): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x85ebca6b);
  }
  return `${value.length}:${a >>> 0}:${b >>> 0}`;
}

function preview(data: unknown): string {
  if (!data || typeof data !== 'object') return '(no preview)';
  const record = data as { messages?: Array<{ role?: string; content?: unknown }> };
  const messages = Array.isArray(record.messages) ? record.messages : [];
  const message = messages.find((item) => item.role === 'user') ?? messages[0];
  const content = typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '');
  const text = (content ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 120 ? `${text.slice(0, 117)}...` : text || '(no text)';
}

function checkActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Scan cancelled', 'AbortError');
}

export async function scanServerDuplicates(
  projectId: string,
  onProgress: (progress: ServerScanProgress) => void,
  signal?: AbortSignal,
): Promise<ServerScanResult> {
  const index = new Map<string, string[]>();
  const groups = new Map<string, ServerDuplicate>();
  let cursor: string | null = null;
  let loaded = 0;
  let total = 0;
  let bytes = 0;
  let limit: ServerScanResult['limit'];

  do {
    checkActive(signal);
    const page = await conversationsApi.list(projectId, { cursor, limit: PAGE_SIZE });
    checkActive(signal);
    const summaries = page.items.filter((item) => item.project_id === projectId);
    total += summaries.length;
    onProgress({ loaded, total });

    for (let start = 0; start < summaries.length; start += CONCURRENCY) {
      checkActive(signal);
      const batch = summaries.slice(start, start + CONCURRENCY);
      const records = await Promise.all(batch.map((summary) => conversationsApi.get(projectId, summary.id)));
      checkActive(signal);
      for (const record of records) {
        checkActive(signal);
        if (loaded >= SERVER_SCAN_MAX_RECORDS) { limit = 'records'; break; }
        const serialized = stableJson(record.data);
        const recordBytes = serialized.length * 2;
        if (bytes + recordBytes > SERVER_SCAN_MAX_BYTES) { limit = 'bytes'; break; }
        bytes += recordBytes;
        const key = fingerprint(serialized);
        const candidates = index.get(key) ?? [];
        let matched: ServerDuplicate | undefined;
        let candidateLimitReached = false;
        for (const candidateId of candidates) {
          checkActive(signal);
          const candidate = await conversationsApi.get(projectId, candidateId);
          checkActive(signal);
          const candidateSerialized = stableJson(candidate.data);
          const candidateBytes = candidateSerialized.length * 2;
          if (bytes + candidateBytes > SERVER_SCAN_MAX_BYTES) { limit = 'bytes'; candidateLimitReached = true; break; }
          bytes += candidateBytes;
          if (candidateSerialized === serialized) {
            matched = [...groups.values()].find((group) => group.ids.includes(candidateId));
            if (!matched) {
              matched = { ids: [candidateId], preview: preview(candidate.data) };
              groups.set(candidateId, matched);
            }
            break;
          }
        }
        if (candidateLimitReached) break;
        if (matched) matched.ids.push(record.id);
        else index.set(key, [...candidates, record.id]);
        loaded++;
      }
      onProgress({ loaded, total });
      if (limit) break;
    }
    cursor = limit ? null : page.next_cursor;
  } while (cursor);

  return { groups: [...groups.values()].filter((group) => group.ids.length > 1), scanned: loaded, incomplete: Boolean(limit), limit };
}
