// @vitest-environment jsdom
import { act, createElement, useMemo } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HashRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
vi.mock('@/components/layout/SiteHeader', () => ({ BrandMark: () => null }));
vi.mock('@/components/ui/Tooltip', () => ({ Tip: ({ children }: { children: React.ReactNode }) => children }));
import { NavRail } from './NavRail';
import { DatasetLeaveNavigationContext, type DatasetLeaveHandler } from './datasetLeaveNavigation';

function Destination() { return createElement('p', null, useLocation().pathname); }
function WorkbenchFrame() { return createElement('div', null, createElement(NavRail), createElement(Outlet)); }
function TestLayout({ handler }: { handler: DatasetLeaveHandler }) {
  const value = useMemo(() => ({ register: () => {}, request: handler }), [handler]);
  return createElement(DatasetLeaveNavigationContext.Provider, { value },
    createElement(Routes, null,
      createElement(Route, { path: '/', element: createElement(Destination) }),
      createElement(Route, { path: '/p/project', element: createElement(WorkbenchFrame) },
        createElement(Route, { path: 'data', element: createElement(Destination) }),
        createElement(Route, { path: 'export', element: createElement(Destination) }),
      )));
}

describe('NavRail dataset leave navigation with HashRouter', () => {
  let root: Root | undefined;
  let host: HTMLDivElement | undefined;
  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/`);
    host?.remove(); root = undefined; host = undefined;
  });

  it('waits for the dataset leave handshake before changing the hash route', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/p/project/data`);
    let proceed: (() => void) | undefined;
    const handler: DatasetLeaveHandler = (continueNavigation) => { proceed = continueNavigation; };
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    await act(async () => root?.render(createElement(HashRouter, null, createElement(TestLayout, { handler }))));
    const exportLink = host.querySelector<HTMLAnchorElement>('a[aria-label="Export"]');
    expect(exportLink).not.toBeNull();
    await act(async () => exportLink?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
    expect(window.location.hash).toBe('#/p/project/data');
    expect(proceed).toBeTypeOf('function');
    await act(async () => proceed?.());
    expect(window.location.hash).toBe('#/p/project/export');
    expect(host.textContent).toContain('/p/project/export');
  });

  it('leaves modified clicks to the browser', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/p/project/data`);
    let requested = false;
    const handler: DatasetLeaveHandler = () => { requested = true; };
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    await act(async () => root?.render(createElement(HashRouter, null, createElement(TestLayout, { handler }))));
    const exportLink = host.querySelector<HTMLAnchorElement>('a[aria-label="Export"]');
    await act(async () => exportLink?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true })));
    expect(requested).toBe(false);
  });

  it('keeps the unsaved editor mounted until Dashboard navigation is approved', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/p/project/data`);
    let proceed: (() => void) | undefined;
    const handler: DatasetLeaveHandler = (continueNavigation) => { proceed = continueNavigation; };
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    await act(async () => root?.render(createElement(HashRouter, null, createElement(TestLayout, { handler }))));
    expect(host.textContent).toContain('/p/project/data');
    const dashboardLink = host.querySelector<HTMLAnchorElement>('a[aria-label="CoDataForge: all projects"]');
    expect(dashboardLink).not.toBeNull();
    await act(async () => dashboardLink?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
    expect(window.location.hash).toBe('#/p/project/data');
    expect(host.textContent).toContain('/p/project/data');
    await act(async () => proceed?.());
    expect(window.location.hash).toBe('#/');
    expect(host.textContent).toContain('/');
  });

});
