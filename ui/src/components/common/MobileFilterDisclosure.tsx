import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';

type MobileFilterDisclosureProps = {
  children: ReactNode;
  /** Classes of the filter container — identical to the markup it replaces on desktop. */
  className?: string;
  /** Number of filters that differ from their default; shown on the toggle. */
  activeCount?: number;
  /** Start expanded on mobile (e.g. when the page was opened with filters in the URL). */
  defaultOpen?: boolean;
};

/**
 * Filter block that collapses behind a "Filtres" toggle below `lg`.
 * From `lg` the toggle is hidden and the container always renders, so desktop is unchanged.
 */
export default function MobileFilterDisclosure({
  children,
  className = '',
  activeCount = 0,
  defaultOpen = false,
}: MobileFilterDisclosureProps) {
  const { t } = useTranslation();
  const panelId = useId();
  const [open, setOpen] = useState(defaultOpen);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="lg:hidden flex min-h-11 w-full items-center gap-2 rounded-lg border border-gray-200 bg-gray-50/80 px-3 text-sm font-medium text-gray-700 transition-colors active:bg-gray-100 dark:border-gray-700 dark:bg-gray-800/40 dark:text-gray-200 dark:active:bg-gray-800"
      >
        <SlidersHorizontal className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" aria-hidden />
        <span className="flex-1 text-left">{t('common.filters')}</span>
        {activeCount > 0 ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
            {t('common.activeFiltersCount', { count: activeCount })}
          </span>
        ) : null}
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      <div id={panelId} className={[open ? '' : 'max-lg:hidden', className].filter(Boolean).join(' ')}>
        {children}
      </div>
    </>
  );
}
