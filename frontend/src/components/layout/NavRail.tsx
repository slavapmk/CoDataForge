/**
 * 64px icon rail on the left edge of the workbench. Fixed width with
 * right-side tooltips (no expand-on-hover, steadier under the pointer).
 * Active page = 2px amber edge bar + amber icon.
 */
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  ChartColumn,
  FolderInput,
  House,
  PackageOpen,
  Settings,
  ShieldCheck,
  Share2,
  Sparkles,
  Table2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Tip } from '@/components/ui/Tooltip';
import { BrandMark } from '@/components/layout/SiteHeader';
import { cn } from '@/lib/utils';
import { usePreferredLocale } from '@/lib/locale';
import { useDatasetLeaveNavigation } from '@/components/layout/datasetLeaveNavigation';

const PAGES: { to: string; label: string; icon: LucideIcon }[] = [
  { to: 'data', label: 'Data', icon: Table2 },
  { to: 'import', label: 'Import', icon: FolderInput },
  { to: 'generate', label: 'Generate', icon: Sparkles },
  { to: 'quality', label: 'Quality', icon: ShieldCheck },
  { to: 'analytics', label: 'Analytics', icon: ChartColumn },
  { to: 'export', label: 'Export', icon: PackageOpen },
];

const ITEM =
  'relative flex h-11 w-full items-center justify-center transition-colors duration-100';

export function NavRail({ canManageShares = false }: { canManageShares?: boolean }) {
  const navigate = useNavigate();
  const leaveNavigation = useDatasetLeaveNavigation();
  function guardedClick(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.currentTarget.target === '_blank') return;
    if (!leaveNavigation) return;
    const href = event.currentTarget.getAttribute('href');
    const destination = href?.startsWith('#/') ? href.slice(1) : href;
    if (!destination) return;
    event.preventDefault();
    leaveNavigation.request(() => navigate(destination));
  }
  const ru = usePreferredLocale() === 'ru';
  const pages = (canManageShares ? [...PAGES, { to: 'shares', label: 'Share links', icon: Share2 }] : PAGES)
    .map((page) => ({ ...page, label: ru ? ({ data: 'Данные', import: 'Импорт', generate: 'Генерация', quality: 'Проверка качества', analytics: 'Аналитика', export: 'Экспорт', shares: 'Ссылки доступа' } as Record<string, string>)[page.to] : page.label }));
  return (
    <nav
      aria-label={ru ? 'Рабочая область проекта' : 'Workbench'}
      className="flex w-16 shrink-0 flex-col border-r border-hairline bg-surface"
    >
      <Link
        to="/"
        onClick={guardedClick}
        aria-label={ru ? 'CoDataForge: все проекты' : 'CoDataForge: all projects'}
        className="flex h-12 w-full shrink-0 items-center justify-center border-b border-hairline transition-colors duration-100 hover:bg-surface-2"
      >
        <BrandMark className="size-6" />
      </Link>

      <div className="flex flex-1 flex-col gap-0.5 py-2">
        {pages.map((page) => (
          <Tip key={page.to} label={page.label} side="right">
            {/* Plain string className only: Radix Slot (inside Tip) joins
                classNames with .join(' '), which would stringify a function. */}
            <NavLink
              to={page.to}
              onClick={guardedClick}
              aria-label={page.label}
              className={cn(
                ITEM,
                'text-ink-dim hover:text-ink [&.active]:text-accent',
              )}
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-1.5 left-0 w-0.5 bg-accent"
                    />
                  )}
                  <page.icon className="size-5" aria-hidden="true" />
                </>
              )}
            </NavLink>
          </Tip>
        ))}
      </div>

      <div className="flex flex-col gap-0.5 border-t border-hairline py-2">
        <Tip label={ru ? 'Проекты' : 'Home'} side="right">
          <Link to="/" onClick={guardedClick} aria-label={ru ? 'Проекты' : 'Home'} className={cn(ITEM, 'text-ink-dim hover:text-ink')}>
            <House className="size-5" aria-hidden="true" />
          </Link>
        </Tip>
        <Tip label={ru ? 'Настройки' : 'Settings'} side="right">
          <Link
            to="/settings"
            onClick={guardedClick}
            aria-label={ru ? 'Настройки' : 'Settings'}
            className={cn(ITEM, 'text-ink-dim hover:text-ink')}
          >
            <Settings className="size-5" aria-hidden="true" />
          </Link>
        </Tip>
      </div>
    </nav>
  );
}
