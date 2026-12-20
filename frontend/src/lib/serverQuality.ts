import { conversationsApi } from '@/lib/api';

export type ServerDuplicate = { ids: string[]; preview: string };
export type ServerScanProgress = { loaded: number; total: number };

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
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

export async function scanServerDuplicates(
  projectId: string,
  onProgress: (progress: ServerScanProgress) => void,
): Promise<ServerDuplicate[]> {
  const summaries = [] as Awaited<ReturnType<typeof conversationsApi.list>>['items'];
  let cursor: string | null = null;
  do {
    const page = await conversationsApi.list(projectId, { cursor, limit: 100 });
    summaries.push(...page.items.filter((item) => item.project_id === projectId));
    cursor = page.next_cursor;
  } while (cursor);

  const groups = new Map<string, { ids: string[]; preview: string }>();
  const concurrency = 8;
  for (let start = 0; start < summaries.length; start += concurrency) {
    const batch = summaries.slice(start, start + concurrency);
    const records = await Promise.all(batch.map((summary) => conversationsApi.get(projectId, summary.id)));
    records.forEach((record) => {
      const key = stableJson(record.data);
      const group = groups.get(key) ?? { ids: [], preview: preview(record.data) };
      group.ids.push(record.id);
      groups.set(key, group);
    });
    onProgress({ loaded: Math.min(start + batch.length, summaries.length), total: summaries.length });
  }
  return [...groups.values()].filter((group) => group.ids.length > 1);
}
