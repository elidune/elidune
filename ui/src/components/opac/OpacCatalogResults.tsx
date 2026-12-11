import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, SearchX, Library, X } from 'lucide-react';
import { Button, Pagination } from '@/components/common';
import NoticeHoldsWaiting from '@/components/holds/NoticeHoldsWaiting';
import { CopyNotes } from '@/components/items/CopyNotes';
import ItemAvailabilityBadge from '@/components/items/ItemAvailabilityBadge';
import PublicCopyReturnLine from '@/components/items/PublicCopyReturnLine';
import api from '@/services/api';
import type { BiblioShortPublic, PaginatedResponse } from '@/types';
import { copyAvailabilityLabel, summaryAvailability } from '@/utils/itemAvailability';
import { formatCatalogLanguage } from '@/utils/catalogLanguage';
import { formatIsbnDisplay } from '@/utils/isbnDisplay';
import { identifierLabelKey } from '@/utils/isbnCheck';
import { renderMediaTypeIcon } from '@/utils/mediaTypeIconUtils';
import { serialCopyHeading } from '@/utils/serialCopyCaption';

interface OpacCatalogResultsProps {
  hasQuery: boolean;
  isLoading: boolean;
  data: PaginatedResponse<BiblioShortPublic> | undefined;
  page: number;
  onPageChange: (page: number) => void;
  /** Text of the active search, shown in the results summary. */
  activeSearch: string;
  /** Clears the search text and media filter. */
  onReset: () => void;
}

function yearOf(date: string | null | undefined): string | null {
  return date?.match(/\d{4}/)?.[0] ?? null;
}

/**
 * Public catalogue results: one flat list, each row expands in place to show copies
 * (availability, call number, site) then the record details. Same layout on phone and desktop.
 */
