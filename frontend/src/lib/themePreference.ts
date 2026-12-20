import { useEffect, useSyncExternalStore } from 'react';
import type { Theme } from './theme';
import { useUiStore } from './store';
import { useAuthSessionId } from '@/components/auth/AuthGate';
import { ApiError } from './api';

export type ThemeFailure = 'restored' | 'session';

type Choice = {
  theme: Theme;
  epoch: number;
  serial: number;
  setTheme: (theme: Theme) => void;
  save: (theme: Theme, sessionId: string) => Promise<unknown>;
  fail: (failure: ThemeFailure) => void;
};
type Account = { confirmed: Theme; running: boolean; pending?: Choice };

/** One in-flight write and at most one coalesced choice per account. */
export class ThemePreferenceCoordinator {
  private accounts = new Map<string, Account>();
  private userId: string | null = null;
  private epoch = 0;
  private serial = 0;
  private listeners = new Set<() => void>();
  private failed: ThemeFailure | null = null;
  private mounts = 0;
  private active = false;

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getFailure = () => this.failed;
  private setFailure(value: ThemeFailure | null) {
    if (this.failed === value) return;
    this.failed = value;
    this.listeners.forEach((listener) => listener());
  }

  mount(userId: string | null, current: Theme) {
    if (!this.active || this.userId !== userId) {
      this.epoch++;
      this.active = true;
      this.userId = userId;
      for (const account of this.accounts.values()) account.pending = undefined;
      if (userId) {
        const account = this.accounts.get(userId);
        if (account) account.confirmed = current;
        else this.accounts.set(userId, { confirmed: current, running: false });
      }
      this.setFailure(null);
    }
    this.mounts++;
    const epoch = this.epoch;
    return () => {
      this.mounts--;
      // A route change can replace all surfaces in the same React commit.
      queueMicrotask(() => {
        if (this.mounts === 0 && this.epoch === epoch) {
          this.epoch++;
          this.active = false;
          for (const account of this.accounts.values()) account.pending = undefined;
          this.setFailure(null);
        }
      });
    };
  }

  choose(next: Theme, current: Theme, userId: string | null, setTheme: Choice['setTheme'], save: Choice['save'], fail: Choice['fail']) {
    const serial = ++this.serial;
    this.setFailure(null);
    setTheme(next);
    if (!userId) return;
    let account = this.accounts.get(userId);
    if (!account) {
      account = { confirmed: current, running: false };
      this.accounts.set(userId, account);
    }
    account.pending = { theme: next, epoch: this.epoch, serial, setTheme, save, fail };
    this.drain(userId, account);
  }

  private drain(userId: string, account: Account) {
    if (account.running || !account.pending) return;
    const choice = account.pending;
    account.pending = undefined;
    if (choice.epoch !== this.epoch || this.userId !== userId) return;
    account.running = true;
    // The server checks the captured session even if browser credentials change.
    let request: Promise<unknown>;
    try { request = choice.save(choice.theme, userId); } catch (error) { request = Promise.reject(error); }
    void request.then(() => {
      account.confirmed = choice.theme;
    }, (error: unknown) => {
      if (error instanceof ApiError && (error.code === 'SESSION_CHANGED' || error.code === 'CSRF_INVALID' || error.status === 401)) {
        account.pending = undefined;
        if (choice.epoch === this.epoch && this.userId === userId) {
          this.setFailure('session');
          choice.fail('session');
        }
        return;
      }
      if (choice.epoch === this.epoch && this.userId === userId && choice.serial === this.serial) {
        choice.setTheme(account.confirmed);
        this.setFailure('restored');
        choice.fail('restored');
      }
    }).finally(() => {
      account.running = false;
      this.drain(userId, account);
    });
  }
}

const coordinator = new ThemePreferenceCoordinator();

/** Share ordering, failure state and session lifetime across all theme controls. */
export function useThemePreference(userId: string | null, theme: Theme) {
  const sessionId = useAuthSessionId();
  const key = userId ? sessionId : null;
  useEffect(() => coordinator.mount(key, theme), [key]);
  const failed = useSyncExternalStore(coordinator.subscribe, coordinator.getFailure, coordinator.getFailure);
  return {
    failed,
    choose: (next: Theme, setTheme: Choice['setTheme'], save: Choice['save'], fail: Choice['fail'] = () => {}) =>
      coordinator.choose(next, useUiStore.getState().theme, key, setTheme, save, fail),
  };
}
