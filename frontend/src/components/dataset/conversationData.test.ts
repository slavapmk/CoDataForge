import { describe, expect, it } from 'vitest';
import { createEmptyConversationData } from './conversationData';

describe('createEmptyConversationData', () => {
  it('starts a new conversation with one blank user message', () => {
    const data = createEmptyConversationData();

    expect(data.messages).toEqual([{ role: 'user', content: '' }]);
    expect(data.type).toBe('sft');
    expect(data.split).toBe('train');
  });
});
