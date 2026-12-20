// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectsApi, type ProjectSummary } from '@/lib/api';
import { useProjectSwitcherProjects } from './projectSwitcher';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function serverProject(id: string, name: string): ProjectSummary {
  return {
    id, name, dataset_type: 'sft', description: '', target_model_id: '', owner_id: null,
    created_at: '', updated_at: '', my_role: 'editor', version: 1,
  };
}

function HookView({ accountEpoch }: { accountEpoch: string }) {
  const { state } = useProjectSwitcherProjects('server-a', [
    { id: 'stale-local', name: 'Old account project', datasetType: 'sft' },
  ], true, accountEpoch);
  return createElement('div', { 'data-status': state.status },
    state.status === 'ready' ? state.projects.map((project) => project.name).join(',') : state.status);
}

describe('project switcher hook cancellation', () => {
  let root: Root | undefined;
  let host: HTMLDivElement | undefined;
  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    host?.remove(); root = undefined; host = undefined; vi.restoreAllMocks();
  });

  it('aborts the prior account request and displays only the fresh account response', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const oldRequest = deferred<ProjectSummary>();
    const newRequest = deferred<ProjectSummary>();
    const requests: Array<{ id: string; signal: AbortSignal | null | undefined }> = [];
    vi.spyOn(projectsApi, 'get').mockImplementation((id, options) => {
      requests.push({ id, signal: options?.signal });
      return (requests.length === 1 ? oldRequest.promise : newRequest.promise) as never;
    });
    const list = vi.spyOn(projectsApi, 'list').mockResolvedValue({ items: [serverProject('server-a', 'Fresh account project')], next_cursor: null } as never);
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);

    await act(async () => root?.render(createElement(HookView, { accountEpoch: 'account-a/session-1/epoch-0' })));
    expect(requests).toHaveLength(1);
    const oldSignal = requests[0].signal!;
    expect(oldSignal.aborted).toBe(false);

    await act(async () => root?.render(createElement(HookView, { accountEpoch: 'account-b/session-2/epoch-0' })));
    expect(requests).toHaveLength(2);
    expect(oldSignal.aborted).toBe(true);
    expect(host.textContent).toBe('loading');

    await act(async () => { oldRequest.resolve(serverProject('server-a', 'Old account project')); });
    expect(list).not.toHaveBeenCalled();
    expect(host.textContent).toBe('loading');

    await act(async () => {
      newRequest.resolve(serverProject('server-a', 'Fresh account project'));
      await newRequest.promise;
      await Promise.resolve();
    });
    expect(list).toHaveBeenCalledOnce();
    expect(list.mock.calls[0][2]?.signal).toBe(requests[1].signal);
    expect(host.querySelector('[data-status="ready"]')?.textContent).toBe('Fresh account project');
    expect(host.textContent).not.toContain('Old account project');
    expect(host.textContent).not.toContain('stale-local');
  });
});
