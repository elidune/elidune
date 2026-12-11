import { useState, type ComponentType, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeftRight,
  ArrowRight,
  Bookmark,
  CalendarDays,
  FilePlus,
  PackageSearch,
  TriangleAlert,
  Truck,
  UserPlus,
} from 'lucide-react';
import { Button, Card, QueryErrorBanner } from '@/components/common';
import api from '@/services/api';
import type { Stats } from '@/types';
import type { StaffAccess } from '@/utils/staffAccess';
import { getApiErrorMessage } from '@/utils/apiError';
import { borrowerDisplayName } from '@/utils/readerIdentifier';

type StaffDashboardProps = {
  greetingName: string;
  libraryName: string | null;
  stats: Stats | null;
  statsError: unknown;
  onRetryStats: () => void;
  access: StaffAccess;
  canCreateUser: boolean;
};

type Tone = 'red' | 'amber' | 'blue' | 'gray';
const TONES: Record<Tone, string> = {
  red: 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  gray: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
};

function TodoTile({
  icon: Icon,
  tone,
  label,
  value,
  linkLabel,
  to,
}: {
  icon: ComponentType<{ className?: string }>;
  tone: Tone;
  label: string;
  value: number | null;
  linkLabel: string;
  to: string;
}) {
  return (
    <Link
      to={to}
      className="group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-950"
    >
      <Card className="h-full transition-shadow group-hover:border-amber-200 group-hover:shadow-md dark:group-hover:border-amber-800/60" padding="sm">
        <div className="flex flex-col gap-1.5 p-1">
          <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
            <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${TONES[tone]}`}>
              <Icon className="h-4 w-4" />
            </span>
            {label}
          </div>
          <p className="text-3xl font-bold tracking-tight text-gray-900 tabular-nums max-lg:text-2xl dark:text-white">
            {value ?? <span className="text-gray-300 dark:text-gray-600">—</span>}
          </p>
          <span className="flex items-center gap-1 text-[0.8125rem] font-medium text-amber-700 dark:text-amber-400">
            {linkLabel} <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </span>
        </div>
      </Card>
    </Link>
  );
}

function Panel({ title, link, children }: { title: string; link?: { to: string; label: string }; children: ReactNode }) {
  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-3.5 max-lg:px-4 dark:border-gray-800">
        <h2 className="text-[0.9375rem] font-semibold text-gray-900 dark:text-white">{title}</h2>
        {link ? (
          <Link to={link.to} className="ml-auto text-[0.8125rem] font-medium text-amber-700 hover:underline dark:text-amber-400">
            {link.label} →
          </Link>
        ) : null}
      </div>
      {children}
    </Card>
  );
}

/**
 * Home for staff (every screen size): what needs doing today (overdue, to pick, holds, transits),
 * quick actions, the oldest overdue loans, collection figures and upcoming events.
 */
export default function StaffDashboard({
  greetingName,
  libraryName,
  stats,
  statsError,
  onRetryStats,
  access,
  canCreateUser,
}: StaffDashboardProps) {
  const { t, i18n } = useTranslation();
  const [now] = useState(() => Date.now());
  const today = new Date(now).toISOString().slice(0, 10);

  const overdueQuery = useQuery({
    queryKey: ['dashboard', 'overdue'],
    queryFn: () => api.getOverdueLoans({ page: 1, perPage: 6 }),
    enabled: access.loansRead,
    staleTime: 60_000,
  });
  const holdsQuery = useQuery({
    queryKey: ['dashboard', 'holds-active'],
    queryFn: () => api.getHolds({ activeOnly: true, page: 1, perPage: 1 }),
    enabled: access.holdsStaff,
    staleTime: 60_000,
  });
  const pickQuery = useQuery({
    queryKey: ['dashboard', 'pick-list'],
    queryFn: () => api.getHoldPickList(),
    enabled: access.holdsStaff,
    staleTime: 60_000,
  });
  const transitsQuery = useQuery({
    queryKey: ['dashboard', 'transits'],
    queryFn: () => api.listTransits({ status: 'inTransit', page: 1, perPage: 1 }),
    enabled: access.holdsStaff,
    staleTime: 60_000,
  });
  const eventsQuery = useQuery({
    queryKey: ['dashboard', 'events', today],
    queryFn: () => api.getEvents({ startDate: today, page: 1, perPage: 20 }),
    staleTime: 5 * 60_000,
  });

  const longDate = new Intl.DateTimeFormat(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(now));
  const shortDate = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' }).format(new Date(iso)) : '—';
  const daysLate = (iso: string | null) =>
    iso ? Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000)) : 0;

  const lateBadge = (iso: string | null) => (
    <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 tabular-nums dark:bg-red-900/30 dark:text-red-300">
      {t('home.daysShort', { count: daysLate(iso) })}
    </span>
  );

  const overdue = overdueQuery.data?.loans ?? [];
  const nextEvents = [...(eventsQuery.data?.events ?? [])]
    .sort((a, b) => `${a.eventDate}${a.startTime ?? ''}`.localeCompare(`${b.eventDate}${b.startTime ?? ''}`))
    .slice(0, 3);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end gap-4 max-lg:flex-col max-lg:items-stretch max-lg:gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 max-lg:text-xl dark:text-white">
            {greetingName ? t('home.dashboardGreeting', { name: greetingName.split(' ')[0] }) : t('home.greetingAnonymous')}
          </h1>
          <p className="mt-0.5 text-sm text-gray-500 first-letter:uppercase dark:text-gray-400">
            {[longDate, libraryName].filter(Boolean).join(' · ')}
          </p>
        </div>
        {/* Phones: circulation full width on top, the secondary actions share the row below. */}
        <div className="ml-auto flex items-center gap-2 max-lg:ml-0 max-lg:flex-wrap">
          {canCreateUser ? (
            <Link to="/users/new" className="max-lg:flex-1">
              <Button variant="secondary" className="max-lg:w-full" leftIcon={<UserPlus className="h-4 w-4" />}>{t('users.newUser')}</Button>
            </Link>
          ) : null}
          {access.internalCatalog && access.itemsWrite ? (
            <Link to="/biblios/new" className="max-lg:flex-1">
              <Button variant="secondary" className="max-lg:w-full" leftIcon={<FilePlus className="h-4 w-4" />}>{t('items.add')}</Button>
            </Link>
          ) : null}
          {access.loansRead ? (
            <Link to="/loans" className="max-lg:order-first max-lg:basis-full">
              <Button className="max-lg:w-full" leftIcon={<ArrowLeftRight className="h-4 w-4" />}>{t('home.quickCirculation')}</Button>
            </Link>
          ) : null}
        </div>
      </div>

      {statsError ? (
        <QueryErrorBanner message={getApiErrorMessage(statsError, t) || t('home.statsLoadError')} onRetry={onRetryStats} />
      ) : null}

      <section aria-labelledby="dashboard-todo">
        <h2 id="dashboard-todo" className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
          {t('home.todoTitle')}
        </h2>
        <div className="grid grid-cols-4 gap-4 max-lg:grid-cols-2 max-lg:gap-3">
          {access.loansRead ? (
            <TodoTile icon={TriangleAlert} tone="red" label={t('stats.overdue')} value={stats?.loans?.overdue ?? overdueQuery.data?.total ?? null} linkLabel={t('home.todoOverdueLink')} to="/loans?tab=overdue" />
          ) : null}
          {access.holdsStaff ? (
            <>
              <TodoTile icon={PackageSearch} tone="amber" label={t('home.todoToPick')} value={pickQuery.data?.length ?? null} linkLabel={t('holds.openPickList')} to="/pick-list" />
              <TodoTile icon={Bookmark} tone="blue" label={t('home.todoActiveHolds')} value={holdsQuery.data?.total ?? null} linkLabel={t('home.todoHoldsLink')} to="/holds" />
              <TodoTile icon={Truck} tone="gray" label={t('home.todoTransits')} value={transitsQuery.data?.total ?? null} linkLabel={t('transits.openQueue')} to="/transits" />
            </>
          ) : null}
        </div>
      </section>

      <div className="grid grid-cols-3 gap-4 max-lg:grid-cols-1">
        <div className="col-span-2 max-lg:col-span-1 max-lg:empty:hidden">
          {access.loansRead ? (
            <Panel title={t('home.oldestOverdue')} link={{ to: '/loans?tab=overdue', label: t('home.allOverdue', { count: overdueQuery.data?.total ?? 0 }) }}>
              {overdue.length === 0 ? (
                <p className="px-5 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
                  {overdueQuery.isLoading ? t('common.loading') : t('home.noOverdue')}
                </p>
              ) : (
                <>
                <ul className="divide-y divide-gray-100 lg:hidden dark:divide-gray-800">
                  {overdue.map((l) => {
                    const row = (
                      <>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{borrowerDisplayName(l.user) ?? '—'}</p>
                          <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                            {l.title ?? '—'} · {shortDate(l.expiryAt)}
                          </p>
                        </div>
                        {lateBadge(l.expiryAt)}
                      </>
                    );
                    return (
                      <li key={l.loanId}>
                        {access.usersRead ? (
                          <Link to={`/users/${l.user.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-gray-50 dark:active:bg-gray-800/50">
                            {row}
                          </Link>
                        ) : (
                          <div className="flex items-center gap-3 px-4 py-3">{row}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <table className="w-full table-fixed text-sm max-lg:hidden">
                  <thead>
                    <tr className="bg-gray-50 text-left text-[0.8125rem] text-gray-500 dark:bg-gray-900 dark:text-gray-400">
                      <th className="w-[30%] px-5 py-2 font-medium">{t('users.reader')}</th>
                      <th className="px-3 py-2 font-medium">{t('holds.columnDocument')}</th>
                      <th className="w-[16%] px-3 py-2 font-medium">{t('loans.dueDate')}</th>
                      <th className="w-[14%] px-5 py-2 text-right font-medium">{t('home.lateBy')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {overdue.map((l) => (
                      <tr key={l.loanId}>
                        <td className="truncate px-5 py-2.5 font-medium text-gray-900 dark:text-white">
                          {access.usersRead ? (
                            <Link to={`/users/${l.user.id}`} className="hover:underline">{borrowerDisplayName(l.user) ?? '—'}</Link>
                          ) : (
                            borrowerDisplayName(l.user) ?? '—'
                          )}
                        </td>
                        <td className="truncate px-3 py-2.5 text-gray-700 dark:text-gray-300" title={l.title}>{l.title ?? '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-gray-500 dark:text-gray-400">{shortDate(l.expiryAt)}</td>
                        <td className="px-5 py-2.5 text-right">{lateBadge(l.expiryAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </>
              )}
            </Panel>
          ) : null}
        </div>
        <div className="flex flex-col gap-4">
          <Panel title={t('home.figuresTitle')} link={access.stats ? { to: '/stats', label: t('nav.stats') } : undefined}>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-5 py-4">
              {[
                [stats?.biblios?.total, t('stats.documents')],
                [stats?.users?.active, t('stats.activeUsers')],
                [stats?.loans?.active, t('stats.activeLoans')],
                [eventsQuery.data?.total, t('home.upcomingEventsCount')],
              ].map(([value, label]) => (
                <div key={String(label)}>
                  <dd className="text-xl font-bold text-gray-900 tabular-nums dark:text-white">{value ?? '—'}</dd>
                  <dt className="text-[0.8125rem] text-gray-500 dark:text-gray-400">{label}</dt>
                </div>
              ))}
            </dl>
          </Panel>
          <Panel title={t('home.upcomingEvents')} link={{ to: '/events', label: t('home.agenda') }}>
            {nextEvents.length === 0 ? (
              <p className="px-5 py-6 text-sm text-gray-500 dark:text-gray-400">{t('home.noUpcomingEvents')}</p>
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {nextEvents.map((ev) => (
                  <li key={ev.id} className="flex items-start gap-3 px-5 py-3">
                    <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{ev.name}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ev.eventDate))}
                        {ev.startTime ? ` · ${ev.startTime.slice(0, 5)}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
