import { useEffect, useMemo, useRef } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { useGlobalHotkeys } from '@/lib/hotkeys';
import { useUiStore } from '@/lib/store';

import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { HomePage } from '@/pages/HomePage';
import { DatasetPage } from '@/pages/DatasetPage';
import { ImportPage } from '@/pages/ImportPage';
import { GeneratePage } from '@/pages/GeneratePage';
import { QualityPage } from '@/pages/QualityPage';
import { AnalyticsPage } from '@/pages/AnalyticsPage';
import { ExportPage } from '@/pages/ExportPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { AuthGate } from '@/components/auth/AuthGate';
import { ProjectSharesPage } from '@/pages/ProjectSharesPage';
import { ProjectTrashPage } from '@/pages/ProjectTrashPage';
import { setActiveShareToken } from '@/lib/shareContext';
import { DatasetLeaveNavigationContext, type DatasetLeaveHandler } from '@/components/layout/datasetLeaveNavigation';

function captureShareLinkToken(): void {
  if (typeof window === 'undefined') return;
  const hash = window.location.hash;
  const queryStart = hash.indexOf('?');
  if (queryStart < 0) return;
  const route = hash.slice(0, queryStart);
  const params = new URLSearchParams(hash.slice(queryStart + 1));
  const token = params.get('share');
  if (!token) return;
  setActiveShareToken(token);
  params.delete('share');
  const rest = params.toString();
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${route}${rest ? `?${rest}` : ''}`);
}

export default function App() {
  captureShareLinkToken();
  const theme = useUiStore((s) => s.theme);
  const datasetLeaveHandler = useRef<DatasetLeaveHandler | null>(null);
  const leaveNavigation = useMemo(() => ({
    register: (handler: DatasetLeaveHandler | null) => { datasetLeaveHandler.current = handler; },
    request: (proceed: () => void) => datasetLeaveHandler.current ? datasetLeaveHandler.current(proceed) : proceed(),
  }), []);
  useGlobalHotkeys();

  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light');
  }, [theme]);

  return (
    <TooltipProvider>
      <AuthGate>
      <DatasetLeaveNavigationContext.Provider value={leaveNavigation}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/trash" element={<ProjectTrashPage />} />
          <Route path="/p/:projectId" element={<WorkbenchLayout />}>
            <Route index element={<Navigate to="data" replace />} />
            <Route path="data" element={<DatasetPage />} />
            <Route path="import" element={<ImportPage />} />
            <Route path="generate" element={<GeneratePage />} />
            <Route path="quality" element={<QualityPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="export" element={<ExportPage />} />
            <Route path="shares" element={<ProjectSharesPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <CommandPalette />
      </DatasetLeaveNavigationContext.Provider>
      <Toaster
        position="bottom-right"
        theme={theme}
        toastOptions={{
          style: {
            background: 'var(--color-surface-2)',
            border: '1px solid var(--color-hairline)',
            color: 'var(--color-ink)',
            fontSize: '13px',
          },
        }}
      />
      </AuthGate>
    </TooltipProvider>
  );
}
