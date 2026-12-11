import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';

/**
 * Desktop (lg+): secondary filters stay hidden until « Plus de filtres » is opened.
 * The wrapper is `display: contents`, so its fields stay direct items of the parent grid;
 * below lg they are always rendered (mobile collapses the whole block instead).
 */
export function DesktopMoreFiltersGroup({ open, children }: { open: boolean; children: ReactNode }) {
  return <div className={open ? 'contents' : 'max-lg:contents lg:hidden'}>{children}</div>;
}

/** Toggle for `DesktopMoreFiltersGroup` (lg+ only), with the number of active hidden filters. */
export function DesktopMoreFiltersButton({
  open,
  onToggle,
  activeCount = 0,
  controls,
}: {
  open: boolean;
  onToggle: () => void;
  activeCount?: number;
  controls?: string;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      className="hidden lg:inline-flex h-10 items-center gap-2 self-end rounded-lg border border-dashed border-gray-300 px-3 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
    >
      <SlidersHorizontal className="h-4 w-4 text-gray-500" aria-hidden />
      {open ? t('common.fewerFilters') : t('common.moreFilters')}
      {!open && activeCount > 0 ? (
        <span className="rounded-full bg-amber-100 px-1.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
          {activeCount}
        </span>
      ) : null}
      <ChevronDown className={`h-4 w-4 text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
    </button>
  );
}
