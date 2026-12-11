import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, ChevronRight, CircleHelp, Info, Loader2, Search, Shield } from 'lucide-react';
import { useBackgroundTasks } from '@/contexts/BackgroundTasksContext';
import { findNavMatch } from '@/utils/navMatch';
import CommandPalette, { type CommandPaletteNavItem } from './CommandPalette';
import DropdownMenu from './DropdownMenu';
import type { SidebarNavSection } from './SidebarNavSections';

type DesktopTopBarProps = {
  sections: SidebarNavSection[];
  canSearchUsers: boolean;
  internalCatalog: boolean;
  showTasks: boolean;
  uiVersion: string;
  serverVersion: string | null;
};

const iconButton =
  'relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100';

/**
 * Desktop (lg+) bar above every staff/patron page: where you are (breadcrumb),
 * global search (Ctrl/⌘ K), background tasks and the help / legal menu.
 */
export default function DesktopTopBar({
  sections,
  canSearchUsers,
  internalCatalog,
  showTasks,
  uiVersion,
  serverVersion,
}: DesktopTopBarProps) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { activeCount, unreadCount, drawerOpen, toggleDrawer } = useBackgroundTasks();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const match = findNavMatch(sections, location.pathname, location.search);
  const isDetail = Boolean(match && location.pathname !== match.item.href.split('?')[0]);
  const crumbs: { label: string; to?: string }[] = match
    ? [
        ...(match.section.label ? [{ label: match.section.label }] : []),
        { label: match.item.name, to: isDetail ? match.item.href : undefined },
        ...(isDetail ? [{ label: t('nav.breadcrumbDetail') }] : []),
      ]
    : [{ label: t('nav.home') }];

  const navItems = useMemo<CommandPaletteNavItem[]>(
    () =>
      sections.flatMap((s) =>
        s.items.map((i) => ({ name: i.name, href: i.href, icon: i.icon, section: s.label ?? s.collapseLabel })),
      ),
    [sections],
  );

  const openLegal = (modal: 'about' | 'privacy') =>
    navigate({ pathname: location.pathname, search: location.search }, { state: { legalModal: modal } });

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <header className="print:hidden hidden lg:flex h-14 shrink-0 items-center gap-4 border-b border-gray-200 bg-white px-6 dark:border-gray-800 dark:bg-gray-900">
      <nav aria-label={t('nav.breadcrumb')} className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-1.5 text-sm">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            return (
              <Fragment key={`${c.label}-${i}`}>
                {i > 0 ? <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-300 dark:text-gray-600" aria-hidden /> : null}
                <li className={`min-w-0 truncate ${last ? 'font-medium text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'}`}>
                  {c.to ? (
                    <Link to={c.to} className="hover:text-gray-900 hover:underline dark:hover:text-white">
                      {c.label}
                    </Link>
                  ) : (
                    <span aria-current={last ? 'page' : undefined}>{c.label}</span>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </nav>

      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        aria-keyshortcuts="Control+K Meta+K"
        className="flex h-9 w-[26rem] max-w-[40vw] items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 text-left text-sm text-gray-500 transition-colors hover:border-gray-300 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-400"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t('commandPalette.trigger')}</span>
        <kbd className="rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[11px] text-gray-500 dark:border-gray-600 dark:bg-gray-900">
          {isMac ? '⌘ K' : 'Ctrl K'}
        </kbd>
      </button>

      <div className="flex items-center gap-1">
        {showTasks ? (
          <button
            type="button"
            onClick={toggleDrawer}
            aria-expanded={drawerOpen}
            aria-controls="background-tasks-drawer"
            aria-label={
              activeCount > 0 ? t('backgroundTask.trigger.activeLabel', { count: activeCount }) : t('backgroundTask.trigger.label')
            }
            title={t('nav.tasks')}
            className={`${iconButton} ${drawerOpen ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' : ''}`}
          >
            {activeCount > 0 ? <Loader2 className="h-[1.15rem] w-[1.15rem] animate-spin" /> : <Activity className="h-[1.15rem] w-[1.15rem]" />}
            {activeCount > 0 ? (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-600 px-1 text-[10px] font-bold text-white tabular-nums">
                {activeCount > 9 ? '9+' : activeCount}
              </span>
            ) : unreadCount > 0 ? (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-gray-900" />
            ) : null}
          </button>
        ) : null}
        <DropdownMenu
          label={t('nav.helpMenu')}
          triggerClassName={iconButton}
          trigger={<CircleHelp className="h-[1.15rem] w-[1.15rem]" />}
          items={[
            { key: 'about', label: t('nav.about'), icon: Info, onClick: () => openLegal('about') },
            { key: 'privacy', label: t('nav.privacy'), icon: Shield, onClick: () => openLegal('privacy') },
          ]}
          footer={
            <p className="font-mono text-[11px] leading-5 text-gray-400">
              UI v{uiVersion} · Server v{serverVersion ?? '—'}
            </p>
          }
        />
      </div>

      {paletteOpen ? (
        <CommandPalette
        open
        onClose={() => setPaletteOpen(false)}
        navItems={navItems}
        canSearchUsers={canSearchUsers}
        internalCatalog={internalCatalog}
        />
      ) : null}
    </header>
  );
}
