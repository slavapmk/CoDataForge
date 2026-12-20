import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { authApi, type AuthSessionInfo } from '@/lib/auth';
import { Button } from '@/components/ui/Button';
import { Input, Label } from '@/components/ui/Input';
import { apiErrorText } from '@/lib/api';
import { usePreferredLocale, translate } from '@/lib/locale';

export function AccountSecurity() {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const [sessions, setSessions] = useState<AuthSessionInfo[]>([]);
  const [error, setError] = useState<unknown | null>(null);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => { try { setSessions(await authApi.sessions()); } catch (reason) { setError(reason); } finally { setLoading(false); } }, []);
  useEffect(() => { void load(); }, [load]);

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(null); setNotice('');
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const current = String(form.get('current') ?? ''); const next = String(form.get('next') ?? '');
    if (next !== String(form.get('confirm') ?? '')) { setError('mismatch'); return; }
    try { await authApi.changePassword(current, next); setNotice(t('passwordChanged')); formElement.reset(); await load(); }
    catch (reason) { setError(reason); }
  }

  async function changeLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(null); setNotice('');
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const current = String(form.get('login-current-password') ?? '');
    const login = String(form.get('login-next') ?? '').trim();
    try {
      const result = await authApi.changeLogin(current, login);
      if (result.user?.login) window.dispatchEvent(new CustomEvent('auth-login-updated', { detail: { login: result.user.login } }));
      setNotice(t('loginChanged')); formElement.reset();
    } catch (reason) { setError(reason); }
  }

  async function revoke(id: string) { try { await authApi.revokeSession(id); await load(); } catch (reason) { setError(reason); } }
  async function deleteAccount() {
    if (!window.confirm(t('deleteAccountConfirm'))) return;
    try { await authApi.deleteAccount(); window.location.hash = '#/'; window.location.reload(); }
    catch (reason) { setError(reason); }
  }

  return <section className="space-y-4 rounded border border-hairline bg-surface-2 p-4"><div><h2 className="text-sm font-semibold">{t('accountSecurity')}</h2><p className="text-xs text-ink-dim">{t('changePasswordHelp')}</p></div>
    <form onSubmit={changeLogin} className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="login-current-password">{t('currentPassword')}</Label><Input id="login-current-password" name="login-current-password" type="password" required autoComplete="current-password" /></div><div><Label htmlFor="login-next">{t('newLogin')}</Label><Input id="login-next" name="login-next" required minLength={1} maxLength={64} autoComplete="username" /></div><div className="sm:col-span-2"><Button type="submit" size="sm" variant="outline">{t('changeLogin')}</Button></div></form>
    <form onSubmit={changePassword} className="grid gap-2 sm:grid-cols-3"><div><Label htmlFor="security-current">{t('currentPassword')}</Label><Input id="security-current" name="current" type="password" required autoComplete="current-password" /></div><div><Label htmlFor="security-next">{t('newPassword')}</Label><Input id="security-next" name="next" type="password" required minLength={12} autoComplete="new-password" /></div><div><Label htmlFor="security-confirm">{t('confirmPasswordAgain')}</Label><Input id="security-confirm" name="confirm" type="password" required minLength={12} autoComplete="new-password" /></div><div className="sm:col-span-3"><Button type="submit" size="sm" variant="solid">{t('changePassword')}</Button></div></form>
    {error !== null && <p role="alert" className="text-sm text-danger">{error === 'mismatch' ? t('mismatch') : apiErrorText(error, locale)}</p>}{notice && <p role="status" className="text-sm text-ok">{notice}</p>}
    <div><h3 className="mb-2 text-xs font-semibold text-ink">{t('sessions')}</h3><ul className="space-y-2">{!loading && sessions.length === 0 && <li className="text-xs text-ink-dim">{t('noActiveSessions')}</li>}{sessions.map((session) => <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-hairline bg-surface p-2 text-xs"><span className="min-w-0 flex-1"><span className="block truncate font-medium">{session.user_agent || t('browser')} {session.current ? `(${t('currentSession')})` : ''}</span><span className="block text-ink-dim">{t('createdAt')}: {new Date(session.created_at).toLocaleString(locale)} · {t('lastActivity')}: {new Date(session.last_seen_at).toLocaleString(locale)}</span></span>{!session.current && <Button size="xs" variant="ghost" onClick={() => { if (window.confirm(t('revokeSessionConfirm'))) void revoke(session.id); }}>{t('signOut')}</Button>}</li>)}</ul></div>{loading && <p className="text-xs text-ink-faint">{t('loadingSessions')}</p>}
    <div className="border-t border-hairline pt-3"><Button size="xs" variant="danger" onClick={() => void deleteAccount()}>{t('accountDeleted')}</Button></div>
  </section>;
}
