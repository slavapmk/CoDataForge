/**
 * Slim top bar for the non-project pages (Home, Settings).
 * Also exports the shared brand + GitHub marks used by the workbench chrome.
 */
import { Link, NavLink } from 'react-router-dom';
import { FolderKanban, Moon, Settings2, Sun } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Tip } from '@/components/ui/Tooltip';
import { useUiStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { preferredLocale, translate } from '@/lib/locale';
import { authApi } from '@/lib/auth';
import { useAuthControls, useAuthUserId } from '@/components/auth/AuthGate';
import { AuthUserMenu } from '@/components/auth/AuthUserMenu';
import { toast } from 'sonner';
import { useThemePreference } from '@/lib/themePreference';

export const GITHUB_URL = 'https://github.com/natekali/dataforge';

/** The DataForge anvil glyph (same paths as public/favicon.svg, transparent bg). */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <path
        d="M7 12h18c0 3-3 5-7 5h-1v4h3v3H12v-3h3v-4h-2c-4 0-6-2-6-5z"
        fill="var(--color-accent)"
      />
      <circle cx="24.5" cy="8.5" r="1.6" fill="var(--color-heat-white)" />
      <circle cx="20.5" cy="6.5" r="1" fill="var(--color-heat-molten)" />
    </svg>
  );
}

/** GitHub octocat mark (lucide no longer ships brand icons). */
export function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

function navLinkClass(isActive: boolean): string {
  return cn(
    'rounded-(--radius-control) px-2.5 py-1 text-[13px] font-medium transition-colors duration-100 max-[420px]:min-h-11 max-[420px]:min-w-11 max-[360px]:px-1',
    isActive ? 'text-accent' : 'text-ink-dim hover:bg-surface-3 hover:text-ink',
  );
}

export function SiteHeader() {
  const locale = preferredLocale();
  const account = useAuthControls();
  const userId = useAuthUserId();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const preference = useThemePreference(userId, theme);
  const changeTheme = () => {
    const next = useUiStore.getState().theme === 'dark' ? 'light' : 'dark';
    preference.choose(next, setTheme, (value, sessionId) => authApi.updatePreferences({ theme: value }, sessionId),
      (failure) => toast.error(translate(locale, failure === 'session' ? 'themeSessionFailed' : 'themeSaveFailed')));
  };
  const themeLabel = locale === 'ru'
    ? theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'
    : theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <header className="flex h-11 shrink-0 items-center justify-between border-b border-hairline bg-surface px-4 max-[420px]:px-2">
      <Link to="/" className="flex min-w-0 shrink-0 items-center gap-2 max-[420px]:gap-1.5" aria-label={locale === 'ru' ? 'CoDataForge: главная страница' : 'CoDataForge home'}>
        <BrandMark className="size-5 max-[360px]:hidden" />
        <span className="text-sm font-semibold tracking-tight text-ink max-[360px]:text-xs">CoDataForge</span>
        <span className="tech-label mt-px max-[420px]:hidden">v2</span>
      </Link>

      <nav aria-label={locale === 'ru' ? 'Основная навигация' : 'Primary'} className="flex shrink-0 items-center gap-0.5 max-[360px]:gap-0">
        {!account && <Button size="xs" variant="ghost" className="max-[420px]:min-h-11 max-[420px]:min-w-11" aria-label={locale === 'ru' ? 'Сменить язык' : 'Change language'} onClick={() => { const next = locale === 'ru' ? 'en' : 'ru'; localStorage.setItem('codataforge.locale', next); void authApi.updatePreferences({ locale: next }).catch(() => undefined).finally(() => window.location.reload()); }}>{locale === 'ru' ? 'EN' : 'RU'}</Button>}
        <NavLink to="/" end className={({ isActive }) => navLinkClass(isActive)}>
          <FolderKanban className="hidden size-4 max-[420px]:block" aria-hidden="true" />
          <span className="max-[420px]:sr-only">{translate(locale, 'projects')}</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => navLinkClass(isActive)}>
          <Settings2 className="hidden size-4 max-[420px]:block" aria-hidden="true" />
          <span className="max-[420px]:sr-only">{translate(locale, 'settings')}</span>
        </NavLink>
        <div className="mx-1.5 h-4 w-px bg-hairline max-[420px]:hidden" aria-hidden="true" />
        <Tip label={themeLabel}>
          <Button
            variant="ghost"
            size="icon"
            className="max-[420px]:min-h-11 max-[420px]:min-w-11"
            aria-label={themeLabel}
            onClick={changeTheme}
          >
            {theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
        </Tip>
        <AuthUserMenu />
        <Tip label={locale === 'ru' ? 'Исходный код на GitHub' : 'View source on GitHub'}>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            aria-label={locale === 'ru' ? 'CoDataForge на GitHub' : 'CoDataForge on GitHub'}
            className="flex size-8 items-center justify-center rounded-(--radius-control) text-ink-dim transition-colors duration-100 hover:bg-surface-3 hover:text-ink max-[420px]:hidden"
          >
            <GitHubMark className="size-4" />
          </a>
        </Tip>
      </nav>
    </header>
  );
}
