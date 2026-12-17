import type { Message } from '@/engine/types';

export function createEmptyConversationData() {
  return {
    type: 'sft' as const,
    messages: [{ role: 'user', content: '' } satisfies Message],
    split: 'train',
    tags: [] as string[],
    flagged: false,
    reviewed: false,
    qualityScore: null,
    qualityIssues: [] as string[],
    meta: {},
  };
}
