import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectsApi } from '@/lib/api';
import { setActiveShareToken } from '@/lib/shareContext';
import { canManageMembers, canTransferOwnership } from './ProjectSharesPage';

afterEach(() => {
  setActiveShareToken(null);
  vi.unstubAllGlobals();
});

describe('project member access UI', () => {
  it('shows management controls only for owners and co-owners', () => {
    expect(canManageMembers('owner')).toBe(true);
    expect(canManageMembers('co_owner')).toBe(true);
    expect(canManageMembers('editor')).toBe(false);
    expect(canManageMembers('reader')).toBe(false);
    expect(canManageMembers(undefined)).toBe(false);
    expect(canTransferOwnership('owner')).toBe(true);
    expect(canTransferOwnership('co_owner')).toBe(false);
    expect(canTransferOwnership('editor')).toBe(false);
    expect(canTransferOwnership('reader')).toBe(false);
  });

  it('keeps project and member-management calls out of the active share-link context', async () => {
    setActiveShareToken('share-secret-for-another-project');
    const fetchMock = vi.fn().mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => new Response(init?.method === 'DELETE' ? null : '[]', { status: init?.method === 'DELETE' ? 204 : 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    await projectsApi.get('project-id', { shareToken: null });
    await projectsApi.shares('project-id');
    await projectsApi.members('project-id');
    await projectsApi.addMember('project-id', { login: 'person', role: 'reader' });
    await projectsApi.removeMember('project-id', 'member-id');
    await projectsApi.transferOwner('project-id', 'member-id');
    await projectsApi.createShare('project-id', { label: 'test', role: 'view', expires_days: 1, allow_export: false });
    await projectsApi.revokeShare('project-id', 'share-id');
    for (const [, options] of fetchMock.mock.calls as [string, RequestInit][]) {
      expect(new Headers(options.headers).has('X-Share-Token')).toBe(false);
    }
  });
});
