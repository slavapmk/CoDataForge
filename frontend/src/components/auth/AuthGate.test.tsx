// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authApi, type AuthResult } from '@/lib/auth';
import { AuthGate } from './AuthGate';

const unauthenticated: AuthResult = { authenticated: false, user: null, session_id: '', csrf_token: '' };
const bootstrapRequired: AuthResult = {
  authenticated: true,
  user: { id: 'fixture-user', login: 'fixture-admin', role: 'admin', must_change_credentials: true },
  session_id: 'fixture-session', csrf_token: 'fixture-csrf',
};

describe('AuthGate password form rules', () => {
  let root: Root | undefined;
  let host: HTMLDivElement | undefined;

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    host?.remove(); root = undefined; host = undefined;
    vi.restoreAllMocks();
  });

  async function mount(initial: AuthResult) {
    vi.spyOn(authApi, 'me').mockResolvedValue(initial);
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await act(async () => root?.render(createElement(AuthGate, { children: createElement('div', null, 'App') })));
    return host;
  }

  it('submits an existing short temporary password through normal login and opens bootstrap', async () => {
    const login = vi.spyOn(authApi, 'login').mockResolvedValue(bootstrapRequired);
    const view = await mount(unauthenticated);
    view.querySelector<HTMLInputElement>('#login')!.value = 'fixture-admin';
    const password = view.querySelector<HTMLInputElement>('#password')!;
    password.value = 'abcde';

    expect(password.minLength).toBe(-1);
    expect(password.checkValidity()).toBe(true);
    await act(async () => {
      view.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(login).toHaveBeenCalledWith('fixture-admin', 'abcde');
    expect(view.querySelector<HTMLInputElement>('#currentLogin')).not.toBeNull();
    expect(view.querySelector<HTMLInputElement>('#password')!.minLength).toBe(12);
  });

  it('keeps the new-password minimum on registration', async () => {
    const view = await mount(unauthenticated);
    const switchMode = [...view.querySelectorAll('button')].find((button) => button.textContent?.includes('Create account'))!;
    await act(async () => switchMode.click());
    expect(view.querySelector<HTMLInputElement>('#password')!.minLength).toBe(8);
  });
});
