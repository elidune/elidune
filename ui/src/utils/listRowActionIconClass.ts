/** Raised (non-flat) icon buttons for data table / list row actions */
export const LIST_ROW_ICON_BTN =
  'inline-flex h-9 w-9 max-lg:h-10 max-lg:w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-1 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:shadow-none dark:hover:bg-gray-700';

export const LIST_ROW_ICON_BTN_DANGER =
  'inline-flex h-9 w-9 max-lg:h-10 max-lg:w-10 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 shadow-sm transition-colors hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-1 dark:border-red-800 dark:bg-red-950/20 dark:text-red-400 dark:shadow-none dark:hover:bg-red-950/40';

export const LIST_ROW_ICON_BTN_MUTED =
  'inline-flex h-9 w-9 max-lg:h-10 max-lg:w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:shadow-none dark:hover:bg-gray-700 dark:disabled:hover:bg-gray-800';

export const LIST_ROW_RENEW_BTN =
  'inline-flex max-w-[12rem] shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-left text-xs font-medium leading-snug text-gray-700 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-1 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:shadow-none dark:hover:bg-gray-700';

export const LIST_ROW_SUBSCRIPTION_EXPIRED =
  'bg-red-50 hover:bg-red-100 focus-visible:bg-red-100 dark:bg-red-950/30 dark:hover:bg-red-950/45 dark:focus-visible:bg-red-950/45';

export const LIST_ROW_DEFAULT =
  'hover:bg-gray-50 focus-visible:bg-gray-50 dark:hover:bg-gray-800/50 dark:focus-visible:bg-gray-800/50';

/**
 * Container of the stacked mobile rows inside a list `Card` (`ResponsiveRecordList` mobile slot).
 * Flush with the card — no inner border or side margins — so rows use the full width.
 */
export const MOBILE_RECORD_LIST_CLASS = 'overflow-hidden bg-white dark:bg-gray-900';
export const MOBILE_RECORD_LIST_DIVIDED_CLASS = `${MOBILE_RECORD_LIST_CLASS} divide-y divide-gray-100 dark:divide-gray-800`;

/**
 * Desktop: row actions stay out of the way until the row is hovered or focused
 * (keyboard users reach them with Tab). Touch layouts always show them.
 */
export const LIST_ROW_HOVER_ACTIONS =
  'lg:opacity-0 lg:transition-opacity lg:group-hover/row:opacity-100 lg:group-focus-within/row:opacity-100';
