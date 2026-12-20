import { useEffect, useRef, useState } from 'react';
import type { DatasetType, Project } from '@/engine/types';
import { ApiError, projectsApi, type ProjectSummary } from '@/lib/api';

export const PROJECT_SWITCHER_PAGE_SIZE = 50;

export type ProjectSwitcherProject = Pick<Project, 'id' | 'name' | 'datasetType'>;
export type ProjectSwitcherState =
  | { scopeKey: string; projectId: string | undefined; status: 'loading' }
  | { scopeKey: string; projectId: string | undefined; status: 'ready'; source: 'local' | 'server'; projects: ProjectSwitcherProject[] }
  | { scopeKey: string; projectId: string; status: 'error'; error: unknown };

class LocalProjectRouteNotFound extends Error {
  constructor() { super('Project is not stored on the server.'); }
}

export function toSwitcherProject(project: ProjectSummary): ProjectSwitcherProject {
  const datasetType: DatasetType = project.dataset_type === 'dpo' ? 'preference' : project.dataset_type;
  return { id: project.id, name: project.name, datasetType };
}

/** Load the authorized server list only after confirming this route is a server project. */
function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

export async function loadAuthorizedProjectSwitcherProjects(projectId: string, signal?: AbortSignal): Promise<ProjectSwitcherProject[]> {
  try {
    await projectsApi.get(projectId, { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new LocalProjectRouteNotFound();
    throw error;
  }
  throwIfAborted(signal);
  const projects: ProjectSummary[] = [];
  let cursor: string | null = null;
  const requestedCursors = new Set<string>();
  do {
    if (cursor && requestedCursors.has(cursor)) throw new Error('Project list cursor repeated.');
    if (cursor) requestedCursors.add(cursor);
    const page = await projectsApi.list(cursor, PROJECT_SWITCHER_PAGE_SIZE, { signal });
    projects.push(...page.items);
    cursor = page.next_cursor;
    throwIfAborted(signal);
  } while (cursor);

  const seen = new Set<string>();
  return projects.filter((project) => {
    if (seen.has(project.id)) return false;
    seen.add(project.id);
    return true;
  }).map(toSwitcherProject);
}

export function isLocalProjectFallbackError(error: unknown): boolean {
  return error instanceof LocalProjectRouteNotFound;
}

export function projectSwitcherScopeKey(
  projectId: string | undefined,
  accountEpoch: string,
  serverEnabled: boolean,
): string {
  return JSON.stringify([projectId ?? null, accountEpoch, serverEnabled]);
}

export function projectSwitcherStateForScope(
  scopeKey: string,
  projectId: string | undefined,
  state: ProjectSwitcherState,
): ProjectSwitcherState {
  return state.scopeKey === scopeKey ? state : { scopeKey, projectId, status: 'loading' };
}

export function projectSwitcherProjectsForRoute(
  scopeKey: string,
  routeProjectId: string | undefined,
  state: ProjectSwitcherState,
  localProjects: ProjectSwitcherProject[],
): ProjectSwitcherProject[] {
  const scoped = projectSwitcherStateForScope(scopeKey, routeProjectId, state);
  if (scoped.status !== 'ready') return [];
  return scoped.source === 'local' ? localProjects : scoped.projects;
}

export function useProjectSwitcherProjects(
  projectId: string | undefined,
  localProjects: ProjectSwitcherProject[],
  serverEnabled: boolean,
  accountEpoch: string,
): { state: ProjectSwitcherState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const scopeKey = projectSwitcherScopeKey(projectId, accountEpoch, serverEnabled);
  const [state, setState] = useState<ProjectSwitcherState>({ scopeKey, projectId, status: 'loading' });
  const localProjectsRef = useRef(localProjects);
  localProjectsRef.current = localProjects;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    if (!projectId || !serverEnabled) {
      setState({ scopeKey, projectId, status: 'ready', source: 'local', projects: localProjectsRef.current });
      return () => { active = false; };
    }

    setState({ scopeKey, projectId, status: 'loading' });
    void loadAuthorizedProjectSwitcherProjects(projectId, controller.signal).then((projects) => {
      if (active) setState({ scopeKey, projectId, status: 'ready', source: 'server', projects });
    }).catch((error: unknown) => {
      if (!active) return;
      if (isLocalProjectFallbackError(error)) {
        setState({ scopeKey, projectId, status: 'ready', source: 'local', projects: localProjectsRef.current });
      } else {
        setState({ scopeKey, projectId, status: 'error', error });
      }
    });
    return () => { active = false; controller.abort(); };
  }, [scopeKey, projectId, serverEnabled, attempt]);

  const scopedState = projectSwitcherStateForScope(scopeKey, projectId, state);
  const currentState = scopedState.status === 'ready' && scopedState.source === 'local'
    ? { ...scopedState, projects: localProjects }
    : scopedState;
  return { state: currentState, retry: () => setAttempt((value) => value + 1) };
}
