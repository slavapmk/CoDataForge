import type { Example } from '@/engine/types';
import { ApiError, conversationsApi, type ServerConversation } from '@/lib/api';

type ConversationApi = Pick<typeof conversationsApi, 'create' | 'get'>;

export const SAVE_NOT_CONFIRMED_PREFIX = 'SAVE_NOT_CONFIRMED:';

function saveNotConfirmed(): Error {
  return new Error(`${SAVE_NOT_CONFIRMED_PREFIX} the server may have saved this conversation. Check the selected dataset before retrying.`);
}

export async function persistSyntheticConversations(
  projectId: string,
  examples: Example[],
  api: ConversationApi = conversationsApi,
  onCreatedId: (id: string) => void = () => undefined,
): Promise<void> {
  for (const example of examples) {
    if (example.type !== 'sft') {
      throw new Error('Server synthetic generation currently supports SFT projects only.');
    }
    const data = {
      messages: example.messages,
      split: example.split,
      tags: example.tags,
      flagged: example.flagged,
      reviewed: example.reviewed,
      qualityScore: example.qualityScore,
      qualityIssues: example.qualityIssues,
      meta: example.meta,
    };
    let created: ServerConversation;
    try {
      created = await api.create(projectId, data);
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
      throw saveNotConfirmed();
    }
    if (created.project_id !== projectId || !created.id) {
      throw saveNotConfirmed();
    }
    onCreatedId(created.id);
    try {
      const stored = await api.get(projectId, created.id);
      const storedData = stored.data as Record<string, unknown>;
      const matchesPayload = Object.entries(data).every(([key, value]) => JSON.stringify(storedData[key]) === JSON.stringify(value));
      if (stored.project_id !== projectId || storedData.type !== 'sft' || !matchesPayload) {
        throw saveNotConfirmed();
      }
    } catch {
      throw saveNotConfirmed();
    }
  }
}
