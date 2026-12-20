import { afterEach, describe, expect, it, vi } from 'vitest';
import { jobsApi } from './api';

afterEach(() => vi.unstubAllGlobals());

describe('import report download', () => {
  it('fetches the complete JSON blob with credentials', async () => {
    const report = { imported: 2, error_count: 120, errors: Array.from({ length: 120 }, (_, i) => ({ row: i + 1, message: `bad ${i + 1}` })) };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(report), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const blob = await jobsApi.report('job 1');
    expect(JSON.parse(await blob.text())).toEqual(report);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/jobs/job%201/report/download', expect.objectContaining({ credentials: 'include' }));
  });

  it('rejects a stale report instead of returning a success blob', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: 'JOB_NOT_FOUND' } }), { status: 404 })));
    await expect(jobsApi.report('old')).rejects.toMatchObject({ status: 404, code: 'JOB_NOT_FOUND' });
  });
});
