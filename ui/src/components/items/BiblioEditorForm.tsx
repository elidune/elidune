import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  Trash2,
  Globe,
  Loader2,
  CheckCircle,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Import,
} from 'lucide-react';
import { Input, Button } from '@/components/common';
import { formControlClass, formTextareaClass, formLabelClass } from '@/utils/formControl';
import api from '@/services/api';
import type {
  Author,
  AuthorResponsibility,
  Biblio,
  BiblioStaffView,
  CreateBiblioItemInput,
  MediaType,
  MediaTypeOption,
  Z3950Server,
  FieldWarning,
  Serie,
  Collection,
} from '@/types';
import { LANG_OPTIONS, FUNCTION_OPTIONS, PUBLIC_TYPE_OPTIONS, RESPONSIBILITY_OPTIONS } from '@/utils/codeLabels';
import { useGenreSelectOptions } from '@/hooks/useGenresQuery';
import { formatIsbnDisplay, stripIsbnForZ3950Query } from '@/utils/isbnDisplay';
import { isbnCheckState, isReliableIsbn } from '@/utils/isbnCheck';
import { getApiErrorMessage } from '@/utils/apiError';
import { apiFieldError, inlineFieldWarning, warningsForField } from '@/utils/fieldWarnings';
import {
  ErrorSummary,
  FieldWarningNote,
  FieldWarningsPanel,
  PickWarningsLine,
} from './FieldWarningsPanel';
import { FieldWarningInline } from './FieldWarningInline';
import { fieldAnchorId } from '@/utils/fieldAnchors';
import { EntityLinker, type LinkedEntry } from './EntityLinker';

export type CreateBiblioPayload = Omit<Partial<Biblio>, 'items'> & { items?: CreateBiblioItemInput[] };

export type AuthorFormRow = {
  id: string;
  lastname: string;
  firstname: string;
  function: string;
  responsibility: string;
};

/** Draft fields useful for call-number suggestions on the create page item panel. */
export type BiblioCatalogDraft = {
  dewey: string;
  genre: string;
  authors: AuthorFormRow[];
  mediaType: MediaType;
  publicationDate: string;
};

const Z3950_PICK_PAGE_SIZE = 8;

const BIBLIO_FORM_SECTION =
  'rounded-lg border border-gray-200 dark:border-gray-700 p-3 sm:p-3.5 space-y-2.5 bg-gray-50 dark:bg-gray-800/60';

const BIBLIO_SECTION_TITLE =
  'text-xs font-semibold text-gray-600 dark:text-gray-300 uppercase tracking-wider';

const BIBLIO_FORM_SELECT = formControlClass({ className: 'w-full' });

function primaryAuthorLine(b: Biblio): string {
  const a = b.authors?.[0];
  if (!a) return '—';
  const line = [a.firstname, a.lastname].filter(Boolean).join(' ').trim();
  return line || '—';
}

function applyZ3950BiblioToForm(
  item: Biblio,
  prev: {
    title: string;
    isbn: string;
    issn: string;
    mediaType: MediaType;
    publicationDate: string;
    subject: string;
    dewey: string;
    genre: string;
    abstract: string;
    keywords: string;
    audienceType: string;
    lang: string;
    editionPublisher: string;
    editionPlace: string;
    editionDate: string;
    authors: AuthorFormRow[];
  },
) {
  return {
    ...prev,
    isbn: formatIsbnDisplay(item.isbn || '') || item.isbn || prev.isbn,
    issn: formatIsbnDisplay(item.issn || '') || item.issn || prev.issn,
    title: item.title || prev.title,
    mediaType: (item.mediaType || prev.mediaType) as MediaType,
    publicationDate: item.publicationDate || prev.publicationDate,
    subject: item.subject || prev.subject,
    dewey: item.dewey || prev.dewey,
    genre: item.genre || prev.genre,
    abstract: item.abstract || prev.abstract,
    keywords: Array.isArray(item.keywords) ? item.keywords.join(', ') : item.keywords || prev.keywords,
    audienceType: item.audienceType || prev.audienceType,
    lang: item.lang || prev.lang,
    editionPublisher: item.edition?.publisherName || prev.editionPublisher,
    editionPlace: item.edition?.placeOfPublication || prev.editionPlace,
    editionDate: item.edition?.date || prev.editionDate,
    authors:
      item.authors && item.authors.length > 0
        ? item.authors.map((a) => ({
            id: a.id || '',
            lastname: a.lastname || '',
            firstname: a.firstname || '',
            function: a.function || '',
            responsibility: a.responsibility || '',
          }))
        : prev.authors,
  };
}

function linkedCollectionsAfterZ3950(item: Biblio, prev: LinkedEntry[]): LinkedEntry[] {
  const firstColl = item.collections?.[0] ?? item.collection;
  if (firstColl) {
    return [
      {
        id: firstColl.id ?? undefined,
        name: firstColl.name ?? '',
        volumeNumber: firstColl.volumeNumber?.toString() ?? '',
      },
    ];
  }
  return prev;
}

