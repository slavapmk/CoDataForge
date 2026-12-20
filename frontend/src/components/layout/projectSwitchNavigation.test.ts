// @vitest-environment jsdom
import { act, createElement, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HashRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conversationsApi } from '@/lib/api';
import { ServerConversationPanel } from '@/components/dataset/ServerConversationPanel';
import { DatasetLeaveNavigationContext, useDatasetLeaveNavigation } from './datasetLeaveNavigation';

function snapshot(version: number, content: string) {
  return { id: 'conversation-a', version, status: 'draft' as const, data: { type: 'sft' as const, messages: [{ role: 'user' as const, content }] } };
}
const lease = { lease_token: 'lease-a', version: 1, expires_at: 'later' };

function ProjectA() {
  const navigation = useDatasetLeaveNavigation()!;
  const navigate = useNavigate();
  const [leaveRequest, setLeaveRequest] = useState<{ sequence: number; targetId: null } | null>(null);
  const sequence = useRef(0);
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => {
    navigation.register((proceed) => {
      pending.current = proceed;
      setLeaveRequest({ sequence: ++sequence.current, targetId: null });
    });
    return () => navigation.register(null);
  }, [navigation]);

  return createElement('div', null,
    createElement('button', { type: 'button', onClick: () => navigation.request(() => navigate('/p/project-b/data')) }, 'Switch to Beta'),
    createElement(ServerConversationPanel, {
      projectId: 'project-a', userId: 'user-a', canEdit: true,
      conversation: snapshot(1, 'original') as never,
      leaveRequest,
      onNavigate: () => { setLeaveRequest(null); pending.current?.(); pending.current = null; },
      onLeaveCancelled: () => { pending.current = null; },
      onSaved: vi.fn(),
    }),
  );
}

function TestApp() {
  const registered = useRef<((proceed: () => void) => void) | null>(null);
  const navigation = useMemo(() => ({
    register: (handler: ((proceed: () => void) => void) | null) => { registered.current = handler; },
    request: (proceed: () => void) => registered.current ? registered.current(proceed) : proceed(),
  }), []);
  return createElement(DatasetLeaveNavigationContext.Provider, { value: navigation },
    createElement(Routes, null,
      createElement(Route, { path: '/p/project-a/data', element: createElement(ProjectA) }),
      createElement(Route, { path: '/p/project-b/data', element: createElement('p', null, 'Project Beta') }),
    ));
}

describe('server project switch navigation with HashRouter', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    } });
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) });
    window.location.hash = '#/p/project-a/data';
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    vi.spyOn(conversationsApi, 'acquireLease').mockResolvedValue(lease);
    vi.spyOn(conversationsApi, 'get').mockResolvedValue(snapshot(1, 'original') as never);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.restoreAllMocks(); vi.useRealTimers();
  });

  it('stays on A after a 503 and switches to B only after a successful retry', async () => {
    const save = vi.spyOn(conversationsApi, 'save')
      .mockRejectedValueOnce(new Error('503 temporarily unavailable'))
      .mockResolvedValueOnce(snapshot(2, 'edited on A') as never);
    await act(async () => root.render(createElement(HashRouter, null, createElement(TestApp))));
    const message = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="user message content"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(message(), 'edited on A');
      message().dispatchEvent(new Event('input', { bubbles: true }));
    });
    const switchToBeta = () => Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Switch to Beta')!;

    await act(async () => switchToBeta().click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe('#/p/project-a/data');
    expect(message().value).toBe('edited on A');

    await act(async () => switchToBeta().click());
    expect(save).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe('#/p/project-b/data');
    expect(host.textContent).toContain('Project Beta');
  });
});
