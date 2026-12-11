import { ArrowDownWideNarrow, ArrowUpNarrowWide } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formControlClass } from '@/utils/formControl';
import { nextSort, type ListDirection } from '@/utils/listSort';

type ListSort<C extends string> = { column: C; direction: ListDirection };

type MobileSortControlProps<C extends string> = {
  id: string;
  options: { value: C; label: string }[];
  sort: ListSort<C>;
  onChange: (sort: ListSort<C>) => void;
  /** Direction a column starts with when picked (same table as the desktop `SortableHeader`s). */
  firstDirection?: Partial<Record<C, ListDirection>>;
  className?: string;
};

/**
 * Phones (< lg): column picker + direction toggle for server-sorted lists whose desktop
 * table sorts from its headers (`SortableHeader`). Same state, same `nextSort` rules.
 */
export default function MobileSortControl<C extends string>({
  id,
  options,
  sort,
  onChange,
  firstDirection,
  className = '',
}: MobileSortControlProps<C>) {
  const { t } = useTranslation();
  const DirectionIcon = sort.direction === 'asc' ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  const directionLabel = sort.direction === 'asc' ? t('common.sortAscending') : t('common.sortDescending');

  return (
    <div className={['flex min-w-0 items-center gap-1 lg:hidden', className].filter(Boolean).join(' ')}>
      <label htmlFor={id} className="sr-only">
        {t('common.sort')}
      </label>
      <select
        id={id}
        value={sort.column}
        onChange={(e) => {
          const column = e.target.value as C;
          onChange(nextSort(sort, column, firstDirection?.[column]));
        }}
        className={formControlClass({ className: 'min-w-0 max-w-[13rem] pl-3 pr-8' })}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => onChange(nextSort(sort, sort.column))}
        aria-label={directionLabel}
        title={directionLabel}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-gray-300 dark:hover:bg-gray-800"
      >
        <DirectionIcon className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}
