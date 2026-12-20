import type { Message } from '@/engine/types';

export function createEmptyConversationData(type: 'sft' | 'preference' | 'kto' | 'rl' = 'sft') {
  return {
    type: type === 'preference' ? 'dpo' as const : type,
    messages: [{ role: 'user', content: '' } satisfies Message],
    ...(type === 'preference' ? { chosen: [{ role: 'assistant' as const, content: '' }], rejected: [{ role: 'assistant' as const, content: '' }] } : {}),
    ...(type === 'kto' ? { completion: [{ role: 'assistant' as const, content: '' }], label: true } : {}),
    ...(type === 'rl' ? { answer: '' } : {}),
    split: 'train',
    tags: [] as string[],
    flagged: false,
    reviewed: false,
    qualityScore: null,
    qualityIssues: [] as string[],
    meta: {},
  };
}
