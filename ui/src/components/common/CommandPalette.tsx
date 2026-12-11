import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BookOpen, CornerDownLeft, Loader2, Search, User } from 'lucide-react';
import api from '@/services/api';
import { useFocusTrap } from '@/hooks/common/useFocusTrap';
import { useDebouncedValue } from '@/hooks/common/useDebouncedValue';

export type CommandPaletteNavItem = {
  name: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  section?: string;
};

type CommandPaletteProps = {
  open: boolean;
  onClose: () => void;
  navItems: CommandPaletteNavItem[];
  /** Readers are searched only when the user may read them. */
  canSearchUsers: boolean;
  /** Staff catalogue (`/biblios`) vs OPAC (`/catalog?q=`). */
  internalCatalog: boolean;
};

type Result = {
  key: string;
  group: 'pages' | 'users' | 'biblios';
  label: string;
  hint?: string;
  icon: ComponentType<{ className?: string }>;
  to: string;
};

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/**
 * Global search (Ctrl/⌘ K): pages of the menu, readers and catalogue records.
 * Opened from the desktop top bar or the mobile header (search icon); results open with Enter or a tap.
 */
export default function CommandPalette({
  open,
  onClose,
  navItems,
  canSearchUsers,
  internalCatalog,
}: CommandPaletteProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const debounced = useDebouncedValue(query.trim(), 250);
  const searchable = debounced.length >= 2;

  useFocusTrap({ enabled: open, containerRef: panelRef, onEscape: onClose });

  // Mounted only while open (see Layout), so state starts empty each time.
  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const usersQuery = useQuery({
    queryKey: ['command-palette', 'users', debounced],
    queryFn: () => api.getUsers({ name: debounced, perPage: 5 }),
    enabled: open && searchable && canSearchUsers,
    staleTime: 30_000,
  });
  const bibliosQuery = useQuery({
    queryKey: ['command-palette', 'biblios', debounced],
    queryFn: () => api.getBiblios({ freesearch: debounced, perPage: 5 }),
    enabled: open && searchable && internalCatalog,
    staleTime: 30_000,
  });

  const results = useMemo<Result[]>(() => {
    const q = fold(query.trim());
    const pages: Result[] = navItems
      .filter((item) => !q || fold(item.name).includes(q) || fold(item.section ?? '').includes(q))
      .slice(0, q ? 6 : 8)
      .map((item) => ({
        key: `page-${item.href}`,
        group: 'pages',
        label: item.name,
        hint: item.section,
        icon: item.icon,
        to: item.href,
      }));
    const users: Result[] = (usersQuery.data?.items ?? []).map((u) => ({
      key: `user-${u.id}`,
      group: 'users',
      label: `${u.firstname ?? ''} ${u.lastname ?? ''}`.trim() || (u.login ?? ''),
      hint: u.barcode ?? u.login ?? undefined,
      icon: User,
      to: `/users/${u.id}`,
    }));
    const biblios: Result[] = internalCatalog
      ? (bibliosQuery.data?.items ?? []).map((b) => ({
          key: `biblio-${b.id}`,
          group: 'biblios',
          label: b.title || t('items.notSpecified'),
          hint: b.isbn ?? undefined,
          icon: BookOpen,
          to: `/biblios/${b.id}`,
        }))
      : q.length >= 2
        ? [
            {
              key: 'opac',
              group: 'biblios',
              label: t('commandPalette.searchCatalog', { query: query.trim() }),
              icon: BookOpen,
              to: `/catalog?q=${encodeURIComponent(query.trim())}`,
            },
          ]
        : [];
    return [...users, ...biblios, ...pages];
  }, [query, navItems, usersQuery.data, bibliosQuery.data, internalCatalog, t]);

  const loading = searchable && (usersQuery.isFetching || bibliosQuery.isFetching);
  const safeActive = Math.min(active, Math.max(0, results.length - 1));

  const go = (r: Result | undefined) => {
    if (!r) return;
    onClose();
    navigate(r.to);
  };

  if (!open) return null;

  const groups: { id: Result['group']; title: string }[] = [
    { id: 'users', title: t('commandPalette.groupUsers') },
    { id: 'biblios', title: t('commandPalette.groupBiblios') },
    { id: 'pages', title: t('commandPalette.groupPages') },
  ];

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/30 px-4 pt-[12vh] max-lg:px-3 max-lg:pt-[max(0.75rem,env(safe-area-inset-top))]" onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('commandPalette.title')}
        className="w-full max-w-xl overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-gray-200 px-4 dark:border-gray-800">
          <Search className="h-5 w-5 shrink-0 text-gray-400" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                go(results[safeActive]);
              }
            }}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-results"
            aria-activedescendant={results[safeActive] ? `cp-${results[safeActive]?.key}` : undefined}
            enterKeyHint="search"
            placeholder={t('commandPalette.placeholder')}
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-gray-900 outline-none placeholder:text-gray-400 dark:text-white"
          />
          {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-gray-400" aria-hidden /> : null}
          <kbd className="rounded border border-gray-200 px-1.5 py-0.5 text-[11px] text-gray-500 dark:border-gray-700 max-lg:hidden">Esc</kbd>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 shrink-0 rounded-lg px-2 py-2.5 text-sm font-medium text-amber-700 lg:hidden dark:text-amber-400"
          >
            {t('common.cancel')}
          </button>
        </div>
        <ul id="command-palette-results" role="listbox" className="max-h-[60vh] overflow-y-auto p-2 max-lg:max-h-[min(60vh,calc(100svh-9rem))]">
          {results.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
              {loading ? t('common.loading') : t('commandPalette.empty')}
            </li>
          ) : (
            groups.map((g) => {
              const rows = results.filter((r) => r.group === g.id);
              if (rows.length === 0) return null;
              return (
                <li key={g.id} role="presentation">
                  <div className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                    {g.title}
                  </div>
                  <ul role="group" aria-label={g.title}>
                    {rows.map((r) => {
                      const index = results.indexOf(r);
                      const selected = index === safeActive;
                      const Icon = r.icon;
                      return (
                        <li
                          key={r.key}
                          id={`cp-${r.key}`}
                          role="option"
                          aria-selected={selected}
                          onMouseMove={() => setActive(index)}
                          onClick={() => go(r)}
                          className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm max-lg:min-h-11 ${
                            selected ? 'bg-amber-50 text-amber-900 dark:bg-amber-900/30 dark:text-amber-100' : 'text-gray-700 dark:text-gray-200'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0 opacity-70" />
                          <span className="min-w-0 flex-1 truncate">{r.label}</span>
                          {r.hint ? <span className="shrink-0 truncate text-xs text-gray-400">{r.hint}</span> : null}
                          {selected ? <CornerDownLeft className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden /> : null}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
