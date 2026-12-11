import type { MobileTabBarItem } from '@/utils/mobileTabItems';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Home, Menu } from 'lucide-react';


type MobileTabBarProps = {
  items: MobileTabBarItem[];
  onOpenMenu: () => void;
  menuOpen: boolean;
};

const tabClass = (active: boolean) =>
  [
    'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 pt-1.5 pb-1 text-[0.6875rem] font-medium leading-tight',
    'transition-colors [-webkit-tap-highlight-color:transparent] active:bg-gray-100 dark:active:bg-gray-800',
    active
      ? 'text-amber-700 dark:text-amber-400'
      : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200',
  ].join(' ');

/**
 * Bottom tab bar for phones and tablets (hidden from `lg`).
 * Home + up to three role-aware shortcuts + the full menu (drawer).
 */
export default function MobileTabBar({ items, onOpenMenu, menuOpen }: MobileTabBarProps) {
  const { t } = useTranslation();
  const all: MobileTabBarItem[] = [{ name: t('nav.home'), href: '/home', icon: Home }, ...items];

  return (
    <nav
      aria-label={t('nav.mobileTabBar')}
      className="print:hidden lg:hidden shrink-0 border-t border-gray-200 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85 dark:border-gray-800 dark:bg-gray-900/95 dark:supports-[backdrop-filter]:bg-gray-900/85 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
    >
      <ul className="flex h-14 items-stretch">
        {all.map(({ name, href, icon: Icon }) => (
          <li key={href} className="flex min-w-0 flex-1">
            <NavLink
              to={href}
              end={href === '/home'}
              className={({ isActive }) => tabClass(isActive)}
            >
              {({ isActive }) => (
                <>
                  <span
                    aria-hidden
                    className={`absolute inset-x-4 top-0 h-0.5 rounded-full ${isActive ? 'bg-amber-500' : 'bg-transparent'}`}
                  />
                  <Icon className="h-[1.375rem] w-[1.375rem] shrink-0" aria-hidden />
                  <span className="max-w-full truncate">{name}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
        <li className="flex min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpenMenu}
            aria-controls="main-sidebar"
            aria-expanded={menuOpen}
            className={tabClass(false)}
          >
            <Menu className="h-[1.375rem] w-[1.375rem] shrink-0" aria-hidden />
            <span className="max-w-full truncate">{t('nav.more')}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
