import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ShieldCheck, Upload } from 'lucide-react';
import { useProject, useProjectCounts } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Controls';
import { EmptyState } from '@/components/ui/EmptyState';
import { ScanSection } from '@/components/quality/ScanSection';
import { CleanSection } from '@/components/quality/CleanSection';
import { DedupSection } from '@/components/quality/DedupSection';
import { DecontaminateSection } from '@/components/quality/DecontaminateSection';
import { preferredLocale, translate } from '@/lib/locale';
import { apiErrorText, conversationsApi, type ServerConversation } from '@/lib/api';
import { useServerProjectExamples } from '@/lib/serverProjectExamples';

export function QualityPage() {
  const locale = preferredLocale();
  const { projectId } = useParams<{ projectId: string }>();
  const server = useServerProjectExamples(projectId);
  const [selected, setSelected] = useState<{ projectId: string; id: string; state: 'loading' | 'ready' | 'error'; conversation?: ServerConversation } | null>(null);
  useEffect(() => { setSelected(null); }, [projectId]);
  const localMode = server.status === 'not-found';
  const project = useProject(projectId, localMode);
  const counts = useProjectCounts(localMode);
  const total = projectId ? counts?.[projectId] : undefined;
  if (!projectId) return null;
  if (server.projectId !== projectId) return <div className="flex h-full items-center justify-center"><Spinner className="size-5" /></div>;
  async function openConversation(id: string) {
    if (!projectId) return;
    const requestedProject = projectId;
    setSelected({ projectId: requestedProject, id, state: 'loading' });
    try {
      const conversation = await conversationsApi.get(requestedProject, id);
      setSelected((current) => {
        if (!current || current.projectId !== requestedProject || current.id !== id) return current;
        return conversation.project_id === requestedProject
          ? { projectId: requestedProject, id, state: 'ready', conversation }
          : { projectId: requestedProject, id, state: 'error' };
      });
    } catch { setSelected((current) => current && current.projectId === requestedProject && current.id === id ? { projectId: requestedProject, id, state: 'error' } : current); }
  }
  if (server.status === 'loading' || server.status === 'checking' || (localMode && (!project || total === undefined))) return <div className="flex h-full items-center justify-center"><Spinner className="size-5" /></div>;
  if (server.status === 'error') return <div role="alert" className="m-6 rounded border border-danger/40 bg-danger/10 p-4 text-sm text-danger">{apiErrorText(server.error, locale)}</div>;
  if (server.status === 'ready') return <div className="h-full overflow-y-auto"><div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
    <header><h1 className="text-lg font-semibold text-ink">{translate(locale, 'pageQuality')}</h1><p className="mt-0.5 text-[13px] text-ink-dim">{translate(locale, 'qualityIntro')}</p></header>
    {server.rows.length === 0 ? <EmptyState icon={ShieldCheck} title={translate(locale, 'nothingToCheck')} description={translate(locale, 'qualityEmptyHelp')} className="w-full" /> : <>
      <p role="status" className="rounded border border-hairline bg-surface-2 p-3 text-sm text-ink-dim">{locale === 'ru' ? `Страница: ${server.rows.length} диалогов. Тело загружается только для выбранного диалога. Серверный режим доступен только для чтения.` : `Showing ${server.rows.length} conversations from this server page. Bodies load only for the selected conversation. Server mode is read-only.`}</p>
      <div className="space-y-3">{server.rows.map((row) => <article key={row.id} className="rounded border border-hairline bg-surface-2 p-3"><button type="button" className="min-h-11 text-left text-sm font-medium text-ink underline-offset-2 hover:underline" onClick={() => void openConversation(row.id)}>{row.preview || row.id}</button><p className="text-xs text-ink-faint">{row.type || 'sft'} · {row.status}</p>{selected?.projectId === projectId && selected.id === row.id && (selected.state === 'loading' ? <p role="status" className="mt-2 text-xs">{locale === 'ru' ? 'Загрузка диалога…' : 'Loading conversation…'}</p> : selected.state === 'error' ? <p role="alert" className="mt-2 text-xs text-danger">{locale === 'ru' ? 'Не удалось загрузить диалог.' : 'Could not load conversation.'}</p> : <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap text-xs text-ink-dim">{JSON.stringify(selected.conversation?.data, null, 2)}</pre>)}</article>)}</div>
      {server.nextCursor && <button type="button" className="min-h-11 rounded border border-hairline px-4 text-sm" onClick={server.loadMore} disabled={server.loadingMore}>{server.loadingMore ? (locale === 'ru' ? 'Загрузка…' : 'Loading…') : (locale === 'ru' ? 'Загрузить следующую страницу' : 'Load next page')}</button>}
    </>}
  </div></div>;
  if (!project || total === undefined) return <div className="flex h-full items-center justify-center"><Spinner className="size-5" /></div>;
  if (total === 0) return <div className="flex h-full items-center justify-center overflow-y-auto p-6"><EmptyState icon={ShieldCheck} title={translate(locale, 'nothingToCheck')} description={translate(locale, 'qualityEmptyHelp')} action={<Link to="../import" className={cn(buttonVariants({ variant: 'solid', size: 'sm' }))}><Upload />{translate(locale, 'importData')}</Link>} className="w-full max-w-xl" /></div>;
  let riseIdx = 0;
  const rise = () => ({ animationDelay: `${riseIdx++ * 40}ms` });
  return <div className="h-full overflow-y-auto"><div className="mx-auto flex max-w-4xl flex-col gap-4 p-6"><header><h1 className="text-lg font-semibold text-ink">{translate(locale, 'pageQuality')}</h1><p className="mt-0.5 text-[13px] text-ink-dim">{translate(locale, 'qualityIntro')}</p></header><ScanSection projectId={projectId} project={project} style={rise()} /><CleanSection projectId={projectId} style={rise()} /><DedupSection projectId={projectId} style={rise()} /><DecontaminateSection projectId={projectId} style={rise()} /></div></div>;
}