export default function OpacCatalogResults({
  hasQuery,
  isLoading,
  data,
  page,
  onPageChange,
  activeSearch,
  onReset,
}: OpacCatalogResultsProps) {
  const { t } = useTranslation();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  // Escape collapses the open record and returns focus to its row.
  useEffect(() => {
    if (!expandedId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      document.getElementById(`opac-row-${expandedId}`)?.focus();
      setExpandedId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedId]);

  if (!hasQuery) {
    return (
      <div className="flex flex-col items-center px-6 py-16 text-center">
        <Library className="mb-3 h-10 w-10 text-amber-500/70" strokeWidth={1.5} aria-hidden="true" />
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('opac.searchPrompt')}</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <ul className="divide-y divide-gray-100 dark:divide-gray-800" aria-busy="true">
        {Array.from({ length: 6 }).map((_, i) => (
          <li key={i} className="flex animate-pulse items-center gap-3 px-4 py-3 sm:px-5">
            <div className="h-10 w-10 shrink-0 rounded-lg bg-gray-100 dark:bg-gray-800" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-2/3 rounded bg-gray-100 dark:bg-gray-800" />
              <div className="h-3 w-1/3 rounded bg-gray-100 dark:bg-gray-800" />
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const biblios = data?.items ?? [];
  const total = data?.total ?? 0;

  const summary = (
    <div
      ref={topRef}
      className="flex scroll-mt-4 items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 sm:px-5 dark:border-gray-800"
    >
      <p className="min-w-0 text-sm text-gray-700 dark:text-gray-300" role="status">
        <span className="font-semibold text-gray-900 dark:text-white">
          {t('opac.resultsCount', { count: total })}
        </span>
        {activeSearch && <> {t('opac.resultsFor', { query: activeSearch })}</>}
      </p>
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0"
        onClick={onReset}
        aria-label={t('opac.resetSearch')}
        leftIcon={<X className="h-4 w-4" aria-hidden="true" />}
      >
        <span className="max-sm:hidden">{t('opac.resetSearch')}</span>
      </Button>
    </div>
  );

  if (biblios.length === 0) {
    return (
      <>
        {summary}
        <div className="flex flex-col items-center px-6 py-14 text-center">
          <SearchX className="mb-3 h-10 w-10 text-gray-300 dark:text-gray-600" strokeWidth={1.5} aria-hidden="true" />
          <p className="font-medium text-gray-900 dark:text-white">{t('common.noResults')}</p>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t('opac.noResultsHint')}</p>
        </div>
      </>
    );
  }

  return (
    <>
      {summary}
      <ul className="divide-y divide-gray-100 dark:divide-gray-800">
        {biblios.map((biblio) => (
          <ResultRow
            key={biblio.id}
            biblio={biblio}
            expanded={expandedId === biblio.id}
            onToggle={() => setExpandedId((id) => (id === biblio.id ? null : biblio.id))}
          />
        ))}
      </ul>
      {(data?.pageCount ?? 0) > 1 && (
        <div className="border-t border-gray-100 px-4 py-3 dark:border-gray-800">
          <Pagination
            currentPage={page}
            totalPages={data!.pageCount}
            onPageChange={(p) => {
              setExpandedId(null);
              onPageChange(p);
              topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          />
        </div>
      )}
    </>
  );
}

function ResultRow({
  biblio,
  expanded,
  onToggle,
}: {
  biblio: BiblioShortPublic;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const author = biblio.author
    ? [biblio.author.firstname, biblio.author.lastname].filter(Boolean).join(' ')
    : null;
  const year = yearOf(biblio.date);
  const mediaLabel = biblio.mediaType
    ? t(`items.mediaType.${biblio.mediaType}`, { defaultValue: biblio.mediaType })
    : null;
  const copiesLabel = copyAvailabilityLabel(t, biblio.items);
  const panelId = `opac-detail-${biblio.id}`;

  return (
    <li className={expanded ? 'bg-amber-50/40 dark:bg-amber-950/10' : undefined}>
      <h3>
        <button
          id={`opac-row-${biblio.id}`}
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={panelId}
          className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50 focus:outline-none focus-visible:bg-amber-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-500 sm:px-5 dark:hover:bg-gray-800/40 dark:focus-visible:bg-amber-950/20"
        >
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
            title={mediaLabel ?? undefined}
          >
            {renderMediaTypeIcon(biblio.mediaType, 'h-5 w-5')}
          </span>

          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 font-medium text-gray-900 dark:text-white">{biblio.title ?? '—'}</span>
            <span className="mt-0.5 block text-sm text-gray-500 sm:truncate dark:text-gray-400">
              {[author, year, mediaLabel].filter(Boolean).join(' · ')}
            </span>
            <span className="mt-1.5 block sm:hidden">
              <ItemAvailabilityBadge
                availability={summaryAvailability(biblio.items, 'public')}
                audience="public"
                size="sm"
              />
            </span>
          </span>

          <span className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
            <ItemAvailabilityBadge
              availability={summaryAvailability(biblio.items, 'public')}
              audience="public"
              size="sm"
            />
            {copiesLabel && <span className="text-xs text-gray-500 dark:text-gray-400">{copiesLabel}</span>}
          </span>

          <ChevronDown
            className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      </h3>

      {expanded && (
        <div id={panelId} role="region" aria-labelledby={`opac-row-${biblio.id}`} className="px-4 pb-4 sm:pl-[4.75rem] sm:pr-5">
          <BiblioDetail biblioId={biblio.id} />
        </div>
      )}
    </li>
  );
}

function BiblioDetail({ biblioId }: { biblioId: string }) {
  const { t, i18n } = useTranslation();
  const { data: detail, isLoading } = useQuery({
    queryKey: ['opac-biblio', biblioId],
    queryFn: () => api.getOPACBiblio(biblioId),
    staleTime: 5 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="space-y-2 py-2 animate-pulse">
        <div className="h-12 rounded-lg bg-gray-100 dark:bg-gray-800" />
        <div className="h-3 w-1/2 rounded bg-gray-100 dark:bg-gray-800" />
      </div>
    );
  }
  if (!detail) return null;

  const metaRows = [
    { label: t(identifierLabelKey(detail.isbn)), value: detail.isbn ? formatIsbnDisplay(detail.isbn) : null },
    { label: t('items.publisher'), value: detail.edition?.publisherName },
    { label: t('items.publicationDate'), value: detail.publicationDate ?? detail.edition?.date },
    { label: t('items.publicationPlace'), value: detail.edition?.placeOfPublication },
    {
      label: t('items.language'),
      value: detail.lang ? formatCatalogLanguage(detail.lang, i18n.language, t('codes.lang.unknown')) : null,
    },
    {
      label: t('items.series'),
      value: detail.series
        ?.map((s) => (s.volumeNumber != null ? `${s.name} (${t('items.volume')} ${s.volumeNumber})` : s.name))
        .join(', '),
    },
    { label: t('items.subject'), value: detail.subject },
  ].filter((r) => r.value);

  return (
    <div className="space-y-4 text-sm">
      <NoticeHoldsWaiting holdsCount={detail.holdsCount} />

      {/* Copies first: "is it on the shelf, and where?" is what a visitor needs. */}
      {detail.items && detail.items.length > 0 && (
        <div>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
            {t('items.specimens')}
          </h4>
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-700 dark:bg-gray-900">
            {detail.items.map((item) => {
              const issueName =
                serialCopyHeading(item.serialIssue, i18n.language) ??
                (detail.mediaType === 'periodic' ? item.volumeDesignation?.trim() || null : null);
              return (
                <li key={item.id} className="flex flex-col gap-1 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <ItemAvailabilityBadge availability={item.availability} audience="public" size="sm" />
                    {issueName && <span className="font-medium text-gray-900 dark:text-white">{issueName}</span>}
                    {item.callNumber && (
                      <span className="text-gray-600 dark:text-gray-300">
                        {t('items.callNumber')}{' '}
                        <span className="font-mono font-semibold text-gray-900 dark:text-white">{item.callNumber}</span>
                      </span>
                    )}
                    {item.siteName && (
                      <span className="text-gray-600 dark:text-gray-300">
                        {t('opac.site')}: {item.siteName}
                      </span>
                    )}
                  </div>
                  <PublicCopyReturnLine availability={item.availability} expectedReturnDate={item.expectedReturnDate} />
                  <CopyNotes audience="public" publicNote={item.publicNote} compact />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {detail.abstract && (
        <p className="line-clamp-4 leading-relaxed text-gray-600 dark:text-gray-400">{detail.abstract}</p>
      )}

      {metaRows.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {metaRows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="whitespace-nowrap text-gray-500 dark:text-gray-400">{row.label}</dt>
              <dd className="min-w-0 break-words text-gray-900 dark:text-white">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
