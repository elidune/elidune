import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BiblioShort, Author } from '@/types';
import { staffCopyAvailabilityLabel } from '@/utils/itemAvailability';
import { LoanMediaTypeBadge } from '@/utils/mediaTypeIcon';

interface BiblioCatalogItemCardProps {
  item: BiblioShort;
  formatAuthor: (author?: Author | null) => string;
  notSpecified: string;
  statusBadge: React.ReactNode;
  onOpen: () => void;
}

/**
 * Compact catalogue row for phones (`ResponsiveRecordList` mobile slot).
 * Title, author · year, availability on one line; edit / delete live on the record page
 * (no destructive icon per row on touch screens).
 */
export default function BiblioCatalogItemCard({
  item,
  formatAuthor,
  notSpecified,
  statusBadge,
  onOpen,
}: BiblioCatalogItemCardProps) {
  const { t } = useTranslation();
  const specimensText = staffCopyAvailabilityLabel(t, item.items);
  const author = formatAuthor(item.author);
  const year = item.date?.slice(0, 4);
  const byline = [author, year].filter(Boolean).join(' · ');

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full min-w-0 items-center gap-3 border-b border-gray-100 px-3 py-2.5 text-left transition-colors last:border-b-0 active:bg-gray-50 dark:border-gray-800 dark:active:bg-gray-800/50"
    >
      <LoanMediaTypeBadge mediaType={item.mediaType} size="table" depositCopies={item.items} />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[0.9375rem] font-medium leading-snug text-gray-900 dark:text-white">
          {item.title || notSpecified}
        </p>
        {byline ? (
          <p className="truncate text-xs text-gray-600 dark:text-gray-300">{byline}</p>
        ) : null}
        <div className="mt-1 flex min-w-0 items-center gap-2">
          {statusBadge}
          {specimensText ? (
            <span className="truncate text-xs text-gray-500 dark:text-gray-400">{specimensText}</span>
          ) : null}
        </div>
      </div>
      <ChevronRight className="h-5 w-5 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden />
    </button>
  );
}
