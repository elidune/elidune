import { ChevronRight, Edit, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BiblioShort, Author } from '@/types';
import { staffCopyAvailabilityLabel } from '@/utils/itemAvailability';
import { formatIsbnDisplay } from '@/utils/isbnDisplay';
import { LoanMediaTypeBadge } from '@/utils/mediaTypeIcon';
import { LIST_ROW_ICON_BTN, LIST_ROW_ICON_BTN_DANGER } from '@/utils/listRowActionIconClass';

interface BiblioCatalogItemCardProps {
  item: BiblioShort;
  formatAuthor: (author?: Author | null) => string;
  notSpecified: string;
  statusBadge: React.ReactNode;
  onOpen: () => void;
  canManage?: boolean;
  editLabel?: string;
  deleteLabel?: string;
  actionsAriaLabel?: string;
  onEdit?: () => void;
  onDelete?: () => void;
}

export default function BiblioCatalogItemCard({
  item,
  formatAuthor,
  notSpecified,
  statusBadge,
  onOpen,
  canManage = false,
  editLabel,
  deleteLabel,
  actionsAriaLabel,
  onEdit,
  onDelete,
}: BiblioCatalogItemCardProps) {
  const { t } = useTranslation();
  const specimensText = staffCopyAvailabilityLabel(t, item.items) ?? '—';

  return (
    <div className="flex items-stretch border-b border-gray-100 dark:border-gray-800 last:border-b-0 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
      <button
        type="button"
        onClick={onOpen}
        className="flex-1 min-w-0 text-left flex items-stretch gap-3 p-4 max-sm:px-3"
      >
        <LoanMediaTypeBadge
          mediaType={item.mediaType}
          size="catalog"
          depositCopies={item.items}
        />
        <div className="flex-1 min-w-0 space-y-1">
          <p className="font-medium text-gray-900 dark:text-white line-clamp-2">
            {item.title || notSpecified}
          </p>
          <p className="text-xs font-mono text-gray-500 dark:text-gray-400 truncate">
            {formatIsbnDisplay(item.isbn)}
          </p>
          <p className="text-xs text-gray-600 dark:text-gray-300 truncate">{formatAuthor(item.author)}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">{specimensText}</span>
            {statusBadge}
          </div>
        </div>
        <div className="flex-shrink-0 self-center text-gray-400 dark:text-gray-500">
          <ChevronRight className="h-5 w-5" aria-hidden />
        </div>
      </button>
      {canManage && onEdit && onDelete && (
        <div
          className="flex flex-col items-center justify-center gap-2 px-2 border-l border-gray-100 dark:border-gray-800 shrink-0"
          role="group"
          aria-label={actionsAriaLabel}
        >
          <button
            type="button"
            className={LIST_ROW_ICON_BTN}
            title={editLabel}
            aria-label={editLabel}
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
          >
            <Edit className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            className={LIST_ROW_ICON_BTN_DANGER}
            title={deleteLabel}
            aria-label={deleteLabel}
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
