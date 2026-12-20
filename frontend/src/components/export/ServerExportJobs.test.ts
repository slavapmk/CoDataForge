// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jobsApi, projectsApi, type ServerJob } from '@/lib/api';
import { translate } from '@/lib/locale';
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
    ['ru', 'ru'],
  ] as const)('shows the Ready default and localized status guidance (%s)', async (locale, help) => {
    localStorage.setItem('codataforge.locale', locale);
    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));

    const statusFieldset = host.querySelector('fieldset')!;
    const ready = statusFieldset.querySelectorAll('input[type="checkbox"]')[0] as HTMLInputElement;
    const draft = statusFieldset.querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement;
    expect(host.textContent).toContain(locale === 'ru' ? translate('ru', 'serverExportStatusHelp') : help);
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
    await act(async () => start().click());
    expect(create.mock.calls[1][1].options.statuses).toEqual(['draft', 'ready']);
  });

  it('announces running progress and offers the artifact download only when ready', async () => {
    vi.useFakeTimers();
    const artifact = vi.spyOn(jobsApi, 'artifact').mockResolvedValue(new Blob(['zip']));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.mocked(jobsApi.get).mockResolvedValueOnce(runningJob).mockResolvedValue(readyJob);
    localStorage.setItem('codataforge.jobs:user-1:project-1', JSON.stringify(['export-1']));

    await act(async () => root!.render(createElement(ServerExportJobs, { projectId: 'project-1', userId: 'user-1' })));
    expect(host.querySelector('[aria-live="polite"]')).toBeTruthy();
    expect(host.querySelector('progress')?.getAttribute('aria-label')).toBe('45% complete');
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Download export')).toBe(false);

    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Download export')).toBe(true);
    const download = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Download export')!;
    await act(async () => download.click());
    expect(artifact).toHaveBeenCalledWith('export-1');
  });
});
