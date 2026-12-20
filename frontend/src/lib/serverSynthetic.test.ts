import { describe, expect, it, vi } from 'vitest';
import { createExample } from '@/engine/types';
import type { ServerConversation } from '@/lib/api';
import { persistSyntheticConversations } from './serverSynthetic';

describe('persistSyntheticConversations', () => {
  it('creates typed conversations and confirms they remain visible after a fresh read', async () => {
    const stored = new Map<string, ServerConversation>();
    const api = {
      create: vi.fn(async (projectId: string, data?: Record<string, unknown>) => {
        const row: ServerConversation = { id: 'created-1', project_id: projectId, status: 'draft', version: 1, data: { ...(data ?? {}), type: 'sft' }, created_at: 'now', updated_at: 'now' };
        stored.set(row.id, row);
        return row;
      }),
      get: vi.fn(async (projectId: string, id: string) => {
        const row = stored.get(id);
        if (!row || row.project_id !== projectId) throw new Error('not found');
        return row;
      }),
    };
    const example = createExample({
      projectId: 'server-project',
      messages: [{ role: 'user', content: 'Synthetic question' }, { role: 'assistant', content: 'Synthetic answer' }],
      meta: { synthetic: 'persona' },
    });

    const createdIds: string[] = [];
    await expect(persistSyntheticConversations('server-project', [example], api, (id) => createdIds.push(id))).resolves.toBeUndefined();
    expect(createdIds).toEqual(['created-1']);
    expect(api.create).toHaveBeenCalledWith('server-project', expect.objectContaining({ messages: example.messages }));
    expect(api.create.mock.calls[0][1]).not.toHaveProperty('type');
    expect(api.get).toHaveBeenCalledWith('server-project', 'created-1');
  });

  it('rejects non-SFT examples before posting to the server', async () => {
    const api = { create: vi.fn(), get: vi.fn() };
    const example = createExample({ projectId: 'server-project', type: 'preference', messages: [{ role: 'user', content: 'Q' }] });

    await expect(persistSyntheticConversations('server-project', [example], api)).rejects.toThrow('SFT projects only');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('fails when the create response belongs to a different project', async () => {
    const api = {
      create: vi.fn(async () => ({ id: 'wrong', project_id: 'other', status: 'draft' as const, version: 1, data: { type: 'sft' }, created_at: 'now', updated_at: 'now' })),
      get: vi.fn(),
    };
    const example = createExample({ projectId: 'server-project', messages: [{ role: 'user', content: 'Q' }] });
    await expect(persistSyntheticConversations('server-project', [example], api)).rejects.toThrow('SAVE_NOT_CONFIRMED:');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('reports an uncertain save without repeating a POST after its response is lost', async () => {
    const stored = new Map<string, ServerConversation>();
    const api = {
      create: vi.fn(async (projectId: string, data?: Record<string, unknown>) => {
        stored.set('created-after-timeout', { id: 'created-after-timeout', project_id: projectId, status: 'draft', version: 1, data: { ...(data ?? {}), type: 'sft' }, created_at: 'now', updated_at: 'now' });
        throw new TypeError('connection closed after request');
      }),
      get: vi.fn(),
    };
    const example = createExample({ projectId: 'server-project', messages: [{ role: 'user', content: 'Q' }] });

    await expect(persistSyntheticConversations('server-project', [example], api)).rejects.toThrow('SAVE_NOT_CONFIRMED:');
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(stored.has('created-after-timeout')).toBe(true);
    expect(api.get).not.toHaveBeenCalled();
  });

  it('fails if a fresh read does not preserve the requested type and data', async () => {
    const api = {
      create: vi.fn(async (projectId: string) => ({ id: 'created-2', project_id: projectId, status: 'draft' as const, version: 1, data: {}, created_at: 'now', updated_at: 'now' })),
      get: vi.fn(async (projectId: string) => ({ id: 'created-2', project_id: projectId, status: 'draft' as const, version: 1, data: { type: 'preference', messages: [] }, created_at: 'now', updated_at: 'now' })),
    };
    const example = createExample({ projectId: 'server-project', messages: [{ role: 'user', content: 'Q' }] });
    const createdIds: string[] = [];
    await expect(persistSyntheticConversations('server-project', [example], api, (id) => createdIds.push(id))).rejects.toThrow('SAVE_NOT_CONFIRMED:');
    expect(createdIds).toEqual(['created-2']);
  });
});
