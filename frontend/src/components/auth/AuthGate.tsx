import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Label } from '@/components/ui/Input';
import { ApiError } from '@/lib/api';
import { authApi, type SessionState } from '@/lib/auth';
import { preferredLocale, setPreferredLocale, translate, translateApiError, type Locale, type LocaleKey } from '@/lib/locale';
import { useUiStore } from '@/lib/store';
import { attemptLocalePreferenceSave, LocalePreferenceSaveQueue } from '@/lib/localePreference';
import { hasActiveShareToken, isShareLoginRequired, setShareLoginRequired } from '@/lib/shareContext';

type Mode = 'login' | 'register' | 'bootstrap';
type AuthFeedback = { kind: 'api'; code: string } | { kind: 'key'; key: LocaleKey };
const AuthUserContext = createContext<string | null>(null);
export const useAuthUserId = () => useContext(AuthUserContext);
const AuthSessionContext = createContext<string | null>(null);
export const useAuthSessionId = () => useContext(AuthSessionContext);
type AuthControls = { login: string; locale: Locale; changeLocale: (locale: Locale) => Promise<boolean>; logout: () => Promise<void> };
const AuthControlsContext = createContext<AuthControls | null>(null);
export const useAuthControls = () => useContext(AuthControlsContext);

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<SessionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>('login');
  const [error, setError] = useState<AuthFeedback | null>(null);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const localeSaveSerial = useRef(0);
  const localeSaveQueue = useRef(new LocalePreferenceSaveQueue());
  const [locale, setLocale] = useState<Locale>(preferredLocale);
  const confirmedLocale = useRef(locale);
  const setTheme = useUiStore((state) => state.setTheme);
  const visibleError = error?.kind === 'api'
    ? translateApiError(locale, error.code, translate(locale, 'requestError'))
    : error ? translate(locale, error.key) : '';
  const effectiveMode: Mode = session?.authenticated && session.user?.must_change_credentials ? 'bootstrap' : mode;

  useEffect(() => {
    let active = true;
    const applyUserPreferences = (user: NonNullable<SessionState['user']>) => {
      if (user.locale) { setLocale(user.locale); confirmedLocale.current = user.locale; setPreferredLocale(user.locale); }
      if (user.theme) {
        const resolved = user.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : user.theme;
        setTheme(resolved);
      }
    };
    void authApi.me().then((value) => { if (active) { setSession(value); if (value.user) applyUserPreferences(value.user); } })
      .catch((reason: unknown) => {
        if (!active || (reason instanceof ApiError && reason.status === 401)) return;
        setError(reason instanceof ApiError ? { kind: 'api', code: reason.code } : { kind: 'key', key: 'serverError' });
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [setTheme]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  useEffect(() => {
    const showLogin = () => setMode('login');
    window.addEventListener('share-login-required', showLogin);
    return () => window.removeEventListener('share-login-required', showLogin);
  }, []);

  useEffect(() => {
    const updateLogin = (event: Event) => {
      const login = (event as CustomEvent<{ login: string }>).detail?.login;
      if (login) setSession((current) => current?.user ? { ...current, user: { ...current.user, login } } : current);
    };
    window.addEventListener('auth-login-updated', updateLogin);
    return () => window.removeEventListener('auth-login-updated', updateLogin);
  }, []);

  async function changeLocale(next: Locale): Promise<boolean> {
    const serial = ++localeSaveSerial.current;
    setLocale(next);
    setPreferredLocale(next);
    if (!session?.authenticated) return true;
    const saved = await attemptLocalePreferenceSave(() => localeSaveQueue.current.save(() => authApi.updatePreferences({ locale: next }, session.session_id)));
    if (saved) {
      confirmedLocale.current = next;
      return true;
    }
    if (localeSaveSerial.current === serial) {
      setLocale(confirmedLocale.current);
      setPreferredLocale(confirmedLocale.current);
      return false;
    }
    return true;
  }

  function acceptSession(next: SessionState) {
    setSession(next);
    setShareLoginRequired(false);
    window.dispatchEvent(new Event('auth-session-updated'));
    if (next.user?.locale) { setLocale(next.user.locale); confirmedLocale.current = next.user.locale; setPreferredLocale(next.user.locale); }
    if (next.user?.theme) {
      const theme = next.user.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : next.user.theme;
      setTheme(theme);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const login = String(form.get('login') ?? '').trim();
    const password = String(form.get('password') ?? '');
    try {
      if (effectiveMode === 'login') acceptSession(await authApi.login(login, password));
      else if (effectiveMode === 'register') {
        acceptSession(await authApi.register(login, password, locale));
      } else {
        const currentLogin = String(form.get('currentLogin') ?? '').trim();
        const currentPassword = String(form.get('currentPassword') ?? '');
        if (password !== String(form.get('confirmPassword') ?? '')) throw new Error(translate(locale, 'mismatch'));
        acceptSession(await authApi.bootstrapCredentials(currentLogin, currentPassword, login, password));
      }
    } catch (reason) {
      setError(reason instanceof ApiError
        ? { kind: 'api', code: reason.code }
        : reason instanceof Error && reason.message === translate(locale, 'mismatch')
          ? { kind: 'key', key: 'mismatch' }
          : { kind: 'key', key: 'serverError' });
    } finally { setBusy(false); }
  }

  async function logout() {
    await authApi.logout().catch(() => undefined);
    setSession(null);
    setMode('login');
  }

  if (loading) return <div className="grid min-h-screen place-items-center text-sm text-ink-dim">{translate(locale, 'connecting')}</div>;
  if (session?.authenticated && session.user) {
    if (effectiveMode === 'bootstrap') return <AuthCard mode={effectiveMode} locale={locale} onLocaleChange={changeLocale} online={online} onModeChange={setMode} error={visibleError} busy={busy} onSubmit={submit} />;
    return <AuthUserContext.Provider value={session.user.id}><AuthSessionContext.Provider value={session.session_id}><AuthControlsContext.Provider value={{ login: session.user.login, locale, changeLocale, logout }}>{children}</AuthControlsContext.Provider></AuthSessionContext.Provider></AuthUserContext.Provider>;
  }
  if (hasActiveShareToken() && !isShareLoginRequired()) return <>{children}</>;
  return <AuthCard mode={effectiveMode === 'bootstrap' ? 'login' : effectiveMode} locale={locale} onLocaleChange={changeLocale} online={online} onModeChange={setMode} error={visibleError} busy={busy} onSubmit={submit} />;
}

function AuthCard({ mode, locale, onLocaleChange, onModeChange, online, error, busy, onSubmit }: {
  mode: Mode; locale: Locale; onLocaleChange: (locale: Locale) => void; onModeChange: (mode: Mode) => void; online: boolean; error: string; busy: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const bootstrap = mode === 'bootstrap';
  const t = (key: LocaleKey) => translate(locale, key);
  return <main className="grid min-h-screen place-items-center bg-surface px-4 py-8">
    <form onSubmit={onSubmit} className="w-full max-w-sm rounded-lg border border-hairline bg-surface-2 p-6 shadow-xl">
      <div className="mb-6 flex items-start justify-between"><div><div className="text-lg font-semibold text-ink">{t('title')}</div><p className="mt-1 text-sm text-ink-dim">{t(bootstrap ? 'bootstrapIntro' : mode === 'login' ? 'signInIntro' : 'registerIntro')}</p></div><button type="button" className="text-xs text-ink-dim hover:text-ink" onClick={() => onLocaleChange(locale === 'ru' ? 'en' : 'ru')}>{locale === 'ru' ? 'EN' : 'RU'}</button></div>
      {bootstrap && <><Label htmlFor="currentLogin">{t('temporaryLogin')}</Label><Input id="currentLogin" name="currentLogin" autoComplete="username" required /></>}
      {bootstrap && <div className="mt-3"><Label htmlFor="currentPassword">{t('temporaryPassword')}</Label><Input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required /></div>}
      <div className="mt-3"><Label htmlFor="login">{t(bootstrap ? 'newLogin' : 'login')}</Label><Input id="login" name="login" autoComplete="username" required minLength={2} /></div>
      <div className="mt-3"><Label htmlFor="password">{t(bootstrap ? 'newPassword' : 'password')}</Label><Input id="password" name="password" type="password" autoComplete={bootstrap || mode === 'register' ? 'new-password' : 'current-password'} required minLength={bootstrap ? 12 : mode === 'register' ? 8 : undefined} /></div>
      {bootstrap && <div className="mt-3"><Label htmlFor="confirmPassword">{t('confirmPassword')}</Label><Input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} /></div>}
      {!online && <p role="status" className="mt-3 rounded border border-hairline bg-surface p-2 text-sm text-ink-dim">{t('unavailable')}</p>}
      {error && <p role="alert" aria-live="assertive" className="mt-3 rounded border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{error}</p>}
      <Button type="submit" variant="solid" size="md" disabled={busy || !online} className="mt-5 w-full">{busy ? t('wait') : t(bootstrap ? 'saveCredentials' : mode === 'login' ? 'signIn' : 'createAccount')}</Button>
      {!bootstrap && <p className="mt-4 text-center text-sm text-ink-dim">{t(mode === 'login' ? 'newHere' : 'alreadyRegistered')}{' '}<button type="button" className="text-accent hover:underline" onClick={() => onModeChange(mode === 'login' ? 'register' : 'login')}>{t(mode === 'login' ? 'createAccount' : 'signIn')}</button></p>}
    </form>
  </main>;
}
