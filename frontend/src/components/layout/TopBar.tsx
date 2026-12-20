/**
 * Workbench top bar: project identity on the left, global controls on the
 * right (jobs, undo/redo, command palette, theme, GitHub).
 */
import { Moon, Redo2, Search, Sun, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { TypeBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Kbd } from '@/components/ui/Controls';
import { Tip } from '@/components/ui/Tooltip';
import { JobIndicator } from '@/components/layout/JobIndicator';
import { GITHUB_URL, GitHubMark } from '@/components/layout/SiteHeader';
import { useProjectCounts } from '@/lib/hooks';
import { useUiStore } from '@/lib/store';
import { redo, undo, useUndoStore } from '@/lib/undo';
import { fmtNum } from '@/lib/utils';
import type { Project } from '@/engine/types';
import { preferredLocale, translate } from '@/lib/locale';
import { authApi } from '@/lib/auth';
import { useAuthControls, useAuthUserId } from '@/components/auth/AuthGate';
import { useThemePreference } from '@/lib/themePreference';
import { AuthUserMenu } from '@/components/auth/AuthUserMenu';

/** True on macOS, where the palette shortcut renders as ⌘ instead of Ctrl. */
function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /mac/i.test(navigator.platform || navigator.userAgent);
}

const PALETTE_HINT = isMacPlatform() ? '⌘ K' : 'Ctrl K';

export function TopBar({ project }: { project: Project }) {
  const locale = preferredLocale();
  const account = useAuthControls();
  const userId = useAuthUserId();
  const counts = useProjectCounts();
  const canUndo = useUndoStore((s) => s.undoStack.length > 0);
  const canRedo = useUndoStore((s) => s.redoStack.length > 0);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const preference = useThemePreference(userId, theme);
  const changeTheme = () => {
    const next = useUiStore.getState().theme === 'dark' ? 'light' : 'dark';
    preference.choose(next, setTheme, (value, sessionId) => authApi.updatePreferences({ theme: value }, sessionId),
      (failure) => toast.error(translate(locale, failure === 'session' ? 'themeSessionFailed' : 'themeSaveFailed')));
  };
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);

  const themeLabel = locale === 'ru'
    ? theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'
    : theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';

  const handleUndo = () => {
    void undo().then((label) => {
      if (label) toast(locale === 'ru' ? `Отменено: ${label}` : `Undid: ${label}`);
    });
  };
  const handleRedo = () => {
    void redo().then((label) => {
      if (label) toast(locale === 'ru' ? `Повторено: ${label}` : `Redid: ${label}`);
    });
  };

  return (
    <header className="flex h-12 min-w-0 shrink-0 items-center justify-between gap-3 border-b border-hairline bg-surface px-3 max-[420px]:gap-1 max-[420px]:px-2 max-[360px]:px-1">
      <div className="flex min-w-0 flex-1 items-center gap-2.5 max-[420px]:gap-1">
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink max-[420px]:text-xs">{project.name}</h1>
        <TypeBadge type={project.datasetType} className="shrink-0 max-[360px]:hidden" />
        <span className="shrink-0 font-mono text-xs tabular-nums text-ink-dim max-[420px]:hidden">
          {fmtNum(counts?.[project.id])} {locale === 'ru' ? 'примеров' : 'examples'}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1 max-[420px]:gap-0">
        {!account && <Button size="xs" variant="ghost" className="max-[420px]:min-h-11 max-[420px]:min-w-11" aria-label={locale === 'ru' ? 'Сменить язык' : 'Change language'} onClick={() => { const next = locale === 'ru' ? 'en' : 'ru'; localStorage.setItem('codataforge.locale', next); void authApi.updatePreferences({ locale: next }).catch(() => undefined).finally(() => window.location.reload()); }}>{locale === 'ru' ? 'EN' : 'RU'}</Button>}
        <JobIndicator />
        <Tip label={locale === 'ru' ? 'Отменить (Ctrl+Z)' : 'Undo (Ctrl+Z)'}>
          <Button
            variant="ghost"
            size="icon"
            aria-label={locale === 'ru' ? 'Отменить действие' : 'Undo'}
            disabled={!canUndo}
            className="max-[420px]:min-h-11 max-[420px]:min-w-11"
            onClick={handleUndo}
          >
            <Undo2 />
          </Button>
        </Tip>
        <Tip label={locale === 'ru' ? 'Повторить (Ctrl+Shift+Z)' : 'Redo (Ctrl+Shift+Z)'}>
          <Button
            variant="ghost"
            size="icon"
            aria-label={locale === 'ru' ? 'Повторить действие' : 'Redo'}
            disabled={!canRedo}
            className="max-[420px]:min-h-11 max-[420px]:min-w-11"
            onClick={handleRedo}
          >
            <Redo2 />
          </Button>
        </Tip>
        <div className="mx-1 h-4 w-px bg-hairline max-[420px]:hidden" aria-hidden="true" />
        <Button
          variant="ghost"
          size="sm"
          aria-label={locale === 'ru' ? 'Открыть палитру команд' : 'Open command palette'}
          className="max-[420px]:min-h-11 max-[420px]:min-w-11"
          onClick={() => setCommandPaletteOpen(true)}
        >
          <Search />
          <span className="max-[420px]:hidden"><Kbd>{PALETTE_HINT}</Kbd></span>
        </Button>
        <Tip label={themeLabel}>
          <Button
            variant="ghost"
            size="icon"
            aria-label={themeLabel}
            className="max-[420px]:min-h-11 max-[420px]:min-w-11"
            onClick={changeTheme}
          >
            {theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
        </Tip>
        <AuthUserMenu />
        <div className="max-[420px]:hidden">
          <Tip label={locale === 'ru' ? 'Исходный код на GitHub' : 'View source on GitHub'}>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              aria-label={locale === 'ru' ? 'CoDataForge на GitHub' : 'CoDataForge on GitHub'}
              className="flex size-7 items-center justify-center rounded-(--radius-control) text-ink-dim transition-colors duration-100 hover:bg-surface-3 hover:text-ink"
            >
              <GitHubMark className="size-4" />
            </a>
          </Tip>
        </div>
      </div>
    </header>
  );
}
