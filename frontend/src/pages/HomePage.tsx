import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Anvil, Plus } from 'lucide-react';
import { apiErrorText, projectsApi, type ProjectSummary } from '@/lib/api';
import { fmtNum } from '@/lib/utils';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { NewProjectDialog } from '@/components/home/NewProjectDialog';
import { ProjectCard } from '@/components/home/ProjectCard';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { usePreferredLocale, translate } from '@/lib/locale';

export function HomePage() {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const [newOpen, setNewOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const page = await projectsApi.list(null, 50);
      setProjects(page.items);
      setNextCursor(page.next_cursor);
      setError(null);
    } catch (reason) {
      setError(reason);
    }
  }, []);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await projectsApi.list(nextCursor, 50);
      setProjects((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.next_cursor);
    } catch (reason) {
      setError(reason);
    } finally { setLoadingMore(false); }
  };

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setNewOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const action = <Button variant="solid" onClick={() => setNewOpen(true)}><Plus /> {t('newProject')}</Button>;
  return <div className="min-h-screen">
    <SiteHeader />
    <main className="mx-auto w-full max-w-5xl space-y-5 px-4 pb-16 pt-5">
      <div className="flex justify-end"><Link to="/trash" className="text-xs text-accent hover:underline">{t('projectTrash')}</Link></div>
      <section className="texture-brushed animate-rise rounded-(--radius-panel) border border-hairline px-6 py-10 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">CoDataForge</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-dim">{t('serverProjectsIntro')}</p>
        <div className="mt-5 inline-flex items-center gap-2 rounded-(--radius-control) border border-hairline bg-surface/70 px-2.5 py-1"><span className="tech-label">{t('projectsLoaded')}</span><span className="font-mono text-[13px] tabular-nums text-ink">{fmtNum(projects?.length)}</span></div>
      </section>
      {error ? <EmptyState icon={Anvil} title={t('projectLoadError')} description={apiErrorText(error, locale, 'projectLoadError')} action={<Button onClick={() => void refresh()}>{t('retry')}</Button>} /> : projects && projects.length === 0 ? <EmptyState icon={Anvil} title={t('firstProject')} description={t('projectEmpty')} action={action} /> : projects ? <section className="animate-rise space-y-3" aria-label={t('projectsLoaded')}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="tech-label">{t('projectsLoaded')} · {fmtNum(projects.length)}</h2>{action}</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{projects.map((project, i) => <div key={project.id} className="animate-rise" style={{ animationDelay: `${Math.min(i, 9) * 35}ms` }}><ProjectCard project={project} exampleCount={undefined} onChanged={() => void refresh()} /></div>)}</div>
        {nextCursor && <div className="flex justify-center"><Button variant="outline" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? t('wait') : t('loadMoreProjects')}</Button></div>}
      </section> : null}
    </main>
    <NewProjectDialog open={newOpen} onOpenChange={setNewOpen} onCreated={() => void refresh()} />
  </div>;
}
