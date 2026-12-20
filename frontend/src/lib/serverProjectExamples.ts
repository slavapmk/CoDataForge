import { useCallback, useEffect, useState } from 'react';
import { ApiError, conversationsApi, projectsApi, type ServerConversationSummary } from '@/lib/api';

export const SERVER_PAGE_SIZE = 25;
export function isServerStateForProject(stateProjectId: string | undefined, requestedProjectId: string | undefined): boolean {
  return stateProjectId === requestedProjectId;
}
export function serverAnalyticsScopeLabel(locale: 'en' | 'ru', count: number): string {
  return locale === 'ru'
    ? `Статистика только по загруженной странице (${count} записей). Это не итоговые метрики проекта. Для полных метрик нужен отдельный серверный агрегат.`
    : `Statistics cover only the loaded page (${count} records). These are not project totals. Full metrics require a dedicated server aggregate.`;
}

export async function loadServerProjectPage(projectId: string, cursor?: string | null) {
  await projectsApi.get(projectId);
  const response = await conversationsApi.list(projectId, { cursor, limit: SERVER_PAGE_SIZE });
  return { rows: response.items.filter((item) => item.project_id === projectId), cursor: response.next_cursor };
}

export type ServerExamplesState =
  | { projectId: string | undefined; status: 'checking' | 'loading' }
  | { projectId: string | undefined; status: 'not-found' }
  | { projectId: string; status: 'error'; error: unknown }
  | { projectId: string; status: 'ready'; rows: ServerConversationSummary[]; nextCursor: string | null; loadingMore: boolean; loadMore: () => void };

export function useServerProjectExamples(projectId: string | undefined): ServerExamplesState {
  const [state, setState] = useState<ServerExamplesState>({ projectId, status: 'checking' });
  const [page, setPage] = useState<{ projectId: string; rows: ServerConversationSummary[]; cursor: string | null } | null>(null);
  const [moreState, setMoreState] = useState<{ projectId: string; loading: boolean; error?: unknown }>({ projectId: '', loading: false });
  useEffect(() => {
    if (!projectId) { setState({ projectId, status: 'not-found' }); return; }
    let alive = true;
    setState({ projectId, status: 'loading' });
    setPage(null);
    void (async () => {
      try {
        const response = await loadServerProjectPage(projectId);
        if (alive) {
          setPage({ projectId, rows: response.rows, cursor: response.cursor });
          setMoreState({ projectId, loading: false });
          setState({ projectId, status: 'ready', rows: response.rows, nextCursor: response.cursor, loadingMore: false, loadMore: () => undefined });
        }
      } catch (error) {
        if (alive && error instanceof ApiError && error.status === 404) setState({ projectId, status: 'not-found' });
        else if (alive) setState({ projectId, status: 'error', error });
      }
    })();
    return () => { alive = false; };
  }, [projectId]);

  const loadMore = useCallback(() => {
    if (!page || page.projectId !== projectId || !page.cursor || moreState.loading) return;
    const requestedProject = projectId;
    setMoreState({ projectId: requestedProject, loading: true });
    void loadServerProjectPage(requestedProject, page.cursor).then((response) => {
      setPage((current) => current?.projectId === requestedProject ? { projectId: requestedProject, rows: response.rows, cursor: response.cursor } : current);
      setMoreState({ projectId: requestedProject, loading: false });
    }).catch((error: unknown) => setMoreState({ projectId: requestedProject, loading: false, error }));
  }, [page, projectId, moreState.loading]);

  // Never expose a previous route's page while effects are settling.
  if (!isServerStateForProject(state.projectId, projectId) || (page && !isServerStateForProject(page.projectId, projectId))) return { projectId, status: 'loading' };
  if (!projectId) return { projectId, status: 'not-found' };
  if (state.status !== 'ready' || !page) return state;
  const currentMore: { projectId: string | undefined; loading: boolean; error?: unknown } = moreState.projectId === projectId ? moreState : { projectId, loading: false };
  if (currentMore.error) return { projectId, status: 'error', error: currentMore.error };
  return { projectId, status: 'ready', rows: page.rows, nextCursor: page.cursor, loadingMore: currentMore.loading, loadMore };
}
