import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, projectsApi, type ProjectSummary } from '@/lib/api';
import {
  isLocalProjectFallbackError,
  loadAuthorizedProjectSwitcherProjects,
  projectSwitcherProjectsForRoute,
  projectSwitcherScopeKey,
  projectSwitcherStateForScope,
  PROJECT_SWITCHER_PAGE_SIZE,
} from './projectSwitcher';

function project(id: string, name: string, dataset_type: ProjectSummary['dataset_type'] = 'sft'): ProjectSummary {
  return {
    id, name, dataset_type, description: '', target_model_id: '', owner_id: null,
    created_at: '', updated_at: '', my_role: 'editor', version: 1,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('server project switcher', () => {
  it('lists every authorized server project without mixing stale browser-only projects', async () => {
    const get = vi.spyOn(projectsApi, 'get').mockResolvedValue(project('server-a', 'Alpha') as never);
    const list = vi.spyOn(projectsApi, 'list')
      .mockResolvedValueOnce({ items: [project('server-a', 'Alpha')], next_cursor: 'next' } as never)
      .mockResolvedValueOnce({ items: [project('server-b', 'Beta', 'dpo')], next_cursor: null } as never);

    const result = await loadAuthorizedProjectSwitcherProjects('server-a');

    expect(get).toHaveBeenCalledWith('server-a', { signal: undefined });
    expect(list).toHaveBeenNthCalledWith(1, null, PROJECT_SWITCHER_PAGE_SIZE, { signal: undefined });
    expect(list).toHaveBeenNthCalledWith(2, 'next', PROJECT_SWITCHER_PAGE_SIZE, { signal: undefined });
    expect(result).toEqual([
      { id: 'server-a', name: 'Alpha', datasetType: 'sft' },
      { id: 'server-b', name: 'Beta', datasetType: 'preference' },
    ]);
    const scopeA = projectSwitcherScopeKey('server-a', 'user-a/session-1/epoch-0', true);
    const visible = projectSwitcherProjectsForRoute(scopeA, 'server-a', {
      scopeKey: scopeA, projectId: 'server-a', status: 'ready', source: 'server', projects: result,
    }, [{ id: 'stale-local-project', name: 'Old local project', datasetType: 'sft' }]);
    expect(visible.map((item) => item.id)).toEqual(['server-a', 'server-b']);
  });

  it('does not treat server failures as permission to show local projects', async () => {
    vi.spyOn(projectsApi, 'get').mockResolvedValue(project('server-a', 'Alpha') as never);
    vi.spyOn(projectsApi, 'list').mockRejectedValue(new ApiError(503, {}, 'Service unavailable'));

    await expect(loadAuthorizedProjectSwitcherProjects('server-a')).rejects.toMatchObject({ status: 503 });
  });

  it('does not fall back to local projects when server pagination fails, even with a 404', async () => {
    vi.spyOn(projectsApi, 'get').mockResolvedValue(project('server-a', 'Alpha') as never);
    vi.spyOn(projectsApi, 'list').mockRejectedValue(new ApiError(404, {}, 'Page not found'));

    const error = await loadAuthorizedProjectSwitcherProjects('server-a').catch((reason: unknown) => reason);
    expect(isLocalProjectFallbackError(error)).toBe(false);
    expect(error).toMatchObject({ status: 404 });
  });

  it('recognizes only a missing current server project as the local-project fallback case', async () => {
    vi.spyOn(projectsApi, 'get').mockRejectedValue(new ApiError(404, {}, 'Not found'));
    const routeMissing = await loadAuthorizedProjectSwitcherProjects('offline').catch((reason: unknown) => reason);
    expect(isLocalProjectFallbackError(routeMissing)).toBe(true);
    expect(isLocalProjectFallbackError(new ApiError(503, {}, 'Unavailable'))).toBe(false);
  });

  it('hides ready and error snapshots from a previous account/session even on the same route', () => {
    const scopeA = projectSwitcherScopeKey('server-a', 'user-a/session-1/epoch-0', true);
    const scopeB = projectSwitcherScopeKey('server-a', 'user-b/session-2/epoch-0', true);
    const previousReady = { scopeKey: scopeA, projectId: 'server-a', status: 'ready' as const, source: 'server' as const, projects: [{ id: 'secret-project', name: 'Private A', datasetType: 'sft' as const }] };
    const previousError = { scopeKey: scopeA, projectId: 'server-a', status: 'error' as const, error: new ApiError(503, {}, 'Old session error') };
    expect(projectSwitcherStateForScope(scopeB, 'server-a', previousReady)).toEqual({ scopeKey: scopeB, projectId: 'server-a', status: 'loading' });
    expect(projectSwitcherStateForScope(scopeB, 'server-a', previousError)).toEqual({ scopeKey: scopeB, projectId: 'server-a', status: 'loading' });
    expect(projectSwitcherProjectsForRoute(scopeB, 'server-a', previousReady, [{ id: 'local', name: 'Local', datasetType: 'sft' }])).toEqual([]);
  });

  it('hides delayed results after the route changes to another project', () => {
    const scopeA = projectSwitcherScopeKey('server-a', 'user-a/session-1/epoch-0', true);
    const scopeB = projectSwitcherScopeKey('server-b', 'user-a/session-1/epoch-0', true);
    const delayedA = { scopeKey: scopeA, projectId: 'server-a', status: 'ready' as const, source: 'server' as const, projects: [{ id: 'server-b', name: 'Beta', datasetType: 'sft' as const }] };
    expect(projectSwitcherStateForScope(scopeB, 'server-b', delayedA)).toEqual({ scopeKey: scopeB, projectId: 'server-b', status: 'loading' });
    expect(projectSwitcherProjectsForRoute(scopeB, 'server-b', delayedA, [{ id: 'stale-a', name: 'Old A', datasetType: 'sft' }])).toEqual([]);
  });

  it('continues to expose local-only projects when the current project is not on the server', () => {
    const local = [{ id: 'offline', name: 'Offline draft', datasetType: 'sft' as const }];
    const scope = projectSwitcherScopeKey('offline', 'user-a/session-1/epoch-0', true);
    expect(projectSwitcherProjectsForRoute(scope, 'offline', {
      scopeKey: scope, projectId: 'offline', status: 'ready', source: 'local', projects: [],
    }, local)).toEqual(local);
  });
});
