// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jobsApi, projectsApi, type ServerJob } from '@/lib/api';
import { ServerExportJobs } from './ServerExportJobs';

const runningJob: ServerJob = {
  id: 'export-1', project_id: 'project-1', kind: 'export', state: 'running', progress: 45,
  report: {}, error_code: null, created_at: '', updated_at: '', finished_at: null,
};
const readyJob: ServerJob = { ...runningJob, state: 'succeeded', progress: 100 };

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe('server export workflow', () => {
  let root: Root | undefined;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.spyOn(projectsApi, 'get').mockResolvedValue({ dataset_type: 'sft', target_model_id: null } as never);
    vi.spyOn(jobsApi, 'get').mockResolvedValue(runningJob);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage() });
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: memoryStorage() });
    localStorage.clear();
    localStorage.setItem('codataforge.locale', 'en');
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    ['en', 'Ready items are included by default. Select Draft or In review to add them.'],
    ['ru', '\u0413\u043e\u0442\u043e\u0432\u044b\u0435 \u0432\u043a\u043b\u044e\u0447\u0435\u043d\u044b \u043f\u043e \u0443\u043c\u043e\u043b\u0447\u0430\u043d\u0438\u044e. \u041e\u0442\u043c\u0435\u0442\u044c\u0442\u0435 \xab\u0427\u0435\u0440\u043d\u043e\u0432\u0438\u043a\u0438\xbb \u0438\u043b\u0438 \xab\u041d\u0430 \u043f\u0440\u043e\u0432\u0435\u0440\u043a\u0435\xbb, \u0447\u0442\u043e\u0431\u044b \u0434\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u0438\u0445.'],
  ] as const)('shows the Ready default and localized status guidance (%s)', async (locale, help) => {
    localStorage.setItem('codataforge.locale', locale);
    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));

    const statusFieldset = host.querySelector('fieldset')!;
    const ready = statusFieldset.querySelectorAll('input[type="checkbox"]')[0] as HTMLInputElement;
    const draft = statusFieldset.querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement;
    expect(host.textContent).toContain(help);
    expect(ready.checked).toBe(true);
    expect(draft.checked).toBe(false);
    expect(host.querySelector('button')?.className).toContain('w-full');
  });

  it('creates a Ready-only export by default and adds Draft when selected', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'request-1' });
    const create = vi.spyOn(jobsApi, 'create').mockResolvedValue(runningJob);
    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));
    const start = () => [...host.querySelectorAll('button')].find((button) => button.textContent === 'Start server export')!;

    await act(async () => start().click());
    expect(create.mock.calls[0][1].options.statuses).toEqual(['ready']);

    const draft = host.querySelectorAll('fieldset')[0].querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement;
    await act(async () => draft.click());
    const review = host.querySelectorAll('fieldset')[0].querySelectorAll('input[type="checkbox"]')[2] as HTMLInputElement;
    await act(async () => review.click());
    await act(async () => start().click());
    expect(create.mock.calls[1][1].options.statuses).toEqual(['draft', 'review', 'ready']);
  });

  it('persists the accepted receipt once and restores its status and download after reopening', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'request-1' });
    vi.spyOn(jobsApi, 'create').mockResolvedValue(runningJob);
    vi.spyOn(jobsApi, 'get').mockResolvedValue(readyJob);
    vi.spyOn(jobsApi, 'artifact').mockResolvedValue(new Blob(['zip']));
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));
    const format = host.querySelector('select')!;
    await act(async () => {
      format.value = 'json';
      format.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const start = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Start server export')!;
    await act(async () => start.click());

    expect(localStorage.getItem('codataforge.jobs:user-1:project-1')).toBe('["export-1"]');
    expect(JSON.parse(localStorage.getItem('codataforge.jobs:user-1:project-1:formats')!)).toMatchObject({
      'export-1': { format: 'json', splitFiles: false },
    });

    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));
    expect(jobsApi.get).toHaveBeenCalledTimes(1);
    expect(jobsApi.get).toHaveBeenCalledWith('export-1');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Ready to download');
    const download = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Download export')!;
    await act(async () => download.click());
    expect(jobsApi.artifact).toHaveBeenCalledWith('export-1');
    expect(anchorClick).toHaveBeenCalledTimes(1);
  });

  it('loads only receipts stored for the active user and project', async () => {
    localStorage.setItem('codataforge.jobs:user-1:other-project', JSON.stringify(['other-project-job']));
    localStorage.setItem('codataforge.jobs:user-2:project-1', JSON.stringify(['other-user-job']));
    localStorage.setItem('codataforge.jobs:user-1:project-1', JSON.stringify(['export-1']));
    vi.mocked(jobsApi.get).mockResolvedValue(readyJob);

    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));

    expect(jobsApi.get).toHaveBeenCalledTimes(1);
    expect(jobsApi.get).toHaveBeenCalledWith('export-1');
    expect(host.querySelectorAll('li')).toHaveLength(1);
  });

  it('shows a localized error when starting an export fails', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'request-1' });
    vi.spyOn(jobsApi, 'create').mockRejectedValue(new Error('offline'));
    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));
    const start = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Start server export')!;

    await act(async () => start.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Request failed');
  });

  it('announces running progress and offers the artifact download only when ready', async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const artifact = vi.spyOn(jobsApi, 'artifact').mockResolvedValue(new Blob(['zip']));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.mocked(jobsApi.get).mockResolvedValueOnce(runningJob).mockResolvedValue(readyJob);
    localStorage.setItem('codataforge.jobs:user-1:project-1', JSON.stringify(['export-1']));

    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Running');
    expect(host.querySelector('progress')?.getAttribute('aria-label')).toBe('45% complete');
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Download export')).toBe(false);

    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Download export')).toBe(true);
    const download = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Download export')!;
    await act(async () => download.click());
    expect(artifact).toHaveBeenCalledWith('export-1');
  });

  it('offers the report download for a failed export', async () => {
    const failedJob: ServerJob = { ...runningJob, state: 'failed', error_code: 'JOB_FAILED', report: { error_count: 2 } };
    vi.mocked(jobsApi.get).mockResolvedValue(failedJob);
    const report = vi.spyOn(jobsApi, 'report').mockResolvedValue(new Blob(['report']));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:report');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    localStorage.setItem('codataforge.jobs:user-1:project-1', JSON.stringify(['export-1']));

    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));
    const download = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Download report');
    expect(download).toBeTruthy();
    await act(async () => download!.click());
    expect(report).toHaveBeenCalledWith('export-1');
  });
});
