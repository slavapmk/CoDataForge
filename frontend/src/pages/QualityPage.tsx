import { useEffect, useRef, useState } from 'react';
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
import { usePreferredLocale, translate } from '@/lib/locale';
import { apiErrorText, conversationsApi, projectsApi, type ProjectAnalytics, type ServerConversation } from '@/lib/api';
import { scanServerDuplicates, type ServerDuplicate } from '@/lib/serverQuality';
import { useServerProjectExamples } from '@/lib/serverProjectExamples';

export function QualityPage() {
  const locale = usePreferredLocale();
  const { projectId } = useParams<{ projectId: string }>();
  const server = useServerProjectExamples(projectId);
  const [selected, setSelected] = useState<{ projectId: string; id: string; state: 'loading' | 'ready' | 'error'; conversation?: ServerConversation } | null>(null);
  const [analytics, setAnalytics] = useState<ProjectAnalytics | null>(null);
  const [analyticsError, setAnalyticsError] = useState(false);
  const [scan, setScan] = useState<{ state: 'idle' | 'running' | 'done' | 'error'; loaded: number; total: number; groups: ServerDuplicate[]; incomplete?: boolean; limit?: string }>({ state: 'idle', loaded: 0, total: 0, groups: [] });
  const scanController = useRef<AbortController | null>(null);
  const currentProjectId = useRef(projectId);
  currentProjectId.current = projectId;
  useEffect(() => () => { scanController.current?.abort(); scanController.current = null; }, [projectId]);
  useEffect(() => { setSelected(null); setAnalytics(null); setAnalyticsError(false); setScan({ state: 'idle', loaded: 0, total: 0, groups: [] }); }, [projectId]);
  useEffect(() => {
    if (server.status !== 'ready' || !projectId) return;
    let active = true;
    void projectsApi.analytics(projectId).then((value) => { if (active) { setAnalytics(value); setAnalyticsError(false); } }).catch(() => { if (active) setAnalyticsError(true); });
    return () => { active = false; };
  }, [projectId, server.status]);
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
  async function runServerScan() {
    if (!projectId || scan.state === 'running') return;
    setScan({ state: 'running', loaded: 0, total: 0, groups: [] });
    const controller = new AbortController();
    scanController.current?.abort();
    scanController.current = controller;
    const requestedProject = projectId;
    const isCurrent = () => !controller.signal.aborted && scanController.current === controller && requestedProject === currentProjectId.current;
    try {
      const result = await scanServerDuplicates(requestedProject, (progress) => { if (isCurrent()) setScan((current) => ({ ...current, ...progress })); }, controller.signal);
      if (isCurrent()) setScan((current) => ({ ...current, state: 'done', groups: result.groups, loaded: result.scanned, incomplete: result.incomplete, limit: result.limit }));
    } catch {
      if (isCurrent()) setScan((current) => ({ ...current, state: 'error' }));
    } finally {
      if (scanController.current === controller) scanController.current = null;
    }
  }
  if (server.status === 'ready') return <div className="h-full overflow-y-auto"><div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
    <header><h1 className="text-lg font-semibold text-ink">{translate(locale, 'pageQuality')}</h1><p className="mt-0.5 text-[13px] text-ink-dim">{translate(locale, 'qualityIntro')}</p></header>
    <section className="panel p-3" aria-label={locale === 'ru' ? 'Сводка качества набора' : 'Dataset quality summary'}>
      <h2 className="tech-label mb-2">{locale === 'ru' ? 'Сводка набора' : 'Dataset summary'}</h2>
      {!analytics ? <p role={analyticsError ? 'alert' : 'status'} className={`text-sm ${analyticsError ? 'text-danger' : 'text-ink-faint'}`}>{analyticsError ? (locale === 'ru' ? 'Не удалось загрузить серверные итоги.' : 'Could not load server totals.') : (locale === 'ru' ? 'Загружаем серверные итоги…' : 'Loading server totals…')}</p> : <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-dim">
        <span>{locale === 'ru' ? 'Всего' : 'Total'}: <strong className="font-mono text-ink">{analytics.total}</strong></span>
        {Object.entries(analytics.by_status).map(([key, value]) => <span key={`s-${key}`}>{key}: <strong className="font-mono text-ink">{value}</strong></span>)}
        {Object.entries(analytics.by_type).map(([key, value]) => <span key={`t-${key}`}>{key}: <strong className="font-mono text-ink">{value}</strong></span>)}
      </div>}
    </section>
    {server.rows.length === 0 && !server.nextCursor ? <EmptyState icon={ShieldCheck} title={translate(locale, 'nothingToCheck')} description={translate(locale, 'qualityEmptyHelp')} className="w-full" /> : <>
      <p role="status" className="rounded border border-hairline bg-surface-2 p-3 text-sm text-ink-dim">{locale === 'ru' ? `Показана первая страница: ${server.rows.length} записей. Полные итоги рассчитаны сервером; поиск дублей проходит все страницы.` : `Showing ${server.rows.length} records from the first page. Totals are aggregated by the server; duplicate search scans every page.`}</p>
      <section className="panel">
        <div className="panel-header"><div><h2 className="tech-label">{locale === 'ru' ? 'Точные дубли' : 'Exact duplicates'}</h2><p className="mt-1 text-xs text-ink-faint">{locale === 'ru' ? 'Сравниваются полные данные диалогов; результаты доступны только для просмотра.' : 'Compares full conversation data; results are read-only.'}</p></div><button type="button" className="min-h-10 rounded bg-accent px-3 text-sm text-accent-ink disabled:opacity-60" onClick={() => void runServerScan()} disabled={scan.state === 'running'}>{scan.state === 'running' ? (locale === 'ru' ? 'Сканирование…' : 'Scanning…') : (locale === 'ru' ? 'Найти дубли' : 'Find duplicates')}</button></div>
        {scan.state === 'running' && <p role="status" className="px-3 py-2 text-sm text-ink-dim">{scan.total ? (locale === 'ru' ? `Проверено ${scan.loaded} из ${scan.total} записей` : `Checked ${scan.loaded} of ${scan.total} records`) : (locale === 'ru' ? 'Загрузка страниц…' : 'Loading pages…')}</p>}
        {scan.state === 'error' && <p role="alert" className="px-3 py-2 text-sm text-danger">{locale === 'ru' ? 'Не удалось выполнить проверку. Проверьте соединение и повторите попытку.' : 'Scan failed. Check the connection and try again.'}</p>}
        {scan.state === 'done' && <><p className={`px-3 py-2 text-sm ${scan.incomplete ? 'text-warn' : 'text-ok'}`}>{scan.incomplete ? (locale === 'ru' ? `Сканирование неполное: проверено ${scan.loaded} записей. Достигнут предел ${scan.limit === 'records' ? 'записей' : 'объёма данных'}.` : `Scan incomplete: checked ${scan.loaded} records and reached the ${scan.limit === 'records' ? 'record' : 'data size'} limit.`) : scan.groups.length === 0 ? (locale === 'ru' ? `Дубликаты не найдены среди ${scan.total} записей.` : `No duplicates found among ${scan.total} records.`) : (locale === 'ru' ? `Проверено записей: ${scan.loaded}.` : `Checked ${scan.loaded} records.`)}</p>{scan.groups.length > 0 && <div className="divide-y divide-hairline">{scan.groups.map((group) => <div key={group.ids[0]} className="flex flex-col gap-1 px-3 py-2"><p className="text-sm text-ink">{group.preview}</p><p className="font-mono text-xs text-ink-faint">{group.ids.length} {locale === 'ru' ? 'совпадений' : 'matches'} · {group.ids.join(', ')}</p></div>)}</div>}</>}
      </section>
      <div className="space-y-3">{server.rows.map((row) => <article key={row.id} className="rounded border border-hairline bg-surface-2 p-3"><button type="button" className="min-h-11 text-left text-sm font-medium text-ink underline-offset-2 hover:underline" onClick={() => void openConversation(row.id)}>{row.preview || row.id}</button><p className="text-xs text-ink-faint">{row.type || 'sft'} · {row.status}</p>{selected?.projectId === projectId && selected.id === row.id && (selected.state === 'loading' ? <p role="status" className="mt-2 text-xs">{locale === 'ru' ? 'Загружаем диалог…' : 'Loading conversation…'}</p> : selected.state === 'error' ? <p role="alert" className="mt-2 text-xs text-danger">{locale === 'ru' ? 'Не удалось загрузить диалог.' : 'Could not load conversation.'}</p> : <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap text-xs text-ink-dim">{JSON.stringify(selected.conversation?.data, null, 2)}</pre>)}</article>)}</div>
      {server.nextCursor && <button type="button" className="min-h-11 self-start rounded border border-hairline px-4 text-sm" onClick={server.loadMore} disabled={server.loadingMore}>{server.loadingMore ? (locale === 'ru' ? 'Загружаем…' : 'Loading…') : (locale === 'ru' ? 'Загрузить следующую страницу' : 'Load next page')}</button>}
    </>}
  </div></div>;
  if (!project || total === undefined) return <div className="flex h-full items-center justify-center"><Spinner className="size-5" /></div>;
  if (total === 0) return <div className="flex h-full items-center justify-center overflow-y-auto p-6"><EmptyState icon={ShieldCheck} title={translate(locale, 'nothingToCheck')} description={translate(locale, 'qualityEmptyHelp')} action={<Link to="../import" className={cn(buttonVariants({ variant: 'solid', size: 'sm' }))}><Upload />{translate(locale, 'importData')}</Link>} className="w-full max-w-xl" /></div>;
  let riseIdx = 0;
  const rise = () => ({ animationDelay: `${riseIdx++ * 40}ms` });
  return <div className="h-full overflow-y-auto"><div className="mx-auto flex max-w-4xl flex-col gap-4 p-6"><header><h1 className="text-lg font-semibold text-ink">{translate(locale, 'pageQuality')}</h1><p className="mt-0.5 text-[13px] text-ink-dim">{translate(locale, 'qualityIntro')}</p></header><ScanSection projectId={projectId} project={project} style={rise()} /><CleanSection projectId={projectId} style={rise()} /><DedupSection projectId={projectId} style={rise()} /><DecontaminateSection projectId={projectId} style={rise()} /></div></div>;
}
