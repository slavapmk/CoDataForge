// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/auth/AuthGate', () => ({ useAuthControls: () => null, useAuthUserId: () => null }));
vi.mock('@/lib/api', () => ({
  apiErrorText: () => 'Request failed',
  conversationsApi: { list: vi.fn().mockResolvedValue({ items: [], cursor: null }), create: vi.fn().mockResolvedValue({ id: 'created', status: 'draft', version: 1, data: {}, lease_token: 'lease' }), get: vi.fn().mockResolvedValue({ id: 'created', status: 'draft', version: 1, data: { type: 'dpo', messages: [], chosen: [], rejected: [] }, lease_token: 'lease' }) },
  projectsApi: { get: vi.fn().mockResolvedValue({ my_role: 'reader', dataset_type: 'sft' }) },
}));

import { DatasetPage } from './DatasetPage';
import { conversationsApi, projectsApi } from '@/lib/api';

describe('DatasetPage router compatibility', () => {
  let root: Root | undefined;
  let host: HTMLDivElement | undefined;

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    host?.remove();
    root = undefined;
    host = undefined;
  });

  it('renders under the HashRouter used by the application', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) });
    window.location.hash = '#/p/project/data';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root?.render(createElement(HashRouter, null,
      createElement(Routes, null, createElement(Route, { path: '/p/:projectId/data', element: createElement(DatasetPage) })),
    )));
    expect(host.textContent).toContain('No conversations yet');
  });

  it('creates the project dataset type through the HashRouter page flow', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) });
    vi.mocked(projectsApi.get).mockResolvedValue({ my_role: 'editor', dataset_type: 'dpo' } as never);
    vi.mocked(conversationsApi.create).mockResolvedValue({ id: 'new-dpo', status: 'draft', version: 1, data: { type: 'dpo' }, lease_token: 'lease' } as never);
    window.location.hash = '#/p/project/data';
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    await act(async () => root?.render(createElement(HashRouter, null, createElement(Routes, null, createElement(Route, { path: '/p/:projectId/data', element: createElement(DatasetPage) })) )));
    await act(async () => { await Promise.resolve(); });
    const createButton = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('New conversation')) as HTMLButtonElement;
    await act(async () => createButton.click());
    const confirmCreateButton = [...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Create conversation')) as HTMLButtonElement;
    await act(async () => confirmCreateButton.click());
    expect(conversationsApi.create).toHaveBeenCalledWith('project', expect.objectContaining({ type: 'dpo', messages: [{ role: 'user', content: '' }], chosen: [{ role: 'assistant', content: '' }], rejected: [{ role: 'assistant', content: '' }] }));
  });
});

