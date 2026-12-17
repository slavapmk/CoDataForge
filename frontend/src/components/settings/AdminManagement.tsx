import { useCallback, useEffect, useState } from 'react';
import { adminApi, apiErrorText, type AdminUser, type ProjectSummary, type ServerConversation, type ServerConversationSummary } from '@/lib/api';
import { authApi } from '@/lib/auth';
import { Button } from '@/components/ui/Button';
import { Switch } from '@/components/ui/Controls';
import { preferredLocale, translate } from '@/lib/locale';

export function AdminManagement() {
  const locale = preferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const [isAdmin, setIsAdmin] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [expandedTrashProject, setExpandedTrashProject] = useState<string | null>(null);
  const [trashConversations, setTrashConversations] = useState<Record<string, ServerConversationSummary[]>>({});
  const [trashConversationCursors, setTrashConversationCursors] = useState<Record<string, string | null>>({});
  const [trashConversationsLoading, setTrashConversationsLoading] = useState<Record<string, boolean>>({});
  const [trashConversationDetails, setTrashConversationDetails] = useState<Record<string, ServerConversation>>({});
  const [trashDetailsLoading, setTrashDetailsLoading] = useState<Record<string, boolean>>({});
  const [trashContentErrors, setTrashContentErrors] = useState<Record<string, unknown>>({});
  const [owners, setOwners] = useState<Record<string, string>>({});
  const [registrationEnabled, setRegistrationEnabled] = useState<boolean | null>(null);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [userSessions, setUserSessions] = useState<Record<string, Awaited<ReturnType<typeof adminApi.userSessions>>>>({});
  const [sessionsLoading, setSessionsLoading] = useState<Record<string, boolean>>({});
  const [sessionsError, setSessionsError] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<unknown | null>(null);
  const load = useCallback(async () => {
    try {
      const session = await authApi.me();
      const admin = session.user?.role === 'admin'; setIsAdmin(admin);
      if (!admin) return;
      const [accountRows, trashRows, registration] = await Promise.all([adminApi.users(), adminApi.trashProjects(), adminApi.registrationSetting()]);
      setUsers(accountRows); setProjects(trashRows); setRegistrationEnabled(registration.enabled);
    } catch (reason) { setError(reason); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function toggle(user: AdminUser) {
    const prompt = user.active ? `${t('block')} ${user.login}? ${locale === 'ru' ? 'Активные сеансы будут завершены.' : 'Their active sessions will end.'}` : `${t('unblock')} ${user.login}?`;
    if (!window.confirm(prompt)) return;
    try { await adminApi.blockUser(user.id, user.active); await load(); } catch (reason) { setError(reason); }
  }
  async function remove(user: AdminUser) {
    if (!window.confirm(`${t('delete')} ${user.login}? ${locale === 'ru' ? 'Владение проектами будет передано или проекты попадут в корзину.' : 'Project ownership will be transferred or moved to server trash.'}`)) return;
    try { await adminApi.deleteUser(user.id); setUserSessions((current) => { const next = { ...current }; delete next[user.id]; return next; }); await load(); } catch (reason) { setError(reason); }
  }
  async function restore(project: ProjectSummary) {
    const login = owners[project.id]?.trim();
    if (!login || !window.confirm(`${t('restore')} ${project.name} ${locale === 'ru' ? 'и назначить владельцем' : 'and assign it to'} ${login}?`)) return;
    try { await adminApi.restoreProject(project.id, login); await load(); } catch (reason) { setError(reason); }
  }

  async function deleteOrphan(project: ProjectSummary) {
    if (project.owner_id !== null || !window.confirm(`${t('deletePermanently')} ${project.name}?`)) return;
    try { await adminApi.permanentlyDeleteOrphanProject(project.id); await load(); }
    catch (reason) { setError(reason); }
  }

  async function toggleTrashContents(project: ProjectSummary) {
    if (expandedTrashProject === project.id) { setExpandedTrashProject(null); return; }
    setExpandedTrashProject(project.id);
    if (trashConversations[project.id]) return;
    setTrashConversationsLoading((current) => ({ ...current, [project.id]: true }));
    setTrashContentErrors((current) => ({ ...current, [project.id]: null }));
    try {
      const page = await adminApi.trashProjectConversations(project.id, null, 50);
      setTrashConversations((current) => ({ ...current, [project.id]: page.items }));
      setTrashConversationCursors((current) => ({ ...current, [project.id]: page.next_cursor }));
    } catch (reason) { setTrashContentErrors((current) => ({ ...current, [project.id]: reason })); }
    finally { setTrashConversationsLoading((current) => ({ ...current, [project.id]: false })); }
  }

  async function loadMoreTrashConversations(projectId: string) {
    const cursor = trashConversationCursors[projectId];
    if (!cursor || trashConversationsLoading[projectId]) return;
    setTrashConversationsLoading((current) => ({ ...current, [projectId]: true }));
    setTrashContentErrors((current) => ({ ...current, [projectId]: null }));
    try {
      const page = await adminApi.trashProjectConversations(projectId, cursor, 50);
      setTrashConversations((current) => ({ ...current, [projectId]: [...(current[projectId] ?? []), ...page.items] }));
      setTrashConversationCursors((current) => ({ ...current, [projectId]: page.next_cursor }));
    } catch (reason) { setTrashContentErrors((current) => ({ ...current, [projectId]: reason })); }
    finally { setTrashConversationsLoading((current) => ({ ...current, [projectId]: false })); }
  }

  async function toggleTrashConversation(projectId: string, conversationId: string) {
    const key = `${projectId}:${conversationId}`;
    if (trashConversationDetails[key]) {
      setTrashConversationDetails((current) => { const next = { ...current }; delete next[key]; return next; });
      return;
    }
    setTrashDetailsLoading((current) => ({ ...current, [key]: true }));
    setTrashContentErrors((current) => ({ ...current, [key]: null }));
    try { const detail = await adminApi.trashProjectConversation(projectId, conversationId); setTrashConversationDetails((current) => ({ ...current, [key]: detail })); }
    catch (reason) { setTrashContentErrors((current) => ({ ...current, [key]: reason })); }
    finally { setTrashDetailsLoading((current) => ({ ...current, [key]: false })); }
  }

  async function setRegistration(enabled: boolean) {
    try { const result = await adminApi.setRegistration(enabled); setRegistrationEnabled(result.enabled); }
    catch (reason) { setError(reason); }
  }

  async function toggleSessions(userId: string) {
    if (expandedUser === userId) { setExpandedUser(null); return; }
    setExpandedUser(userId);
    setSessionsLoading((current) => ({ ...current, [userId]: true }));
    setSessionsError((current) => ({ ...current, [userId]: null }));
    try { const rows = await adminApi.userSessions(userId); setUserSessions((current) => ({ ...current, [userId]: rows })); }
    catch (reason) { setSessionsError((current) => ({ ...current, [userId]: reason })); }
    finally { setSessionsLoading((current) => ({ ...current, [userId]: false })); }
  }

  async function revokeUserSession(userId: string, sessionId: string) {
    if (!window.confirm(t('revokeSessionConfirm'))) return;
    setSessionsError((current) => ({ ...current, [userId]: null }));
    try { await adminApi.revokeUserSession(userId, sessionId); setUserSessions((current) => ({ ...current, [userId]: (current[userId] ?? []).filter((session) => session.id !== sessionId) })); }
    catch (reason) { setSessionsError((current) => ({ ...current, [userId]: reason })); }
  }

  if (!isAdmin) return null;
  return <section className="space-y-4 rounded border border-hairline bg-surface-2 p-4"><div><h2 className="text-sm font-semibold">{t('administrator')}</h2><p className="text-xs text-ink-dim">{t('adminHelp')}</p></div>{error !== null && <p role="alert" className="text-sm text-danger">{apiErrorText(error, locale)}</p>}
    <div className="flex items-center justify-between gap-3 rounded border border-hairline bg-surface p-2"><div><p className="text-sm font-medium">{t('registration')}</p><p className="text-xs text-ink-dim">{t('registrationHelp')}</p></div><div className="flex items-center gap-2"><span className="text-xs text-ink-dim">{registrationEnabled ? t('registrationEnabled') : t('registrationDisabled')}</span><Switch checked={registrationEnabled ?? false} disabled={registrationEnabled === null} onCheckedChange={(checked) => void setRegistration(checked)} aria-label={t('registration')} /></div></div>
    <div className="space-y-2">{users.map((user) => <div key={user.id} className="min-w-0 rounded border border-hairline bg-surface p-2 text-sm"><div className="flex min-w-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between"><span className="min-w-0 break-words">{user.login} <span className="text-xs text-ink-faint">{t((`role_${user.role}`) as 'role_admin' | 'role_user')} · {t(user.active ? 'active' : 'blocked')}</span></span><div className="flex min-w-0 flex-wrap gap-1"><Button size="xs" variant="outline" onClick={() => void toggleSessions(user.id)}>{t('viewSessions')}</Button><Button size="xs" variant="outline" onClick={() => void toggle(user)}>{user.active ? t('block') : t('unblock')}</Button><Button size="xs" variant="danger" onClick={() => void remove(user)}>{t('delete')}</Button></div></div>{expandedUser === user.id && <ul className="mt-2 space-y-1 border-t border-hairline pt-2">{sessionsLoading[user.id] && <li className="text-xs text-ink-dim">{t('loadingUserSessions')}</li>}{sessionsError[user.id] != null && <li role="alert" className="text-xs text-danger">{apiErrorText(sessionsError[user.id], locale)}</li>}{!sessionsLoading[user.id] && sessionsError[user.id] == null && (userSessions[user.id] ?? []).length === 0 && <li className="text-xs text-ink-dim">{t('noActiveSessions')}</li>}{(userSessions[user.id] ?? []).map((session) => <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 text-xs"><span className="min-w-0 flex-1"><span className="block truncate">{session.user_agent || t('browser')} {session.current ? `(${t('currentSession')})` : ''}</span><span className="text-ink-dim">{t('createdAt')}: {new Date(session.created_at).toLocaleString(locale)} · {t('lastActivity')}: {new Date(session.last_seen_at).toLocaleString(locale)}</span></span>{!session.current && <Button size="xs" variant="ghost" onClick={() => void revokeUserSession(user.id, session.id)}>{t('revokeSession')}</Button>}</li>)}</ul>}</div>)}</div>
    {projects.length > 0 && <div><h3 className="mb-2 text-xs font-semibold uppercase text-ink-dim">{t('serverTrash')}</h3><ul className="space-y-2">{projects.map((project) => <li key={project.id} className="rounded border border-hairline bg-surface p-2"><div className="flex flex-wrap items-center gap-2"><span className="min-w-32 flex-1 text-sm">{project.name}</span><Button size="xs" variant="outline" onClick={() => void toggleTrashContents(project)} aria-expanded={expandedTrashProject === project.id}>{expandedTrashProject === project.id ? t('hideContents') : t('viewContents')}</Button>{project.owner_id === null && <><span className="text-xs text-ink-faint">{t('noOwner')}</span><Button size="xs" variant="danger" onClick={() => void deleteOrphan(project)}>{t('deletePermanently')}</Button></>}<select className="h-8 max-w-52 rounded border border-hairline bg-surface px-2 text-sm" value={owners[project.id] ?? ''} onChange={(event) => setOwners((current) => ({ ...current, [project.id]: event.target.value }))} aria-label={`${t('ownerLogin')}: ${project.name}`}><option value="">{t('chooseOwner')}</option>{users.filter((user) => user.active).map((user) => <option key={user.id} value={user.login}>{user.login}</option>)}</select><Button size="xs" onClick={() => void restore(project)} disabled={!owners[project.id]?.trim()}>{t('restore')}</Button></div>{expandedTrashProject === project.id && <div className="mt-2 space-y-2 border-t border-hairline pt-2"><p className="text-xs text-ink-dim">{t('orphanProjectReadOnly')}</p>{trashContentErrors[project.id] != null && <p role="alert" className="text-xs text-danger">{apiErrorText(trashContentErrors[project.id], locale)}</p>}{trashConversationsLoading[project.id] && <p role="status" className="text-xs text-ink-dim">{t('wait')}</p>}{!trashConversationsLoading[project.id] && (trashConversations[project.id] ?? []).length === 0 && trashContentErrors[project.id] == null && <p className="text-xs text-ink-dim">{t('noConversations')}</p>}<ul className="space-y-1">{(trashConversations[project.id] ?? []).map((conversation) => { const key = `${project.id}:${conversation.id}`; const detail = trashConversationDetails[key]; return <li key={conversation.id} className="rounded border border-hairline p-2"><div className="flex flex-wrap items-center gap-2"><span className="min-w-32 flex-1 text-xs">{conversation.preview || conversation.id}</span><span className="text-xs text-ink-dim">{t(conversation.status)}</span><span className="text-xs text-ink-dim">v{conversation.version}</span><Button size="xs" variant="ghost" onClick={() => void toggleTrashConversation(project.id, conversation.id)} aria-expanded={Boolean(detail)}>{detail ? t('hideContents') : t('viewConversation')}</Button></div>{trashDetailsLoading[key] && <p role="status" className="mt-2 text-xs text-ink-dim">{t('wait')}</p>}{trashContentErrors[key] != null && <p role="alert" className="mt-2 text-xs text-danger">{apiErrorText(trashContentErrors[key], locale)}</p>}{detail && <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-surface-2 p-2 text-xs">{JSON.stringify(detail.data, null, 2)}</pre>}</li>; })}</ul>{trashConversationCursors[project.id] && <Button size="xs" variant="outline" disabled={trashConversationsLoading[project.id]} onClick={() => void loadMoreTrashConversations(project.id)}>{t('loadMore')}</Button>}</div>}</li>)}</ul></div>}
  </section>;
}
