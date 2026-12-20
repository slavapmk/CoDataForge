import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { apiErrorText, projectsApi, type ProjectMember, type ProjectMemberRole, type ProjectShare } from '@/lib/api';
import { usePreferredLocale } from '@/lib/locale';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/Dialog';
import { Input, Label } from '@/components/ui/Input';

export function canManageMembers(role: ProjectMemberRole | undefined): boolean {
  return role === 'owner' || role === 'co_owner';
}

export function canTransferOwnership(role: ProjectMemberRole | undefined): boolean {
  return role === 'owner';
}

const memberRoles: ProjectMemberRole[] = ['co_owner', 'editor', 'reader'];

export function ProjectSharesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const locale = usePreferredLocale();
  const ru = locale === 'ru';
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [myRole, setMyRole] = useState<ProjectMemberRole>();
  const [shares, setShares] = useState<ProjectShare[]>([]);
  const [memberLogin, setMemberLogin] = useState('');
  const [memberRole, setMemberRole] = useState<'co_owner' | 'editor' | 'reader'>('reader');
  const [label, setLabel] = useState('');
  const [shareRole, setShareRole] = useState<'view' | 'edit'>('view');
  const [days, setDays] = useState(30);
  const [allowExport, setAllowExport] = useState(false);
  const [createdUrl, setCreatedUrl] = useState('');
  const [transferTarget, setTransferTarget] = useState<ProjectMember | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null); setNotice('');
    try {
      const project = await projectsApi.get(projectId, { shareToken: null });
      setMyRole(project.my_role);
      if (canManageMembers(project.my_role)) {
        const [nextMembers, nextShares] = await Promise.all([projectsApi.members(projectId), projectsApi.shares(projectId)]);
        setMembers(nextMembers);
        setShares(nextShares);
      } else {
        setMembers([]);
        setShares([]);
      }
    } catch (reason) {
      setError(reason);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);

  async function addMember(event: FormEvent) {
    event.preventDefault();
    if (!projectId) return;
    setBusy(true); setError(null); setNotice('');
    try {
      await projectsApi.addMember(projectId, { login: memberLogin.trim(), role: memberRole });
      setMemberLogin('');
      await load();
      setNotice(ru ? 'Участник добавлен.' : 'Member added.');
    } catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  async function updateMember(member: ProjectMember, role: 'co_owner' | 'editor' | 'reader') {
    if (!projectId || member.role === 'owner') return;
    setBusy(true); setError(null); setNotice('');
    try { await projectsApi.addMember(projectId, { login: member.login, role }); await load(); setNotice(ru ? 'Роль участника обновлена.' : 'Member role updated.'); }
    catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  async function removeMember(member: ProjectMember) {
    if (!projectId || member.role === 'owner') return;
    setBusy(true); setError(null); setNotice('');
    try { await projectsApi.removeMember(projectId, member.user_id); await load(); setNotice(ru ? 'Доступ участника отозван.' : 'Member access removed.'); }
    catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  async function transferOwnership() {
    if (!projectId || !transferTarget || !canTransferOwnership(myRole)) return;
    setBusy(true); setError(null); setNotice('');
    try {
      await projectsApi.transferOwner(projectId, transferTarget.user_id);
      setTransferTarget(null);
      await load();
      setNotice(ru ? 'Владение передано. Теперь вы совладелец.' : 'Ownership transferred. You are now a co-owner.');
    } catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  async function createShare(event: FormEvent) {
    event.preventDefault(); if (!projectId) return;
    setBusy(true); setError(null); setNotice('');
    try {
      const share = await projectsApi.createShare(projectId, { label: label.trim(), role: shareRole, expires_days: days, allow_export: allowExport });
      const url = new URL(window.location.href);
      url.hash = `/p/${projectId}/data?share=${encodeURIComponent(share.token ?? '')}`;
      setCreatedUrl(url.toString()); setLabel(''); await load();
      setNotice(ru ? 'Ссылка создана.' : 'Share link created.');
    } catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  async function revokeShare(id: string) {
    if (!projectId) return;
    setBusy(true); setError(null); setNotice('');
    try { await projectsApi.revokeShare(projectId, id); await load(); setNotice(ru ? 'Ссылка отозвана.' : 'Share link revoked.'); }
    catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }

  const roleLabel = (role: ProjectMemberRole) => ({
    owner: ru ? 'Владелец' : 'Owner',
    co_owner: ru ? 'Совладелец' : 'Co-owner',
    editor: ru ? 'Редактор' : 'Editor',
    reader: ru ? 'Читатель' : 'Reader',
  })[role];

  return <main className="h-full overflow-auto p-4 sm:p-5"><div className="mx-auto max-w-3xl space-y-6">
    <header><h1 className="text-lg font-semibold">{ru ? 'Участники и ссылки доступа' : 'Members and share links'}</h1><p className="mt-1 text-sm text-ink-dim">{ru ? 'Управляйте участниками проекта и отдельными ссылками доступа.' : 'Manage project members and separate access links.'}</p></header>
    {error !== null && <p role="alert" className="rounded border border-danger/40 bg-surface-2 p-3 text-sm text-danger">{apiErrorText(error, locale)}</p>}
    {notice && <p role="status" aria-live="polite" className="text-sm text-ink-dim">{notice}</p>}
    {loading ? <p role="status" aria-live="polite" className="text-sm text-ink-dim">{ru ? 'Загрузка участников и ссылок…' : 'Loading members and links…'}</p> : !canManageMembers(myRole) ? <p className="rounded border border-hairline p-4 text-sm text-ink-dim">{ru ? 'Управление участниками и ссылками доступно владельцу и совладельцам.' : 'Member and link management is available to the owner and co-owners.'}</p> : <>
      <section aria-labelledby="members-heading" className="space-y-3">
        <div><h2 id="members-heading" className="font-semibold">{ru ? 'Участники проекта' : 'Project members'}</h2><p className="mt-1 text-sm text-ink-dim">{ru ? 'Добавляйте активные аккаунты по логину и меняйте их роли.' : 'Add active accounts by login and change their roles.'}</p></div>
        <form onSubmit={addMember} aria-busy={busy} className="flex flex-col gap-3 rounded border border-hairline bg-surface-2 p-4 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1"><Label htmlFor="member-login">{ru ? 'Логин участника' : 'Member login'}</Label><Input id="member-login" value={memberLogin} onChange={(event) => setMemberLogin(event.target.value)} autoComplete="off" required maxLength={64} disabled={busy} /></div>
          <label className="grid gap-1 text-sm">{ru ? 'Роль' : 'Role'}<select aria-label={ru ? 'Роль нового участника' : 'New member role'} className="h-10 rounded border border-hairline bg-surface px-3" value={memberRole} onChange={(event) => setMemberRole(event.target.value as typeof memberRole)} disabled={busy}>{memberRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}</select></label>
          <Button type="submit" variant="solid" disabled={busy || !memberLogin.trim()}>{busy ? (ru ? 'Сохранение…' : 'Saving…') : (ru ? 'Добавить' : 'Add member')}</Button>
        </form>
        <ul className="space-y-2" aria-live="polite">{members.map((member) => <MemberRow key={member.user_id} member={member} roleLabel={roleLabel} canTransfer={canTransferOwnership(myRole)} busy={busy} ru={ru} onRoleChange={updateMember} onRemove={removeMember} onTransfer={setTransferTarget} />)}</ul>
        {members.length === 0 && <p className="text-sm text-ink-dim">{ru ? 'Участников пока нет.' : 'No members yet.'}</p>}
      </section>

      <section aria-labelledby="shares-heading" className="space-y-3 border-t border-hairline pt-5">
        <div><h2 id="shares-heading" className="font-semibold">{ru ? 'Ссылки доступа' : 'Share links'}</h2><p className="mt-1 text-sm text-ink-dim">{ru ? 'Срок ссылки не может превышать 90 дней. Секрет показывается только при создании.' : 'Links can last up to 90 days. The secret is shown only when created.'}</p></div>
        <form onSubmit={createShare} aria-busy={busy} className="space-y-3 rounded border border-hairline bg-surface-2 p-4">
          <div><Label htmlFor="share-label">{ru ? 'Название ссылки' : 'Link name'}</Label><Input id="share-label" value={label} onChange={(event) => setLabel(event.target.value)} required maxLength={160} disabled={busy} /></div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">{ru ? 'Роль по ссылке' : 'Link role'}<select aria-label={ru ? 'Роль по ссылке' : 'Link role'} className="h-10 rounded border border-hairline bg-surface px-3" value={shareRole} onChange={(event) => setShareRole(event.target.value as typeof shareRole)} disabled={busy}><option value="view">{ru ? 'Просмотр' : 'View'}</option><option value="edit">{ru ? 'Редактирование' : 'Edit'}</option></select></label>
            <label className="grid gap-1 text-sm">{ru ? 'Дней' : 'Days'}<input aria-label={ru ? 'Дней' : 'Days'} className="h-10 w-24 rounded border border-hairline bg-surface px-3" type="number" min={1} max={90} value={days} onChange={(event) => setDays(Number(event.target.value))} disabled={busy} /></label>
            <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={allowExport} onChange={(event) => setAllowExport(event.target.checked)} disabled={busy} />{ru ? 'Разрешить экспорт' : 'Allow export'}</label>
            <Button type="submit" variant="solid" disabled={busy || !label.trim()}>{busy ? (ru ? 'Сохранение…' : 'Saving…') : (ru ? 'Создать ссылку' : 'Create link')}</Button>
          </div>
        </form>
        {createdUrl && <div className="rounded border border-accent/40 bg-surface-2 p-3"><p className="mb-2 text-sm">{ru ? 'Скопируйте секретную ссылку сейчас:' : 'Copy this secret link now:'}</p><Input aria-label={ru ? 'Созданная ссылка' : 'Created link'} readOnly value={createdUrl} onFocus={(event) => event.currentTarget.select()} /><Button className="mt-2" size="xs" onClick={() => void navigator.clipboard.writeText(createdUrl)}>{ru ? 'Копировать' : 'Copy link'}</Button></div>}
        <ul className="space-y-2">{shares.map((share) => <li key={share.id} className="flex flex-wrap items-center justify-between gap-3 rounded border border-hairline p-3"><div className="min-w-0"><div className="text-sm font-medium">{share.label}</div><div className="text-xs text-ink-dim">{share.role} · {new Date(share.expires_at).toLocaleString()} · {share.allow_export ? (ru ? 'экспорт разрешён' : 'export allowed') : (ru ? 'экспорт запрещён' : 'no export')}</div></div>{!share.revoked_at ? <Button size="xs" variant="danger" disabled={busy} onClick={() => void revokeShare(share.id)}>{ru ? 'Отозвать' : 'Revoke'}</Button> : <span className="text-xs text-ink-faint">{ru ? 'Отозвана' : 'Revoked'}</span>}</li>)}</ul>
      </section>
    </>}
    <Dialog open={transferTarget !== null} onOpenChange={(open) => { if (!open && !busy) setTransferTarget(null); }}>
      {transferTarget && <DialogContent title={ru ? 'Передать владение проектом?' : 'Transfer project ownership?'} description={ru ? `Владельцем станет ${transferTarget.login}. Вы останетесь совладельцем и сможете управлять участниками и ссылками.` : `${transferTarget.login} will become the owner. You will become a co-owner and can still manage members and links.`} closeLabel={ru ? 'Закрыть' : 'Close'}>
        <DialogFooter><Button disabled={busy} onClick={() => setTransferTarget(null)}>{ru ? 'Отмена' : 'Cancel'}</Button><Button variant="solid" disabled={busy} onClick={() => void transferOwnership()}>{busy ? (ru ? 'Передача…' : 'Transferring…') : (ru ? 'Подтвердить передачу' : 'Confirm transfer')}</Button></DialogFooter>
      </DialogContent>}
    </Dialog>
  </div></main>;
}

function MemberRow({ member, roleLabel, canTransfer, busy, ru, onRoleChange, onRemove, onTransfer }: {
  member: ProjectMember;
  roleLabel: (role: ProjectMemberRole) => string;
  canTransfer: boolean;
  busy: boolean;
  ru: boolean;
  onRoleChange: (member: ProjectMember, role: 'co_owner' | 'editor' | 'reader') => void;
  onRemove: (member: ProjectMember) => void;
  onTransfer: (member: ProjectMember) => void;
}) {
  return <li className="flex flex-col gap-3 rounded border border-hairline p-3 sm:flex-row sm:items-center sm:justify-between">
    <div className="min-w-0"><div className="break-all text-sm font-medium">{member.login}</div><div className="text-xs text-ink-dim">{roleLabel(member.role)}</div></div>
    {member.role !== 'owner' && <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`role-${member.user_id}`}>{ru ? `Роль для ${member.login}` : `Role for ${member.login}`}</label>
      <select id={`role-${member.user_id}`} aria-label={ru ? `Роль для ${member.login}` : `Role for ${member.login}`} className="h-10 rounded border border-hairline bg-surface px-3 text-sm" value={member.role} onChange={(event) => onRoleChange(member, event.target.value as 'co_owner' | 'editor' | 'reader')} disabled={busy}>
        {memberRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
      </select>
      <Button size="xs" variant="danger" disabled={busy} onClick={() => onRemove(member)}>{ru ? 'Отозвать доступ' : 'Remove access'}</Button>
      {canTransfer && <Button size="xs" disabled={busy} onClick={() => onTransfer(member)}>{ru ? 'Передать владение' : 'Transfer ownership'}</Button>}
    </div>}
  </li>;
}
