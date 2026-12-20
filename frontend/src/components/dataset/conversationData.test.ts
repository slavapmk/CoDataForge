import { describe, expect, it } from 'vitest';
import { createEmptyConversationData } from './conversationData';

describe('createEmptyConversationData', () => {
  it('starts a new conversation with one blank user message', () => {
    const data = createEmptyConversationData();

    expect(data.messages).toEqual([{ role: 'user', content: '' }]);
    expect(data.type).toBe('sft');
    expect(data.split).toBe('train');
  });

  it.each([
    ['preference', 'dpo', 'chosen', 'rejected'],
    ['kto', 'kto', 'completion', 'label'],
    ['rl', 'rl', 'answer', 'answer'],
  ] as const)('creates a complete %s persisted starter', (requested, persisted, primary, secondary) => {
    const data = createEmptyConversationData(requested);
    expect(data.type).toBe(persisted);
    expect(data.messages).toEqual([{ role: 'user', content: '' }]);
    if (requested === 'preference') expect(data).toMatchObject({ chosen: [{ role: 'assistant', content: '' }], rejected: [{ role: 'assistant', content: '' }] });
    if (requested === 'kto') expect(data).toMatchObject({ completion: [{ role: 'assistant', content: '' }], label: true });
    if (requested === 'rl') expect(data.answer).toBe('');
    expect(data).toHaveProperty(primary);
    expect(data).toHaveProperty(secondary);
  });
});
