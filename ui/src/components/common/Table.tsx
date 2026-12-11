interface Column<T> {
  key: string;
  header: React.ReactNode;
  render?: (item: T) => React.ReactNode;
  className?: string;
  /** Right-align header and cell (action columns, numeric columns). Default: left. */
  align?: 'left' | 'right';
  /** `aria-sort` for server-sorted columns (see `SortableHeader`). */
  ariaSort?: 'ascending' | 'descending' | 'none';
}

function eventFromRowAction(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('button, a, input, select, textarea, [data-row-action]'));
}

interface TableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyExtractor: (item: T) => string | number;
  onRowClick?: (item: T) => void;
  isLoading?: boolean;
  emptyMessage?: string;
  hideHeader?: boolean;
  tableClassName?: string;
  colgroup?: React.ReactNode;
  /** Extra classes per row (e.g. a status tint). */
  rowClassName?: (item: T) => string;
}

export default function Table<T>({
  columns,
  data,
  keyExtractor,
  onRowClick,
  isLoading = false,
  emptyMessage = 'Aucune donnée',
  hideHeader = false,
  tableClassName = '',
  colgroup,
  rowClassName,
}: TableProps<T>) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 border-2 border-amber-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-gray-500 dark:text-gray-400">
        <p>{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className={['w-full', tableClassName].filter(Boolean).join(' ')}>
        {colgroup}
        {!hideHeader && (
          <thead className="sticky top-0 z-10 bg-white dark:bg-gray-900">
            <tr className="border-b border-gray-200 dark:border-gray-800">
              {columns.map((column) => (
                <th
                  key={column.key}
                  aria-sort={column.ariaSort}
                  className={`px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider lg:bg-gray-50 lg:py-2.5 lg:text-[0.8125rem] lg:font-medium lg:normal-case lg:tracking-normal dark:lg:bg-gray-900 ${
                    column.align === 'right' ? 'text-right' : 'text-left'
                  } ${column.className || ''}`}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
          {data.map((item) => (
            <tr
              key={keyExtractor(item)}
              onClick={(event) => {
                if (!onRowClick || eventFromRowAction(event.target)) return;
                onRowClick(item);
              }}
              onKeyDown={(event) => {
                if (!onRowClick) return;
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onRowClick(item);
                }
              }}
              tabIndex={onRowClick ? 0 : undefined}
              role={onRowClick ? 'button' : undefined}
              className={`group/row ${
                onRowClick
                  ? 'cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 focus-visible:bg-gray-50 dark:focus-visible:bg-gray-800/50'
                  : ''
              } transition-colors ${rowClassName?.(item) ?? ''}`}
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={`px-4 py-3 lg:py-2.5 text-sm text-gray-900 dark:text-gray-100 ${
                    column.align === 'right' ? 'text-right' : 'text-left'
                  } ${column.className || ''}`}
                >
                  {column.render
                    ? column.render(item)
                    : (item as Record<string, unknown>)[column.key]?.toString() || '-'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


