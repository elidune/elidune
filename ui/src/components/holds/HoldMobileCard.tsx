import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban } from 'lucide-react';
import { Button } from '@/components/common';
import HoldDocumentCell from '@/components/holds/HoldDocumentCell';
import HoldExpiresCell from '@/components/holds/HoldExpiresCell';
import HoldPatronLabel from '@/components/holds/HoldPatronLabel';
import HoldPickupCell from '@/components/holds/HoldPickupCell';
import type { HoldListItem, ItemTransit, Site } from '@/types';

interface HoldMobileCardProps {
  hold: HoldListItem;
  statusBadge: (status: HoldListItem['status']) => ReactNode;
  onCancel: () => void;
  cancelPending: boolean;
  /** When false, omit the reader (self-service list). Default true. */
  showUser?: boolean;
  /** Link to the reader record. Pass only when the caller can read users. */
  linked?: boolean;
  /** Highlight pickup expiry for ready holds (patron UX). */
  emphasizePickup?: boolean;
  pickupSources?: Site[];
  transit?: ItemTransit | null;
  extraActions?: ReactNode;
}

export default function HoldMobileCard({
  hold,
  statusBadge,
  onCancel,
  cancelPending,
  showUser = true,
  linked = false,
  emphasizePickup = false,
  pickupSources,
  transit,
  extraActions,
}: HoldMobileCardProps) {
  const { t, i18n } = useTranslation();
  const showCancel = hold.status === 'pending' || hold.status === 'ready';

  return (
    <div className="px-3 py-2.5 border-b border-gray-100 dark:border-gray-800 last:border-b-0 space-y-1">
      <div className="flex items-start justify-between gap-2">
        {showUser ? (
          <HoldPatronLabel
            user={hold.user}
            linked={linked}
            className="text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:underline min-w-0"
          />
        ) : (
          <div className="text-sm min-w-0 flex-1">
            <HoldDocumentCell hold={hold} />
          </div>
        )}
        {statusBadge(hold.status)}
      </div>
      {showUser && (
        <div className="text-sm">
          <HoldDocumentCell hold={hold} />
        </div>
      )}
      {/* One meta line: queue position · created · expiry (only when set). */}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-gray-600 dark:text-gray-300">
        <span>{t('holds.queuePosition', { position: hold.position })}</span>
        <span aria-hidden className="text-gray-300 dark:text-gray-600">·</span>
        <span>
          <span className="text-gray-500">{t('holds.createdAt')}</span>{' '}
          {new Date(hold.createdAt).toLocaleDateString(i18n.language)}
        </span>
      </div>
      {hold.expiresAt ? (
        <div className="text-xs text-gray-600 dark:text-gray-300">
          <HoldExpiresCell hold={hold} emphasizePickup={emphasizePickup} showLabel />
        </div>
      ) : null}
      {(hold.pickupSiteId || transit) && (
        <div className="text-xs text-gray-600 dark:text-gray-300">
          <span className="text-gray-500">{t('holds.columnPickup')} : </span>
          <HoldPickupCell hold={hold} sites={pickupSources} transit={transit} />
        </div>
      )}
      {(extraActions || showCancel) && (
        <div className="flex flex-wrap justify-end gap-2">
          {extraActions}
          {showCancel && (
            <Button
              size="sm"
              variant="ghost"
              leftIcon={<Ban className="h-4 w-4" />}
              isLoading={cancelPending}
              onClick={onCancel}
            >
              {t('holds.cancelHold')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