function linkedSeriesAfterZ3950(item: Biblio, prev: LinkedEntry[]): LinkedEntry[] {
  if (item.series && item.series.length > 0) {
    return item.series.map((s) => ({
      id: s.id ?? undefined,
      name: s.name ?? '',
      volumeNumber: s.volumeNumber?.toString() ?? '',
    }));
  }
  return prev;
}

export interface BiblioEditorFormProps {
  mode: 'create' | 'edit';
  formId: string;
  /** Required when mode is edit */
  initialBiblio?: Biblio | BiblioStaffView | null;
  onLoadingChange?: (loading: boolean) => void;
  onSubmitCreate?: (payload: CreateBiblioPayload) => void | Promise<void>;
  onSubmitEdit?: (update: Partial<Biblio>) => void | Promise<void>;
  /** Create page: feed call-number suggestions for the separate item panel. */
  onCatalogDraftChange?: (draft: BiblioCatalogDraft) => void;
}

export default function BiblioEditorForm({
  mode,
  formId,
  initialBiblio,
  onLoadingChange,
  onSubmitCreate,
  onSubmitEdit,
  onCatalogDraftChange,
}: BiblioEditorFormProps) {
  const { t } = useTranslation();
  const genreOptions = useGenreSelectOptions();
  const formTopRef = useRef<HTMLFormElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  const toAuthorForm = (a: Author): AuthorFormRow => ({
    id: a.id,
    lastname: a.lastname ?? '',
    firstname: a.firstname ?? '',
    function: a.function ?? '',
    responsibility: a.responsibility ?? '',
  });

  const initialCollections = (b: Biblio | BiblioStaffView): LinkedEntry[] => {
    const arr = b.collections ?? [];
    if (arr.length > 0) {
      return arr.map((c) => ({
        id: c.id ?? undefined,
        name: c.name ?? '',
        volumeNumber: c.volumeNumber?.toString() ?? '',
      }));
    }
    const legacy = 'collection' in b ? b.collection : undefined;
    if (legacy?.id || legacy?.name) {
      return [
        {
          id: legacy.id ?? undefined,
          name: legacy.name ?? '',
          volumeNumber: '',
        },
      ];
    }
    return [];
  };

  const initialSeries = (b: Biblio | BiblioStaffView): LinkedEntry[] =>
    (b.series ?? []).map((s) => ({
      id: s.id ?? undefined,
      name: s.name ?? '',
      volumeNumber: s.volumeNumber?.toString() ?? '',
    }));

  const [formData, setFormData] = useState(() => {
    if (mode === 'edit' && initialBiblio) {
      const b = initialBiblio;
      return {
        title: b.title || '',
        isbn: formatIsbnDisplay(b.isbn || '') || b.isbn || '',
        issn: formatIsbnDisplay(b.issn || '') || b.issn || '',
        publicationDate: b.publicationDate || '',
        abstract: b.abstract || '',
        keywords: Array.isArray(b.keywords) ? b.keywords.join(', ') : b.keywords || '',
        subject: b.subject || '',
        dewey: b.dewey || '',
        genre: b.genre || '',
        mediaType: (b.mediaType || 'printedText') as MediaType,
        audienceType: b.audienceType ?? '',
        lang: b.lang ?? '',
        editionPublisher: b.edition?.publisherName ?? '',
        editionPlace: b.edition?.placeOfPublication ?? '',
        editionDate: b.edition?.date ?? '',
        authors: (b.authors ?? []).map(toAuthorForm),
      };
    }
    return {
      title: '',
      isbn: '',
      issn: '',
      publicationDate: '',
      abstract: '',
      keywords: '',
      subject: '',
      dewey: '',
      genre: '',
      mediaType: 'printedText' as MediaType,
      audienceType: '',
      lang: '',
      editionPublisher: '',
      editionPlace: '',
      editionDate: '',
      authors: [] as AuthorFormRow[],
    };
  });

  const [linkedCollections, setLinkedCollections] = useState<LinkedEntry[]>(() =>
    mode === 'edit' && initialBiblio ? initialCollections(initialBiblio) : [],
  );
  const [linkedSeries, setLinkedSeries] = useState<LinkedEntry[]>(() =>
    mode === 'edit' && initialBiblio ? initialSeries(initialBiblio) : [],
  );

  const [z3950Servers, setZ3950Servers] = useState<Z3950Server[]>([]);
  const [z3950SelectedServerId, setZ3950SelectedServerId] = useState<string | null>(null);
  const [z3950ServerMenuOpen, setZ3950ServerMenuOpen] = useState(false);
  const z3950MenuRef = useRef<HTMLDivElement>(null);
  const [isSearchingZ3950, setIsSearchingZ3950] = useState(false);
  const [z3950Message, setZ3950Message] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );
  /** Fields of the Z39.50 record in the form that deserve a check ("à vérifier"). */
  const [z3950Warnings, setZ3950Warnings] = useState<FieldWarning[]>([]);
  const [z3950PickWarnings, setZ3950PickWarnings] = useState<Record<string, FieldWarning[]>>({});
  /** Server rejection of one field, shown next to it until the user edits it. */
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const clearFieldError = (field: string) => {
    setSubmitError(null);
    setFieldErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field)));
  };
  /** Editing a field settles its Z39.50 "à vérifier" remark. */
  const settleWarnings = (field: string) => {
    setZ3950Warnings((prev) => prev.filter((w) => w.field !== field));
  };

  const [z3950PickList, setZ3950PickList] = useState<Biblio[] | null>(null);
  const [z3950PickPage, setZ3950PickPage] = useState(0);

  const formDataRef = useRef(formData);
  const linkedCollectionsRef = useRef(linkedCollections);
  const linkedSeriesRef = useRef(linkedSeries);
  useEffect(() => {
    formDataRef.current = formData;
    linkedCollectionsRef.current = linkedCollections;
    linkedSeriesRef.current = linkedSeries;
  }, [formData, linkedCollections, linkedSeries]);

  useEffect(() => {
    onCatalogDraftChange?.({
      dewey: formData.dewey,
      genre: formData.genre,
      authors: formData.authors,
      mediaType: formData.mediaType,
      publicationDate: formData.publicationDate,
    });
  }, [
    formData.dewey,
    formData.genre,
    formData.authors,
    formData.mediaType,
    formData.publicationDate,
    onCatalogDraftChange,
  ]);

  useEffect(() => {
    const fetchServers = async () => {
      try {
        const servers = await api.getZ3950Servers();
        setZ3950Servers(servers.filter((s) => s.isActive));
      } catch {
        /* ignore */
      }
    };
    fetchServers();
  }, []);

  if (z3950Servers.length === 0) {
    if (z3950SelectedServerId !== null) setZ3950SelectedServerId(null);
  } else if (!z3950SelectedServerId || !z3950Servers.some((s) => s.id === z3950SelectedServerId)) {
    setZ3950SelectedServerId(z3950Servers[0].id);
  }

  useEffect(() => {
    if (!z3950ServerMenuOpen) return;
    const close = (e: MouseEvent) => {
      if (z3950MenuRef.current && !z3950MenuRef.current.contains(e.target as Node)) {
        setZ3950ServerMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [z3950ServerMenuOpen]);

  const searchCollections = useCallback(async (q: string) => {
    const res = await api.getCollections({ name: q, perPage: 10 });
    return res.items.map((c) => ({ id: c.id ?? '', name: c.name ?? '' }));
  }, []);

  const searchSeries = useCallback(async (q: string) => {
    const res = await api.getSeries({ name: q, perPage: 10 });
    return res.items.map((s) => ({ id: s.id ?? '', name: s.name ?? '' }));
  }, []);

  const MEDIA_TYPES: MediaTypeOption[] = [
    { value: 'unknown', label: t('items.mediaType.unknown') },
    { value: 'printedText', label: t('items.mediaType.printedText') },
    { value: 'comics', label: t('items.mediaType.comics') },
    { value: 'periodic', label: t('items.mediaType.periodic') },
    { value: 'video', label: t('items.mediaType.video') },
    { value: 'videoTape', label: t('items.mediaType.videoTape') },
    { value: 'videoDvd', label: t('items.mediaType.videoDvd') },
    { value: 'audio', label: t('items.mediaType.audio') },
    { value: 'audioMusic', label: t('items.mediaType.audioMusic') },
    { value: 'audioMusicTape', label: t('items.mediaType.audioMusicTape') },
    { value: 'audioMusicCd', label: t('items.mediaType.audioMusicCd') },
    { value: 'audioNonMusic', label: t('items.mediaType.audioNonMusic') },
    { value: 'cdRom', label: t('items.mediaType.cdRom') },
    { value: 'images', label: t('items.mediaType.images') },
    { value: 'multimedia', label: t('items.mediaType.multimedia') },
  ];

  const updateAuthor = (index: number, field: keyof AuthorFormRow, value: string) => {
    const arr = [...formData.authors];
    arr[index] = { ...arr[index], [field]: value };
    setFormData({ ...formData, authors: arr });
    settleWarnings('authors');
  };
  const addAuthor = () => {
    setFormData({
      ...formData,
      authors: [...formData.authors, { id: '', lastname: '', firstname: '', function: '', responsibility: '' }],
    });
    settleWarnings('authors');
  };
  const removeAuthor = (index: number) => {
    setFormData({ ...formData, authors: formData.authors.filter((_, i) => i !== index) });
    settleWarnings('authors');
  };

  const buildLinkedPayload = () => {
    const series = linkedSeries
      .filter((s) => s.name.trim())
      .map((s) => ({
        id: s.id || null,
        name: s.name.trim() || undefined,
        volumeNumber: s.volumeNumber ? parseInt(s.volumeNumber, 10) : undefined,
      }));
    const collections = linkedCollections
      .filter((c) => c.name.trim())
      .map((c) => ({
        id: c.id || null,
        name: c.name.trim() || undefined,
        volumeNumber: c.volumeNumber ? parseInt(c.volumeNumber, 10) : undefined,
      }));
    return { series, collections };
  };

  const buildCreatePayload = (): CreateBiblioPayload => {
    const authorsPayload: Author[] = formData.authors.map((a) => ({
      id: a.id,
      lastname: a.lastname || undefined,
      firstname: a.firstname || undefined,
      function: a.function || undefined,
      responsibility: (a.responsibility as AuthorResponsibility) || undefined,
    }));
    const { series, collections } = buildLinkedPayload();
    return {
      title: formData.title,
      isbn: formData.isbn || undefined,
      issn: formData.issn || undefined,
      mediaType: formData.mediaType,
      publicationDate: formData.publicationDate || undefined,
      abstract: formData.abstract || undefined,
      keywords: formData.keywords || undefined,
      subject: formData.subject || undefined,
      dewey: formData.dewey || undefined,
      genre: formData.genre || undefined,
      audienceType: formData.audienceType || undefined,
      lang: formData.lang || undefined,
      edition:
        formData.editionPublisher || formData.editionPlace || formData.editionDate
          ? {
              id: null,
              publisherName: formData.editionPublisher || undefined,
              placeOfPublication: formData.editionPlace || undefined,
              date: formData.editionDate || undefined,
            }
          : undefined,
      authors: authorsPayload,
      series: series as Serie[],
      collections: collections as Collection[],
    };
  };

  const applyZ3950Record = useCallback(
    (item: Biblio, warnings: FieldWarning[]) => {
      const prevForm = formDataRef.current;
      const prevColl = linkedCollectionsRef.current;
      const prevSer = linkedSeriesRef.current;
      const nextForm = applyZ3950BiblioToForm(item, prevForm);
      const nextColl = linkedCollectionsAfterZ3950(item, prevColl);
      const nextSer = linkedSeriesAfterZ3950(item, prevSer);

      setFormData(nextForm);
      if (item.series && item.series.length > 0) {
        setLinkedSeries(nextSer);
      }
      const firstColl = item.collections?.[0] ?? item.collection;
      if (firstColl) {
        setLinkedCollections(nextColl);
      }
      setZ3950PickList(null);
      setZ3950PickPage(0);
      setZ3950Warnings(warnings);
      setFieldErrors({});
      setSubmitError(null);
      const fieldsToCheck = new Set(warnings.map((w) => w.field)).size;
      const found = t('z3950.dataFound');
      setZ3950Message({
        type: 'success',
        text:
          fieldsToCheck > 0
            ? t('z3950.dataFoundWithChecks', { count: fieldsToCheck, message: found })
            : found,
      });
      requestAnimationFrame(() => {
        formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    },
    [t],
  );

  const handleZ3950Search = async () => {
    const isbnTrim = formData.isbn.trim();
    const titleTrim = formData.title.trim();
    const isbnQuery = stripIsbnForZ3950Query(isbnTrim);

    // An ISBN with a wrong check digit is never searched: it would match the wrong book or nothing.
    const searchByIsbn = isbnTrim !== '' && isReliableIsbn(isbnTrim) && isbnQuery !== '';
    if (isbnTrim !== '' && !searchByIsbn) {
      if (!titleTrim) {
        const state = isbnCheckState(isbnTrim);
        setZ3950Message({
          type: 'error',
          text: t(state === 'badCheckDigit' ? 'items.z3950UnreliableIsbn' : 'items.z3950InvalidIsbn'),
        });
        return;
      }
    } else if (isbnTrim === '' && !titleTrim) {
      setZ3950Message({ type: 'error', text: t('items.z3950NeedIsbnOrTitle') });
      return;
    }

    const serverId = z3950SelectedServerId ?? z3950Servers[0]?.id;
    if (!serverId) {
      return;
    }
    setIsSearchingZ3950(true);
    setZ3950Message(null);
    setZ3950PickList(null);
    setZ3950PickPage(0);
    setZ3950PickWarnings({});
    try {
      const response = await api.searchZ3950(
        searchByIsbn ? { isbn: isbnQuery, serverId } : { title: titleTrim, serverId },
      );
      const warningsById = response.fieldWarnings ?? {};
      setZ3950PickWarnings(warningsById);
      const list = response.biblios ?? [];
      if (list.length === 0) {
        setZ3950Message({ type: 'error', text: t('z3950.noResults') });
        return;
      }
      if (list.length === 1) {
        applyZ3950Record(list[0], warningsById[String(list[0].id)] ?? []);
      } else {
        setZ3950PickList(list);
        setZ3950PickPage(0);
      }
    } catch {
      setZ3950Message({ type: 'error', text: t('z3950.searchError') });
    } finally {
      setIsSearchingZ3950(false);
    }
  };

  const z3950CanSearch = formData.isbn.trim() !== '' || formData.title.trim() !== '';
  const z3950AutocompleteDisabled = isSearchingZ3950 || !z3950CanSearch;

  if (z3950AutocompleteDisabled && z3950ServerMenuOpen) {
    setZ3950ServerMenuOpen(false);
  }

  const z3950PickTotalPages =
    z3950PickList && z3950PickList.length > 1
      ? Math.max(1, Math.ceil(z3950PickList.length / Z3950_PICK_PAGE_SIZE))
      : 0;
  const z3950PickPageSlice = useMemo(() => {
    if (!z3950PickList || z3950PickList.length <= 1) return [];
    const tp = Math.max(1, Math.ceil(z3950PickList.length / Z3950_PICK_PAGE_SIZE));
    const safe = Math.min(z3950PickPage, tp - 1);
    const start = safe * Z3950_PICK_PAGE_SIZE;
    return z3950PickList.slice(start, start + Z3950_PICK_PAGE_SIZE);
  }, [z3950PickList, z3950PickPage]);

  const z3950AutocompleteButtonText = useMemo(() => {
    const s = z3950Servers.find((x) => x.id === z3950SelectedServerId) ?? z3950Servers[0];
    const serverName = s == null ? '—' : s.name?.trim() || s.address?.trim() || '—';
    return t('z3950.autocompleteWithSearch', { serverName });
  }, [t, z3950Servers, z3950SelectedServerId]);

  /** A rejected field gets its message next to it; any other failure goes to a banner. */
  const showSubmitError = (error: unknown) => {
    const onField = apiFieldError(error, t);
    if (onField) {
      setFieldErrors({ [onField.field]: onField.message });
    } else {
      setSubmitError(getApiErrorMessage(error, t));
    }
    // The error summary at the top takes focus, with links to the refused fields.
    requestAnimationFrame(() => {
      errorSummaryRef.current?.focus();
      errorSummaryRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.title.trim() === '') return;
    setFieldErrors({});
    setSubmitError(null);

    if (mode === 'create') {
      try {
        await onSubmitCreate?.(buildCreatePayload());
      } catch (error) {
        showSubmitError(error);
      }
      return;
    }

    if (mode === 'edit' && initialBiblio?.id != null && onSubmitEdit) {
      const authorsPayload: Author[] = formData.authors.map((a) => ({
        id: a.id,
        lastname: a.lastname || undefined,
        firstname: a.firstname || undefined,
        function: a.function || undefined,
        responsibility: (a.responsibility as AuthorResponsibility) || undefined,
      }));
      const { series, collections } = buildLinkedPayload();
      const updateData: Partial<Biblio> = {
        title: formData.title || undefined,
        isbn: formData.isbn || undefined,
        issn: formData.issn || undefined,
        publicationDate: formData.publicationDate || undefined,
        abstract: formData.abstract || undefined,
        keywords: formData.keywords || undefined,
        subject: formData.subject || undefined,
        dewey: formData.dewey || undefined,
        genre: formData.genre || undefined,
        mediaType: formData.mediaType,
        audienceType: formData.audienceType || undefined,
        lang: formData.lang || undefined,
        edition: {
          id: initialBiblio.edition?.id ?? null,
          publisherName: formData.editionPublisher || undefined,
          placeOfPublication: formData.editionPlace || undefined,
          date: formData.editionDate || undefined,
        },
        authors: authorsPayload,
        series,
        collections,
      };
      onLoadingChange?.(true);
      try {
        await onSubmitEdit(updateData);
      } catch (error) {
        showSubmitError(error);
      } finally {
        onLoadingChange?.(false);
      }
    }
  };

  return (
    <form id={formId} ref={formTopRef} onSubmit={handleSubmit} className="space-y-3">
      <ErrorSummary
        errors={fieldErrors}
        general={submitError}
        formId={formId}
        summaryRef={errorSummaryRef}
      />
      <FieldWarningsPanel warnings={z3950Warnings} formId={formId} />
      <section className={BIBLIO_FORM_SECTION}>
        <h3 className={BIBLIO_SECTION_TITLE}>{t('items.identification')}</h3>
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)] gap-2.5">
          <Input
            label={t('items.isbnEanLabel')}
            hint={t('items.isbnEanHelp')}
            value={formData.isbn}
            id={fieldAnchorId(formId, 'isbn')}
            error={fieldErrors.isbn}
            warning={
              warningsForField(z3950Warnings, 'isbn').length > 0 ? (
                <FieldWarningInline warnings={z3950Warnings} field="isbn" />
              ) : isbnCheckState(formData.isbn) === 'badCheckDigit' ? (
                `${t('fieldWarnings.toCheck')} : ${t('items.isbnCheckDigitHint')}`
              ) : undefined
            }
            onChange={(e) => {
              setFormData({ ...formData, isbn: e.target.value });
              setZ3950Message(null);
              setZ3950PickList(null);
              clearFieldError('isbn');
              settleWarnings('isbn');
            }}
            onBlur={() => {
              const raw = formData.isbn.trim();
              if (!raw) return;
              const f = formatIsbnDisplay(raw);
              if (f) setFormData((prev) => (prev.isbn === f ? prev : { ...prev, isbn: f }));
            }}
            className="font-mono"
            placeholder={t('z3950.isbnPlaceholder')}
          />
          <Input
            label={t('items.issn')}
            value={formData.issn}
            error={fieldErrors.issn}
            onChange={(e) => {
              setFormData({ ...formData, issn: e.target.value });
              clearFieldError('issn');
            }}
            onBlur={() => {
              const raw = formData.issn.trim();
              if (!raw) return;
              const f = formatIsbnDisplay(raw);
              if (f) setFormData((prev) => (prev.issn === f ? prev : { ...prev, issn: f }));
            }}
            className="font-mono"
            placeholder={t('items.issnPlaceholder')}
          />
          <Input
            label={t('items.titleField')}
            wrapperClassName="w-full min-w-0 lg:col-span-2"
            id={fieldAnchorId(formId, 'title')}
            value={formData.title}
            error={fieldErrors.title}
            warning={<FieldWarningInline warnings={z3950Warnings} field="title" />}
            onChange={(e) => {
              setFormData({ ...formData, title: e.target.value });
              setZ3950Message(null);
              setZ3950PickList(null);
              clearFieldError('title');
              settleWarnings('title');
            }}
            required
          />
        </div>

        {z3950Servers.length > 0 && (
          <>
            {z3950Servers.length === 1 ? (
              <Button
                type="button"
                variant="primary"
                onClick={handleZ3950Search}
                disabled={z3950AutocompleteDisabled}
                leftIcon={
                  isSearchingZ3950 ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Globe className="h-4 w-4" />
                  )
                }
                title={z3950AutocompleteButtonText}
              >
                {z3950AutocompleteButtonText}
              </Button>
            ) : (
              <div className="relative inline-flex items-stretch rounded-lg shadow-sm" ref={z3950MenuRef}>
                <Button
                  type="button"
                  variant="primary"
                  className="rounded-r-none border-r border-amber-500/30 h-auto"
                  onClick={handleZ3950Search}
                  disabled={z3950AutocompleteDisabled}
                  leftIcon={
                    isSearchingZ3950 ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Globe className="h-4 w-4" />
                    )
                  }
                  title={z3950AutocompleteButtonText}
                >
                  {z3950AutocompleteButtonText}
                </Button>
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center justify-center self-stretch px-2.5 rounded-r-lg bg-amber-600 text-white hover:bg-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 dark:bg-amber-600 dark:hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-amber-600 dark:disabled:hover:bg-amber-600 border-l border-amber-500/40"
                  aria-expanded={z3950ServerMenuOpen}
                  aria-haspopup="listbox"
                  aria-label={t('z3950.selectServerForAutocomplete')}
                  disabled={z3950AutocompleteDisabled}
                  onClick={() => setZ3950ServerMenuOpen((o) => !o)}
                >
                  <ChevronDown className="h-4 w-4 shrink-0" />
                </button>
                {z3950ServerMenuOpen && (
                  <ul
                    role="listbox"
                    className="absolute left-0 top-full z-30 mt-1 min-w-full rounded-lg border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-600 dark:bg-gray-800"
                  >
                    {z3950Servers.map((s) => (
                      <li key={s.id} role="presentation">
                        <button
                          type="button"
                          role="option"
                          aria-selected={s.id === z3950SelectedServerId}
                          className={`w-full px-3 py-2 text-left text-sm text-gray-900 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-700 ${
                            s.id === z3950SelectedServerId
                              ? 'bg-amber-50 dark:bg-amber-900/20 font-medium'
                              : ''
                          }`}
                          onClick={() => {
                            setZ3950SelectedServerId(s.id);
                            setZ3950ServerMenuOpen(false);
                          }}
                        >
                          {s.name?.trim() || s.address}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {z3950PickList && z3950PickList.length > 1 && (
              <div className="mt-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-950/40 p-3 space-y-3 shadow-inner">
                <p className="text-xs font-medium text-gray-700 dark:text-gray-300">
                  {t('items.z3950PickFromList', { count: z3950PickList.length })}
                </p>
                <ul className="space-y-1.5">
                  {z3950PickPageSlice.map((b, idx) => (
                    <li
                      key={`${z3950PickPage * Z3950_PICK_PAGE_SIZE + idx}-${b.title ?? ''}-${b.isbn ?? ''}`}
                      className="flex flex-wrap items-center gap-2 sm:flex-nowrap rounded-md border border-gray-200/90 dark:border-gray-600/90 px-3 py-2.5 shadow-sm odd:bg-gray-50/95 even:bg-white dark:odd:bg-gray-800/45 dark:even:bg-gray-800/70 hover:border-amber-300/70 hover:bg-amber-50/80 dark:hover:border-amber-700/50 dark:hover:bg-amber-950/25 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-gray-800 dark:text-gray-100 truncate">
                          <span className="font-medium">{b.title?.trim() || '—'}</span>
                          <span className="text-gray-400 dark:text-gray-500"> · </span>
                          <span className="font-mono text-xs">
                            {formatIsbnDisplay(b.isbn || '') || '—'}
                          </span>
                          <span className="text-gray-400 dark:text-gray-500"> · </span>
                          <span>{primaryAuthorLine(b)}</span>
                        </p>
                        <PickWarningsLine warnings={z3950PickWarnings[String(b.id)]} />
                      </div>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        className="flex-shrink-0 shadow-sm"
                        leftIcon={<Import className="h-4 w-4" aria-hidden />}
                        onClick={() => applyZ3950Record(b, z3950PickWarnings[String(b.id)] ?? [])}
                      >
                        {t('items.z3950Choose')}
                      </Button>
                    </li>
                  ))}
                </ul>
                {z3950PickTotalPages > 1 && (
                  <div className="flex items-center justify-between gap-2 pt-3 mt-1 border-t border-gray-200/80 dark:border-gray-600">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setZ3950PickPage((p) => Math.max(0, p - 1))}
                      disabled={z3950PickPage <= 0}
                      leftIcon={<ChevronLeft className="h-4 w-4" />}
                    >
                      {t('common.previous')}
                    </Button>
                    <span className="text-xs text-gray-600 dark:text-gray-400 tabular-nums">
                      {t('items.z3950PageOf', {
                        current: Math.min(z3950PickPage + 1, z3950PickTotalPages),
                        total: z3950PickTotalPages,
                      })}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        setZ3950PickPage((p) => Math.min(z3950PickTotalPages - 1, p + 1))
                      }
                      disabled={z3950PickPage >= z3950PickTotalPages - 1}
                      rightIcon={<ChevronRight className="h-4 w-4" />}
                    >
                      {t('common.next')}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {z3950Message && (
          <div
            role={z3950Message.type === "success" ? "status" : "alert"}
            className={`flex items-center gap-2 p-3 rounded-lg text-sm ${
              z3950Message.type === 'success'
                ? 'bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 text-green-700 dark:text-green-400'
                : 'bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400'
            }`}
          >
            {z3950Message.type === 'success' ? (
              <CheckCircle className="h-4 w-4 flex-shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
            )}
            <span>{z3950Message.text}</span>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <div className="space-y-3 min-w-0">
          <section
            className={BIBLIO_FORM_SECTION}
            id={fieldAnchorId(formId, 'authors')}
            tabIndex={-1}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className={BIBLIO_SECTION_TITLE}>{t('items.authors')}</h3>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={addAuthor}
                leftIcon={<Plus className="h-3 w-3" />}
              >
                {t('common.add')}
              </Button>
            </div>
            {formData.authors.length === 0 ? (
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('items.notSpecified')}</p>
            ) : (
              formData.authors.map((author, index) => (
                <div
                  key={index}
                  className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end p-2 rounded-lg bg-white/80 dark:bg-gray-900/50 border border-gray-200/80 dark:border-gray-600/50"
                >
                  <Input
                    placeholder={t('items.authorLastname')}
                    value={author.lastname}
                    onChange={(e) => updateAuthor(index, 'lastname', e.target.value)}
                  />
                  <Input
                    placeholder={t('items.authorFirstname')}
                    value={author.firstname}
                    onChange={(e) => updateAuthor(index, 'firstname', e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => removeAuthor(index)}
                    className="shrink-0 p-2 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-500 justify-self-end max-sm:order-last"
                    title={t('common.delete')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:col-span-2">
                    <select
                      value={author.function}
                      onChange={(e) => updateAuthor(index, 'function', e.target.value)}
                      className={BIBLIO_FORM_SELECT}
                      aria-label={t('items.authorFunction')}
                    >
                      <option value="">{t('items.authorFunctionUnspecified')}</option>
                      {FUNCTION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {t(opt.labelKey)}
                        </option>
                      ))}
                    </select>
                    <select
                      value={author.responsibility}
                      onChange={(e) => updateAuthor(index, 'responsibility', e.target.value)}
                      className={BIBLIO_FORM_SELECT}
                      aria-label={t('items.authorResponsibility')}
                    >
                      <option value="">{t('items.authorResponsibilityUnspecified')}</option>
                      {RESPONSIBILITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {t(opt.labelKey)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))
            )}
            <FieldWarningNote
              id={`${fieldAnchorId(formId, 'authors')}-warning`}
              text={inlineFieldWarning(z3950Warnings, 'authors', t)}
            />
          </section>

          <section className={BIBLIO_FORM_SECTION}>
            <h3 className={BIBLIO_SECTION_TITLE}>{t('items.editionInfo')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <Input
                label={t('items.publisher')}
                value={formData.editionPublisher}
                onChange={(e) => setFormData({ ...formData, editionPublisher: e.target.value })}
              />
              <Input
                label={t('items.publicationPlace')}
                value={formData.editionPlace}
                onChange={(e) => setFormData({ ...formData, editionPlace: e.target.value })}
              />
              <Input
                label={t('items.editionDate')}
                value={formData.editionDate}
                onChange={(e) => setFormData({ ...formData, editionDate: e.target.value })}
              />
            </div>
          </section>
        </div>

        <div className="space-y-3 min-w-0">
          <section className={BIBLIO_FORM_SECTION}>
            <h3 className={BIBLIO_SECTION_TITLE}>{t('items.formSectionTypeAndPublication')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className={formLabelClass()}>{t('items.mediaTypeLabel')}</label>
                <select
                  value={formData.mediaType}
                  onChange={(e) =>
                    setFormData({ ...formData, mediaType: e.target.value as MediaType })
                  }
                  className={BIBLIO_FORM_SELECT}
                >
                  {MEDIA_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label={t('items.publicationDate')}
                id={fieldAnchorId(formId, 'publicationDate')}
                value={formData.publicationDate}
                error={fieldErrors.publicationDate}
                warning={<FieldWarningInline warnings={z3950Warnings} field="publicationDate" />}
                onChange={(e) => {
                  setFormData({ ...formData, publicationDate: e.target.value });
                  clearFieldError('publicationDate');
                  settleWarnings('publicationDate');
                }}
                placeholder="YYYY"
              />
              <div>
                <label className={formLabelClass()} htmlFor={fieldAnchorId(formId, 'lang')}>
                  {t('items.language')}
                </label>
                <select
                  id={fieldAnchorId(formId, 'lang')}
                  aria-describedby={
                    warningsForField(z3950Warnings, 'lang').length > 0
                      ? `${fieldAnchorId(formId, 'lang')}-warning`
                      : undefined
                  }
                  value={formData.lang}
                  onChange={(e) => {
                    setFormData({ ...formData, lang: e.target.value });
                    settleWarnings('lang');
                  }}
                  className={BIBLIO_FORM_SELECT}
                >
                  <option value="">{t('items.notSpecified')}</option>
                  {LANG_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.labelKey)}
                    </option>
                  ))}
                </select>
                <FieldWarningNote
                  id={`${fieldAnchorId(formId, 'lang')}-warning`}
                  text={inlineFieldWarning(z3950Warnings, 'lang', t)}
                />
              </div>
              <div>
                <label className={formLabelClass()}>{t('items.publicType')}</label>
                <select
                  value={formData.audienceType}
                  onChange={(e) => setFormData({ ...formData, audienceType: e.target.value })}
                  className={BIBLIO_FORM_SELECT}
                >
                  <option value="">{t('items.notSpecified')}</option>
                  {PUBLIC_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.labelKey)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section className={BIBLIO_FORM_SECTION}>
            <h3 className={BIBLIO_SECTION_TITLE}>{t('items.formSectionAbstractAndIndexing')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input
                label={t('items.dewey')}
                value={formData.dewey}
                onChange={(e) => setFormData({ ...formData, dewey: e.target.value })}
                placeholder={t('items.deweyPlaceholder')}
                className="font-mono"
              />
              <div>
                <label className={formLabelClass()}>{t('items.genre')}</label>
                <select
                  value={formData.genre}
                  onChange={(e) => setFormData({ ...formData, genre: e.target.value })}
                  className={BIBLIO_FORM_SELECT}
                >
                  <option value="">{t('items.notSpecified')}</option>
                  {genreOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label={t('items.subject')}
                value={formData.subject}
                onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
              />
              <Input
                label={t('items.keywords')}
                value={formData.keywords}
                onChange={(e) => setFormData({ ...formData, keywords: e.target.value })}
                placeholder={t('items.keywordsHint')}
              />
            </div>
            <div>
              <label className={formLabelClass()}>{t('items.abstract')}</label>
              <textarea
                value={formData.abstract}
                onChange={(e) => setFormData({ ...formData, abstract: e.target.value })}
                rows={3}
                className={formTextareaClass({ className: 'min-h-[4.5rem]' })}
              />
            </div>
          </section>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <section
          className={BIBLIO_FORM_SECTION}
          id={fieldAnchorId(formId, 'collection')}
          tabIndex={-1}
        >
          <h3 className={BIBLIO_SECTION_TITLE}>{t('items.collection')}</h3>
          <EntityLinker
            label={t('items.collection')}
            addLabel={t('catalog.searchOrCreateCollection')}
            entries={linkedCollections}
            onChange={(entries) => {
              setLinkedCollections(entries);
              settleWarnings('collections');
            }}
            onSearch={searchCollections}
            volumeLabel={t('catalog.volumeNumber')}
            hideLabel
          />
          <FieldWarningNote
            id={`${fieldAnchorId(formId, 'collections')}-warning`}
            text={inlineFieldWarning(z3950Warnings, 'collections', t)}
          />
        </section>
        <section
          className={BIBLIO_FORM_SECTION}
          id={fieldAnchorId(formId, 'series')}
          tabIndex={-1}
        >
          <h3 className={BIBLIO_SECTION_TITLE}>{t('items.series')}</h3>
          <EntityLinker
            label={t('items.series')}
            addLabel={t('catalog.searchOrCreateSerie')}
            entries={linkedSeries}
            onChange={(entries) => {
              setLinkedSeries(entries);
              settleWarnings('series');
            }}
            onSearch={searchSeries}
            volumeLabel={t('catalog.volumeNumber')}
            hideLabel
          />
          <FieldWarningNote
            id={`${fieldAnchorId(formId, 'series')}-warning`}
            text={inlineFieldWarning(z3950Warnings, 'series', t)}
          />
        </section>
      </div>
    </form>
  );
}
