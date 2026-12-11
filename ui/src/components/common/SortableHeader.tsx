import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ListDirection } from '@/utils/listSort';

type SortableHeaderProps = {
  label: string;
  active: boolean;
  direction: ListDirection;
  onClick: () => void;
  /** Right-aligned numeric columns put the arrow before the label. */
  align?: 'left' | 'right';
};

/** Clickable column header for server-sorted tables. Pair with `ariaSortFor` on the column. */
export default function SortableHeader({ label, active, direction, onClick, align = 'left' }: SortableHeaderProps) {
  const { t } = useTranslation();
  const Icon = active ? (direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  const state = active
    ? t(direction === 'asc' ? 'common.sortAscending' : 'common.sortDescending')
    : t('common.sort');
  const icon = (
    <Icon
      className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-amber-600 dark:text-amber-400' : 'opacity-0 group-hover/sort:opacity-50 group-focus-visible/sort:opacity-50'}`}
      aria-hidden
    />
  );
  return (
    <button
      type="button"
      className={`group/sort inline-flex items-center gap-1 rounded hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:hover:text-gray-100 ${
        active ? 'text-gray-900 dark:text-gray-100' : ''
      } ${align === 'right' ? 'flex-row-reverse' : ''}`}
      aria-label={`${label}, ${state}`}
      onClick={onClick}
    >
      {label}
      {icon}
    </button>
  );
}
