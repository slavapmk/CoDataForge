import { beforeEach, describe, expect, it, vi } from 'vitest';
import { conversationsApi, projectsApi } from '@/lib/api';
import { isServerStateForProject, loadServerProjectPage, SERVER_PAGE_SIZE, serverAnalyticsScopeLabel } from '@/lib/serverProjectExamples';

vi.mock('@/lib/api', () => ({
  ApiError: class ApiError extends Error { status = 404; },
  projectsApi: { get: vi.fn() },
  conversationsApi: { list: vi.fn(), get: vi.fn() },
}));

function summary(id: string, project_id: string) {
  return { id, project_id, status: 'ready' as const, version: 1, created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-02T00:00:00Z' };
}

describe('server project pages', () => {
  beforeEach(() => vi.resetAllMocks());

  it('requests one bounded server page, does not fetch bodies, and filters to the selected project', async () => {
    vi.mocked(projectsApi.get).mockResolvedValue({} as never);
    vi.mocked(conversationsApi.list).mockResolvedValue({ items: [summary('keep', 'p1'), summary('foreign', 'p2')], next_cursor: 'next' });
    const page = await loadServerProjectPage('p1');
    expect(conversationsApi.list).toHaveBeenCalledExactlyOnceWith('p1', { cursor: undefined, limit: SERVER_PAGE_SIZE });
    expect(SERVER_PAGE_SIZE).toBeLessThanOrEqual(25);
    expect(conversationsApi.get).not.toHaveBeenCalled();
    expect(page.rows.map((row) => row.id)).toEqual(['keep']);
    expect(page.cursor).toBe('next');
  });

  it('requests only the requested cursor page', async () => {
    vi.mocked(projectsApi.get).mockResolvedValue({} as never);
    vi.mocked(conversationsApi.list).mockResolvedValue({ items: [summary('next', 'p1')], next_cursor: null });
    const page = await loadServerProjectPage('p1', 'cursor-1');
    expect(conversationsApi.list).toHaveBeenCalledExactlyOnceWith('p1', { cursor: 'cursor-1', limit: SERVER_PAGE_SIZE });
    expect(page.rows).toHaveLength(1);
  });

  it('marks stale project state as unavailable during route switching', () => {
    expect(isServerStateForProject('old-project', 'new-project')).toBe(false);
    expect(isServerStateForProject('new-project', 'new-project')).toBe(true);
  });

  it('labels analytics as page-scoped and explicitly excludes project totals', () => {
    expect(serverAnalyticsScopeLabel('en', 25)).toContain('not project totals');
    expect(serverAnalyticsScopeLabel('ru', 25)).toContain('не итоговые метрики проекта');
  });
});
