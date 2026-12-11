import { MoreHorizontal, RefreshCw, Trash2 } from 'lucide-react';
import type { TFunction } from 'i18next';
import { Badge, DropdownMenu, SortableHeader, Table } from '@/components/common';
import type { AccountTypeDefinition, PublicType, UserShort, UserSort } from '@/types';
import { ariaSortFor, type ListDirection } from '@/utils/listSort';
import { isSubscriptionExpired } from '@/utils/userSubscription';
import { localizedPublicTypeById } from '@/utils/publicTypeDisplay';
import {
  LIST_ROW_HOVER_ACTIONS,
  LIST_ROW_ICON_BTN,
  LIST_ROW_RENEW_BTN,
} from '@/utils/listRowActionIconClass';
import UserListAvatar from './UserListAvatar';

type UsersDesktopListProps = {
  users: UserShort[];
  accountTypes: AccountTypeDefinition[];
  publicTypes: PublicType[];
  emptyMessage: string;
  t: TFunction;
  /** Locale for dates (`i18n.language`). */
  language: string;
  onRowClick: (user: UserShort) => void;
  onDelete: (user: UserShort) => void;
  onRenew: (user: UserShort) => void;
  /** Server sort applied to the list. */
  sort: { column: UserSort; direction: ListDirection };
  onSort: (column: UserSort) => void;
};

/**
 * Readers as a data table (md+): card, public, loans, overdue, subscription end and status
 * at a glance. Row actions (« ⋯ » with delete) appear on hover / focus on desktop.
 */
export default function UsersDesktopList({
  users,
  accountTypes,
  publicTypes,
  emptyMessage,
  t,
  language,
  onRowClick,
  onDelete,
  onRenew,
  sort,
  onSort,
}: UsersDesktopListProps) {
  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(language);
  const sortable = (column: UserSort, label: string, align: 'left' | 'right' = 'left') => ({
    header: (
      <SortableHeader
        label={label}
        active={sort.column === column}
        direction={sort.direction}
        onClick={() => onSort(column)}
        align={align}
      />
    ),
    ariaSort: ariaSortFor(sort.column === column, sort.direction),
  });

  return (
    <Table
      data={users}
      keyExtractor={(u) => u.id}
      onRowClick={onRowClick}
      emptyMessage={emptyMessage}
      rowClassName={(u) => (isSubscriptionExpired(u.expiryAt) ? 'bg-red-50/60 dark:bg-red-950/20' : '')}
      columns={[
        {
          key: 'name',
          ...sortable('name', t('users.reader')),
          render: (u) => (
            <div className="flex min-w-0 items-center gap-3">
              <UserListAvatar firstname={u.firstname} lastname={u.lastname} accountType={u.accountType} accountTypes={accountTypes} />
              <div className="min-w-0">
                <p className="truncate font-medium" title={`${u.firstname ?? ''} ${u.lastname ?? ''}`.trim()}>
                  {u.firstname} {u.lastname}
                </p>
                {u.login ? <p className="truncate text-xs text-gray-500 dark:text-gray-400">{u.login}</p> : null}
              </div>
            </div>
          ),
        },
        {
          key: 'barcode',
          ...sortable('barcode', t('users.columnCard')),
          className: 'whitespace-nowrap',
          render: (u) => <span className="font-mono text-[0.8125rem]">{u.barcode || '—'}</span>,
        },
        {
          key: 'public',
          ...sortable('publicType', t('users.publicType')),
          className: 'whitespace-nowrap',
          render: (u) => localizedPublicTypeById(t, publicTypes, u.publicType) ?? '—',
        },
        {
          key: 'loans',
          ...sortable('loans', t('users.loans'), 'right'),
          align: 'right',
          className: 'tabular-nums',
          render: (u) => u.nbLoans ?? 0,
        },
        {
          key: 'late',
          ...sortable('lateLoans', t('loans.overdue'), 'right'),
          align: 'right',
          className: 'tabular-nums',
          render: (u) =>
            u.nbLateLoans ? (
              <span className="font-semibold text-red-600 dark:text-red-400">{u.nbLateLoans}</span>
            ) : (
              <span className="text-gray-400">0</span>
            ),
        },
        {
          key: 'expiry',
          ...sortable('expiryAt', t('users.subscriptionExpiry')),
          className: 'whitespace-nowrap',
          render: (u) =>
            isSubscriptionExpired(u.expiryAt) ? (
              <button type="button" className={LIST_ROW_RENEW_BTN} onClick={() => onRenew(u)}>
                <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {t('users.renewSubscriptionListAction')}
              </button>
            ) : u.expiryAt ? (
              <span className="text-gray-600 dark:text-gray-300">{formatDate(u.expiryAt)}</span>
            ) : (
              <span className="text-gray-500 dark:text-gray-400">{t('users.expiryUnlimited')}</span>
            ),
        },
        {
          key: 'status',
          header: t('users.columnStatus'),
          className: 'whitespace-nowrap',
          render: (u) =>
            u.status === 'blocked' ? (
              <Badge variant="warning">{t('users.statusBlocked')}</Badge>
            ) : u.nbLateLoans ? (
              <Badge variant="danger">{t('users.statusOverdue')}</Badge>
            ) : (
              <Badge variant="success">{t('users.statusUpToDate')}</Badge>
            ),
        },
        {
          key: 'actions',
          header: <span className="sr-only">{t('common.actions')}</span>,
          align: 'right',
          className: 'w-14',
          render: (u) => (
            <div data-row-action className={`flex justify-end ${LIST_ROW_HOVER_ACTIONS}`}>
              <DropdownMenu
                label={t('common.moreActions')}
                trigger={<MoreHorizontal className="h-4 w-4" />}
                triggerClassName={LIST_ROW_ICON_BTN}
                items={[
                  ...(isSubscriptionExpired(u.expiryAt)
                    ? [{ key: 'renew', label: t('users.renewSubscription'), icon: RefreshCw, onClick: () => onRenew(u) }]
                    : []),
                  { key: 'delete', label: t('common.delete'), icon: Trash2, variant: 'danger' as const, onClick: () => onDelete(u) },
                ]}
              />
            </div>
          ),
        },
      ]}
    />
  );
}
