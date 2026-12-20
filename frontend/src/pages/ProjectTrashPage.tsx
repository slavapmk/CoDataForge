import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { apiErrorText, projectsApi, type ProjectSummary } from '@/lib/api';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { usePreferredLocale, translate } from '@/lib/locale';

export function ProjectTrashPage() {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [error, setError] = useState<unknown | null>(null);
  const load = useCallback(async () => { try { setProjects(await projectsApi.trash()); setError(null); } catch (reason) { setError(reason); } }, []);
  useEffect(() => { void load(); }, [load]);
  async function restore(project: ProjectSummary) {
    if (!window.confirm(`${t('restoreProjectConfirm')} "${project.name}"?`)) return;
    try { await projectsApi.restore(project.id); await load(); } catch (reason) { setError(reason); }
  }
  async function remove(project: ProjectSummary) {
    if (!window.confirm(`${t('permanentProjectConfirm')} "${project.name}"`)) return;
    try { await projectsApi.permanentlyDelete(project.id); await load(); } catch (reason) { setError(reason); }
  }
  return <div className="min-h-screen"><SiteHeader /><main className="mx-auto max-w-4xl space-y-4 p-5"><header><h1 className="text-lg font-semibold">{t('projectTrash')}</h1><p className="text-sm text-ink-dim">{t('projectTrashHelp')}</p></header>{error !== null && <p role="alert" className="text-sm text-danger">{apiErrorText(error, locale, 'projectLoadError')}</p>}{projects.length === 0 ? <EmptyState icon={Trash2} title={t('projectTrashEmpty')} description={t('projectTrashEmptyHelp')} /> : <ul className="space-y-2">{projects.map((project) => {
    const canDeletePermanently = project.my_role === 'owner';
    return <li key={project.id} className="flex flex-wrap items-center gap-3 rounded border border-hairline bg-surface-2 p-3"><div className="min-w-40 flex-1"><div className="font-medium">{project.name}</div><div className="text-xs text-ink-dim">{t(`role_${project.my_role}` as 'role_owner'|'role_co_owner'|'role_editor'|'role_reader')}</div></div><Button size="xs" onClick={() => void restore(project)} disabled={!['owner','co_owner'].includes(project.my_role)}>{t('restore')}</Button>{canDeletePermanently && <Button size="xs" variant="danger" onClick={() => void remove(project)}>{t('deletePermanently')}</Button>}</li>;
  })}</ul>}</main></div>;
}
