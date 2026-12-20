import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectsApi } from './api';
import { localeDictionaryKeys } from './locale';

describe('project analytics API client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the exact project aggregate through the standard API request path', async () => {
    const aggregate = { total: 321, by_status: { draft: 12, review: 9, ready: 300 }, by_type: { sft: 210, preference: 111 } };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(aggregate), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(projectsApi.analytics('project/a')).resolves.toEqual(aggregate);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/projects/project%2Fa/analytics', expect.objectContaining({ method: 'GET', credentials: 'include' }));
  });

  it('has localized strings for project-wide and loaded-page states', () => {
    for (const locale of ['en', 'ru'] as const) {
      const keys = localeDictionaryKeys(locale);
      for (const key of ['projectTotals', 'analyticsPageScope', 'projectTotalsHelp', 'loadingProjectTotals', 'projectTotalsEmpty', 'activeProjectRecords', 'recordsOnPage', 'typesOnPage', 'analyticsStatus_draft', 'analyticsStatus_review', 'analyticsStatus_ready']) {
        expect(keys).toContain(key);
      }
    }
  });
});
