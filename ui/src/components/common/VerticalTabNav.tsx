import type { SectionTabItem } from './SectionTabBar';

type VerticalTabNavProps<T extends string> = {
  tabs: SectionTabItem<T>[];
  activeTab: T;
  onSelectTab: (tab: T) => void;
  ariaLabel: string;
  className?: string;
};

/**
 * Desktop counterpart of `SectionTabBar` for pages with many sections (Settings):
 * a vertical list beside the content instead of a long horizontal scroller.
 */
export default function VerticalTabNav<T extends string>({
  tabs,
  activeTab,
  onSelectTab,
  ariaLabel,
  className = '',
}: VerticalTabNavProps<T>) {
  return (
    <nav aria-label={ariaLabel} className={className}>
      <ul className="flex flex-col gap-0.5">
        {tabs.map(({ id, label, icon: Icon }) => {
          const active = id === activeTab;
          return (
            <li key={id}>
              <button
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onSelectTab(id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  active
                    ? 'bg-amber-50 font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white'
                }`}
              >
                {Icon ? <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-amber-600' : 'text-gray-400'}`} /> : null}
                <span className="min-w-0 truncate">{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
