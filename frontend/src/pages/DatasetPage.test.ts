// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/auth/AuthGate', () => ({ useAuthControls: () => null, useAuthUserId: () => null }));
vi.mock('@/lib/api', () => ({
  apiErrorText: () => 'Request failed',
  conversationsApi: { list: vi.fn().mockResolvedValue({ items: [], cursor: null }) },
  projectsApi: { get: vi.fn().mockResolvedValue({ my_role: 'reader' }) },
}));

import { DatasetPage } from './DatasetPage';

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
});

