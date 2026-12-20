/**
 * The frame every project page lives in: NavRail on the left, TopBar above,
 * page content in a no-overflow main region (pages own their own scroll).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useParams } from 'react-router-dom';
import { CircleAlert } from 'lucide-react';
import { buttonVariants } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Controls';
import { EmptyState } from '@/components/ui/EmptyState';
import { NavRail } from '@/components/layout/NavRail';
import { TopBar } from '@/components/layout/TopBar';
import { PresenceIndicator } from '@/components/layout/PresenceIndicator';
import { projectsApi, type ProjectSummary } from '@/lib/api';
import { useUndoStore } from '@/lib/undo';
import { useUiStore } from '@/lib/store';
import type { Project } from '@/engine/types';
import { ApiError } from '@/lib/api';
import { getActiveShareToken, setShareLoginRequired } from '@/lib/shareContext';
import { DatasetLeaveNavigationContext, type DatasetLeaveHandler } from '@/components/layout/datasetLeaveNavigation';
import { projectResourceForRoute } from '@/components/layout/projectRouteState';

export function WorkbenchLayout() {
  const { projectId } = useParams<{ projectId: string }>();
  const [loadedProject, setLoadedProject] = useState<{
    id: string;
    project?: Project;
    role?: ProjectSummary['my_role'];
    notFound?: boolean;
  }>();
  // Keep the result bound to the route that requested it. Until the next
  // project's response arrives, never render the previous project's chrome.
  const projectState = projectResourceForRoute(projectId, loadedProject);
  const project = projectState?.project;
  const projectRole = projectState?.role;
  const notFound = projectState?.notFound ?? false;
  const [authEpoch, setAuthEpoch] = useState(0);
  const datasetLeaveHandler = useRef<DatasetLeaveHandler | null>(null);
  const leaveNavigation = useMemo(() => ({ register: (handler: DatasetLeaveHandler | null) => { datasetLeaveHandler.current = handler; }, request: (proceed: () => void) => datasetLeaveHandler.current ? datasetLeaveHandler.current(proceed) : proceed() }), []);
  useEffect(() => { const retry = () => setAuthEpoch((value) => value + 1); window.addEventListener('auth-session-updated', retry); return () => window.removeEventListener('auth-session-updated', retry); }, []);
  useEffect(() => {
    let active = true;
    if (!projectId) return;
    void projectsApi.get(projectId).then((item: ProjectSummary) => {
      if (active) setLoadedProject({ id: projectId, project: { id: item.id, name: item.name, description: item.description, datasetType: item.dataset_type === 'dpo' ? 'preference' : item.dataset_type, targetModelId: item.target_model_id || null, createdAt: Date.parse(item.created_at), updatedAt: Date.parse(item.updated_at) }, role: item.my_role });
    }).catch((reason: unknown) => {
      if (!active) return;
      if (reason instanceof ApiError && reason.status === 401 && getActiveShareToken()) { setShareLoginRequired(true); return; }
      setLoadedProject({ id: projectId, notFound: true });
    });
    return () => { active = false; };
  }, [projectId, authEpoch]);

  // Undo history must never cross projects: clear it when the project
  // changes and when the workbench unmounts.
  useEffect(() => {
    return () => useUndoStore.getState().clear();
  }, [projectId]);

  // UI selections and drafts are scoped to a project even though the store is
  // shared by the app shell.
  useEffect(() => {
    const ui = useUiStore.getState();
    ui.clearSelection();
    ui.setInspectorId(null);
    ui.setInspectorDirty(false);
    ui.setCommandPaletteOpen(false);
  }, [projectId]);

  // Projects are loaded and the id is not among them → friendly dead end.
  if (notFound) {
    return (
      <div className="flex h-screen items-center justify-center p-6">
        <EmptyState
          icon={CircleAlert}
          title="Project not found"
          description="This project is unavailable or you do not have access to it."
          action={
            <Link to="/" className={buttonVariants({ variant: 'solid', size: 'sm' })}>
              Back to projects
            </Link>
          }
          className="w-full max-w-md animate-rise"
        />
      </div>
    );
  }

  // Server project response is resolving.
  if (!project) {
    return (
      <div className="flex h-screen items-center justify-center" aria-busy="true">
        <Spinner />
      </div>
    );
  }

  return (
    <DatasetLeaveNavigationContext.Provider value={leaveNavigation}>
    <div className="flex h-screen overflow-hidden">
      <NavRail canManageShares={projectRole === 'owner' || projectRole === 'co_owner'} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar key={project.id} project={project} />
        <PresenceIndicator key={project.id} projectId={project.id} />
        <main className="min-h-0 flex-1 overflow-hidden">
          <Outlet key={project.id} />
        </main>
      </div>
    </div>
    </DatasetLeaveNavigationContext.Provider>
  );
}
