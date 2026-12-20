import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { apiErrorText, projectsApi, type ProjectShare } from '@/lib/api';
import { usePreferredLocale } from '@/lib/locale';
import { Button } from '@/components/ui/Button';
import { Input, Label } from '@/components/ui/Input';

export function ProjectSharesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const locale = usePreferredLocale();
  const ru = locale === 'ru';
  const [shares, setShares] = useState<ProjectShare[]>([]);
  const [label, setLabel] = useState('');
  const [role, setRole] = useState<'view' | 'edit'>('view');
  const [days, setDays] = useState(30);
  const [allowExport, setAllowExport] = useState(false);
  const [createdUrl, setCreatedUrl] = useState('');
  const [error, setError] = useState<unknown | null>(null);

  const load = useCallback(async () => { if (projectId) try { setShares(await projectsApi.shares(projectId)); } catch (reason) { setError(reason); } }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  async function create(event: FormEvent) {
    event.preventDefault(); if (!projectId) return;
    try {
      const share = await projectsApi.createShare(projectId, { label: label.trim(), role, expires_days: days, allow_export: allowExport });
      const url = new URL(window.location.href);
      url.pathname = `${url.pathname}`;
      url.hash = `/p/${projectId}/data?share=${encodeURIComponent(share.token ?? '')}`;
      setCreatedUrl(url.toString()); setLabel(''); await load();
    } catch (reason) { setError(reason); }
  }

  async function revoke(id: string) { if (!projectId) return; try { await projectsApi.revokeShare(projectId, id); await load(); } catch (reason) { setError(reason); } }

  return <main className="h-full overflow-auto p-5"><div className="mx-auto max-w-3xl space-y-5">
    <header><h1 className="text-lg font-semibold">{ru ? 'Ссылки доступа' : 'Share links'}</h1><p className="mt-1 text-sm text-ink-dim">{ru ? 'Ссылки действуют до 90 дней. Секрет показывается только при создании.' : 'Links can last up to 90 days. The secret is shown only when created.'}</p></header>
    <form onSubmit={create} className="space-y-3 rounded border border-hairline bg-surface-2 p-4">
      <div><Label htmlFor="share-label">{ru ? 'Название' : 'Link name'}</Label><Input id="share-label" value={label} onChange={(event) => setLabel(event.target.value)} required maxLength={160} /></div>
      <div className="flex flex-wrap items-center gap-3"><label className="text-sm">{ru ? 'Роль' : 'Role'} <select className="ml-1 h-8 rounded border border-hairline bg-surface px-2" value={role} onChange={(event) => setRole(event.target.value as 'view'|'edit')}><option value="view">{ru ? 'Просмотр' : 'View'}</option><option value="edit">{ru ? 'Редактирование' : 'Edit'}</option></select></label><label className="text-sm">{ru ? 'Дней' : 'Days'} <input className="ml-1 h-8 w-20 rounded border border-hairline bg-surface px-2" type="number" min={1} max={90} value={days} onChange={(event) => setDays(Number(event.target.value))} /></label><label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={allowExport} onChange={(event) => setAllowExport(event.target.checked)} />{ru ? 'Разрешить экспорт' : 'Allow export'}</label></div>
      <Button type="submit" variant="solid">{ru ? 'Создать ссылку' : 'Create link'}</Button>
    </form>
    {createdUrl && <div className="rounded border border-accent/40 bg-surface-2 p-3"><p className="mb-2 text-sm">{ru ? 'Скопируйте секретную ссылку сейчас:' : 'Copy this secret link now:'}</p><Input readOnly value={createdUrl} onFocus={(event) => event.currentTarget.select()} /><Button className="mt-2" size="xs" onClick={() => void navigator.clipboard.writeText(createdUrl)}>{ru ? 'Копировать' : 'Copy link'}</Button></div>}
    {error !== null && <p role="alert" className="text-sm text-danger">{apiErrorText(error, locale)}</p>}
    <ul className="space-y-2">{shares.map((share) => <li key={share.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-hairline p-3"><div><div className="text-sm font-medium">{share.label}</div><div className="text-xs text-ink-dim">{share.role} · {new Date(share.expires_at).toLocaleString()} · {share.allow_export ? (ru ? 'экспорт разрешён' : 'export allowed') : (ru ? 'без экспорта' : 'no export')}</div></div>{!share.revoked_at ? <Button size="xs" variant="danger" onClick={() => void revoke(share.id)}>{ru ? 'Отозвать' : 'Revoke'}</Button> : <span className="text-xs text-ink-faint">{ru ? 'Отозвана' : 'Revoked'}</span>}</li>)}</ul>
  </div></main>;
}
