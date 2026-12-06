import { useState, useEffect, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Input } from '@/components/common';
import EventAudienceFields from '@/components/events/EventAudienceFields';
import { EVENT_TYPES } from '@/components/events/eventDisplayConstants';
import api from '@/services/api';
import type { Event, CreateEvent, UpdateEvent } from '@/types';
import { usePublicTypesQuery } from '@/hooks/usePublicTypesQuery';
import {
  eventAudienceErrorKey,
  eventSaveErrorMessage,
  resolveEventAudiences,
} from '@/utils/eventPublicType';
import { localizedPublicTypeLabel } from '@/utils/publicTypeDisplay';
import { CHILD_PUBLIC_TYPE_NAME } from '@/utils/legalGuardian';
import {
  EVENT_ATTACHMENT_ACCEPT,
  MAX_ALT_TEXT_CHARS,
  MAX_EVENT_ATTACHMENT_BYTES,
  altTextProblem,
  base64ToDataUrl,
  buildAttachmentInput,
  classifyAttachment,
  isImageMime,
  pngFileName,
  type AttachmentClassification,
} from '@/utils/eventAttachment';
import { renderPdfFirstPage } from '@/utils/pdfPreview';
import {
  formChoiceControlClass,
  formControlClass,
  formTextareaClass,
  formLabelClass,
  formChoiceLabelClass,
} from '@/utils/formControl';

export interface EventFormProps {
  formId: string;
  initialValues?: Event;
  onLoadingChange: (loading: boolean) => void;
  onSuccess: () => void;
}

/** File chosen in the form. A PDF is held as its rendered first page plus the original bytes. */
interface AttachmentSelection {
  fileName: string;
  imageBytes: Uint8Array;
  imageMime: string;
  pdf?: { fileName: string; bytes: Uint8Array };
}

const REFUSAL_KEYS: Record<
  Extract<AttachmentClassification, { ok: false }>['reason'],
  string
> = {
  unsupported: 'events.attachmentUnsupported',
  too_large: 'events.attachmentTooLarge',
  empty: 'events.attachmentEmpty',
};

export default function EventForm({
  formId,
  initialValues,
  onLoadingChange,
  onSuccess,
}: EventFormProps) {
  const { t } = useTranslation();
  const { data: publicTypes = [] } = usePublicTypesQuery();
  const isEdit = !!initialValues;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [formData, setFormData] = useState({
    name: initialValues?.name ?? '',
    eventDate: initialValues?.eventDate ?? '',
    eventType: initialValues?.eventType != null ? String(initialValues.eventType) : '0',
    startTime: initialValues?.startTime ?? '',
    endTime: initialValues?.endTime ?? '',
    description: initialValues?.description ?? '',
    partnerName: initialValues?.partnerName ?? '',
    schoolName: initialValues?.schoolName ?? '',
    className: initialValues?.className ?? '',
    attendeesCount:
      initialValues?.attendeesCount != null ? String(initialValues.attendeesCount) : '',
    studentsCount:
      initialValues?.studentsCount != null ? String(initialValues.studentsCount) : '',
    allAudiences: initialValues?.allAudiences === true,
    publicTypes: initialValues?.allAudiences ? [] : [...(initialValues?.publicTypes ?? [])],
    notes: initialValues?.notes ?? '',
  });
  const [audienceError, setAudienceError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [attachment, setAttachment] = useState<AttachmentSelection | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const [altText, setAltText] = useState(initialValues?.attachmentAltText ?? '');
  const [altTextError, setAltTextError] = useState<string | null>(null);
  const [removeAttachment, setRemoveAttachment] = useState(false);
  const selectionSeq = useRef(0);

  const { data: fullEvent } = useQuery({
    queryKey: ['event-edit', initialValues?.id],
    queryFn: () => api.getEvent(initialValues!.id),
    enabled: isEdit && !!initialValues?.id,
    staleTime: 5 * 60 * 1000,
  });

  const attachmentSource = fullEvent ?? initialValues;
  const storedMime = attachmentSource?.attachmentMimeType ?? '';
  const storedIsImage = isImageMime(storedMime);
  const storedHasPdf = !!attachmentSource?.attachmentPdfFilename;

  const attachmentPreviewUrl = useMemo(
    () =>
      attachment
        ? URL.createObjectURL(
            new Blob([attachment.imageBytes as BlobPart], { type: attachment.imageMime }),
          )
        : null,
    [attachment],
  );

  useEffect(() => {
    return () => {
      if (attachmentPreviewUrl) URL.revokeObjectURL(attachmentPreviewUrl);
    };
  }, [attachmentPreviewUrl]);

  const hasImage = !removeAttachment && (attachment !== null || storedIsImage);
  const imageFromPdf = attachment ? attachment.pdf !== undefined : storedHasPdf;

  const setConversion = (active: boolean) => {
    setConverting(active);
    onLoadingChange(active);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    const seq = ++selectionSeq.current;
    const isCurrent = () => seq === selectionSeq.current;
    setAttachmentError(null);
    setAltTextError(null);
    setRemoveAttachment(false);
    setConversion(false);
    if (!file) {
      setAttachment(null);
      return;
    }
    const refuse = (message: string) => {
      if (!isCurrent()) return;
      setAttachment(null);
      setAttachmentError(message);
      input.value = '';
    };
    const fileName = file.name;
    // The stored alt text described the previous file: drop it unless the user edited it.
    if (altText === (attachmentSource?.attachmentAltText ?? '')) setAltText('');
    if (file.size > MAX_EVENT_ATTACHMENT_BYTES) {
      refuse(t(REFUSAL_KEYS.too_large, { fileName }));
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const verdict = classifyAttachment(bytes);
    if (!verdict.ok) {
      refuse(t(REFUSAL_KEYS[verdict.reason], { fileName }));
      return;
    }
    if (verdict.kind !== 'pdf') {
      if (!isCurrent()) return;
      setAttachment({
        fileName,
        imageBytes: bytes,
        imageMime: verdict.kind === 'jpeg' ? 'image/jpeg' : verdict.kind === 'webp' ? 'image/webp' : 'image/png',
      });
      return;
    }
    if (!isCurrent()) return;
    setConversion(true);
    try {
      const png = await renderPdfFirstPage(bytes);
      if (!isCurrent()) return;
      setAttachment({
        fileName: pngFileName(fileName),
        imageBytes: png,
        imageMime: 'image/png',
        pdf: { fileName, bytes },
      });
    } catch {
      refuse(t('events.attachmentPdfRenderFailed', { fileName }));
    } finally {
      if (isCurrent()) setConversion(false);
    }
  };

  const [prevEventId, setPrevEventId] = useState(initialValues?.id);
  if (initialValues?.id !== prevEventId) {
    setPrevEventId(initialValues?.id);
    setAttachment(null);
    setAttachmentError(null);
    setAltText(initialValues?.attachmentAltText ?? '');
    setAltTextError(null);
    setRemoveAttachment(false);
  }

  const attachmentInput = (selection: AttachmentSelection) =>
    buildAttachmentInput({
      fileName: selection.fileName,
      imageBytes: selection.imageBytes,
      pdf: selection.pdf,
      altText,
    });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (converting) return;
    const audience = resolveEventAudiences({
      allAudiences: formData.allAudiences,
      publicTypes: formData.publicTypes,
    });
    if (!audience.ok) {
      setSaveError(null);
      setAudienceError(t(eventAudienceErrorKey(audience.reason)));
      return;
    }
    const altProblem = hasImage ? altTextProblem(imageFromPdf, altText) : null;
    if (altProblem) {
      setSaveError(null);
      setAltTextError(
        t(altProblem === 'required' ? 'events.attachmentAltTextRequired' : 'events.attachmentAltTextTooLong'),
      );
      return;
    }
    setAltTextError(null);
    setAudienceError(null);
    setSaveError(null);
    onLoadingChange(true);
    try {
      const common = {
        name: formData.name || undefined,
        eventDate: formData.eventDate || undefined,
        eventType: formData.eventType !== '' ? Number(formData.eventType) : undefined,
        startTime: formData.startTime || null,
        endTime: formData.endTime || null,
        description: formData.description || null,
        partnerName: formData.partnerName || null,
        schoolName: formData.schoolName || null,
        className: formData.className || null,
        attendeesCount: formData.attendeesCount !== '' ? Number(formData.attendeesCount) : null,
        studentsCount: formData.studentsCount !== '' ? Number(formData.studentsCount) : null,
        allAudiences: audience.payload.allAudiences,
        publicTypes: audience.payload.publicTypes,
        notes: formData.notes || null,
      };

      if (isEdit && initialValues) {
        const u: UpdateEvent = { ...common };
        if (removeAttachment) u.removeAttachment = true;
        else if (attachment) u.attachment = attachmentInput(attachment);
        else if (storedIsImage && altText.trim() !== (attachmentSource?.attachmentAltText ?? '')) {
          u.attachmentAltText = altText;
        }
        await api.updateEvent(initialValues.id, u);
      } else {
        const c: CreateEvent = {
          name: formData.name,
          eventDate: formData.eventDate,
          eventType: common.eventType,
          startTime: common.startTime,
          endTime: common.endTime,
          description: common.description,
          partnerName: common.partnerName,
          schoolName: common.schoolName,
          className: common.className,
          attendeesCount: common.attendeesCount,
          studentsCount: common.studentsCount,
          allAudiences: audience.payload.allAudiences,
          publicTypes: audience.payload.publicTypes,
          notes: common.notes,
        };
        if (attachment) c.attachment = attachmentInput(attachment);
        await api.createEvent(c);
      }
      onSuccess();
    } catch (error) {
      setSaveError(eventSaveErrorMessage(error, t));
    } finally {
      onLoadingChange(false);
    }
  };

  const schoolVisit = formData.eventType === '1';
  const childSelected = formData.publicTypes.includes(CHILD_PUBLIC_TYPE_NAME);
  const guardianNote = formData.allAudiences
    ? t('events.targetPublic.allChildGuardianNote')
    : childSelected
      ? t('events.targetPublic.childGuardianHint')
      : undefined;
  const audienceOptions = publicTypes.map((pt) => ({
    value: pt.name,
    label: localizedPublicTypeLabel(t, pt),
  }));

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      {saveError && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {saveError}
        </p>
      )}
      <h4 className="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
        {t('events.basicInfo')}
      </h4>
      <Input
        label={t('common.name')}
        value={formData.name}
        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
        required={!isEdit}
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Input
          label={t('events.date')}
          type="date"
          value={formData.eventDate}
          onChange={(e) => setFormData({ ...formData, eventDate: e.target.value })}
          required={!isEdit}
        />
        <div>
          <label className={formLabelClass()}>{t('events.type')}</label>
          <select
            value={formData.eventType}
            onChange={(e) => setFormData({ ...formData, eventType: e.target.value })}
            className={formControlClass({ className: 'w-full' })}
          >
            {EVENT_TYPES.map((et) => (
              <option key={et.value} value={String(et.value)}>
                {t(et.labelKey)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Input
          label={t('events.startTime')}
          type="time"
          value={formData.startTime}
          onChange={(e) => setFormData({ ...formData, startTime: e.target.value })}
        />
        <Input
          label={t('events.endTime')}
          type="time"
          value={formData.endTime}
          onChange={(e) => setFormData({ ...formData, endTime: e.target.value })}
        />
      </div>

      <div>
        <label className={formLabelClass()}>{t('common.description')}</label>
        <textarea
          value={formData.description}
          onChange={(e) => setFormData({ ...formData, description: e.target.value })}
          rows={2}
          className={formTextareaClass({ className: 'resize-none' })}
        />
      </div>

      <h4 className="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider pt-2">
        {t('events.audienceInfo')}
      </h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
        <EventAudienceFields
          id={`${formId}-audience`}
          selection={{ allAudiences: formData.allAudiences, publicTypes: formData.publicTypes }}
          options={audienceOptions}
          note={guardianNote}
          error={audienceError ?? undefined}
          onSelectionChange={(next) => {
            setAudienceError(null);
            setSaveError(null);
            setFormData((current) => ({
              ...current,
              allAudiences: next.allAudiences,
              publicTypes: [...next.publicTypes],
            }));
          }}
        />
        <Input
          label={t('events.attendeesCount')}
          type="number"
          min="0"
          value={formData.attendeesCount}
          onChange={(e) => setFormData({ ...formData, attendeesCount: e.target.value })}
        />
      </div>
      <Input
        label={t('events.partnerName')}
        value={formData.partnerName}
        onChange={(e) => setFormData({ ...formData, partnerName: e.target.value })}
      />

      {schoolVisit && (
        <>
          <h4 className="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider pt-2">
            {t('events.schoolInfo')}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label={t('events.schoolName')}
              value={formData.schoolName}
              onChange={(e) => setFormData({ ...formData, schoolName: e.target.value })}
            />
            <Input
              label={t('events.className')}
              value={formData.className}
              onChange={(e) => setFormData({ ...formData, className: e.target.value })}
            />
          </div>
          <Input
            label={t('events.studentsCount')}
            type="number"
            min="0"
            value={formData.studentsCount}
            onChange={(e) => setFormData({ ...formData, studentsCount: e.target.value })}
          />
        </>
      )}

      <div className="space-y-2">
        <label
          htmlFor={`${formId}-attachment`}
          className={formLabelClass({ marginBottom: false })}
        >
          {t('events.flyerOrAttachment')}
        </label>
        <input
          id={`${formId}-attachment`}
          ref={fileInputRef}
          type="file"
          accept={EVENT_ATTACHMENT_ACCEPT}
          aria-describedby={`${formId}-attachment-help`}
          aria-invalid={attachmentError ? true : undefined}
          className={formControlClass({
            autoHeight: true,
            className:
              'w-full cursor-pointer text-sm text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-amber-50 file:px-3 file:py-1 file:text-sm file:font-medium file:text-amber-800 hover:file:bg-amber-100 dark:text-gray-400 dark:file:bg-amber-900/40 dark:file:text-amber-200 dark:hover:file:bg-amber-900/60',
          })}
          onChange={handleFileChange}
        />
        <p id={`${formId}-attachment-help`} className="text-xs text-gray-500 dark:text-gray-400">
          {t('events.attachmentHelp')}
        </p>
        {attachmentError && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {attachmentError}
          </p>
        )}
        {converting && (
          <p role="status" className="text-sm text-gray-600 dark:text-gray-400">
            {t('events.attachmentConverting')}
          </p>
        )}
        {isEdit &&
          (attachmentSource?.attachmentFileName || attachmentSource?.attachmentDataBase64) && (
            <label className={formChoiceLabelClass()}>
              <input
                type="checkbox"
                checked={removeAttachment}
                className={formChoiceControlClass('rounded')}
                onChange={(e) => {
                  setRemoveAttachment(e.target.checked);
                  if (e.target.checked) {
                    selectionSeq.current += 1;
                    setConversion(false);
                    setAttachment(null);
                    setAttachmentError(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }
                }}
              />
              {t('events.removeAttachment')}
            </label>
          )}
        {!removeAttachment && (attachmentPreviewUrl || (storedIsImage && attachmentSource?.attachmentDataBase64 && !attachment)) && (
          <div className="mt-1">
            <img
              src={
                attachmentPreviewUrl ??
                base64ToDataUrl(attachmentSource?.attachmentDataBase64 ?? '', storedMime)
              }
              alt={altText.trim()}
              className="max-h-36 rounded-lg border border-gray-200 dark:border-gray-700 object-contain bg-gray-50 dark:bg-gray-950"
            />
          </div>
        )}
        {!removeAttachment && !attachment && !storedIsImage && attachmentSource?.attachmentFileName && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {attachmentSource.attachmentFileName}
          </p>
        )}
        {!removeAttachment && (attachment?.pdf?.fileName ?? (storedHasPdf ? attachmentSource?.attachmentPdfFilename : null)) && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t('events.attachmentPdfKept', {
              fileName: attachment?.pdf?.fileName ?? attachmentSource?.attachmentPdfFilename,
            })}
          </p>
        )}
        {hasImage && (
          <div>
            <label htmlFor={`${formId}-alt-text`} className={formLabelClass()}>
              {t('events.attachmentAltText')}
              {imageFromPdf && (
                <span className="text-red-600 dark:text-red-400 ml-0.5 font-medium" aria-hidden="true">
                  *
                </span>
              )}
            </label>
            <textarea
              id={`${formId}-alt-text`}
              value={altText}
              onChange={(e) => {
                setAltText(e.target.value);
                setAltTextError(null);
              }}
              rows={2}
              maxLength={MAX_ALT_TEXT_CHARS}
              aria-required={imageFromPdf}
              aria-describedby={`${formId}-alt-text-help`}
              aria-invalid={altTextError ? true : undefined}
              className={formTextareaClass({ className: 'resize-none' })}
            />
            <p id={`${formId}-alt-text-help`} className="text-xs text-gray-500 dark:text-gray-400">
              {t('events.attachmentAltTextHelp')}
            </p>
            {altTextError && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {altTextError}
              </p>
            )}
          </div>
        )}
      </div>

      <div>
        <label className={formLabelClass()}>{t('users.notes')}</label>
        <textarea
          value={formData.notes}
          onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
          rows={2}
          className={formTextareaClass({ className: 'resize-none' })}
        />
      </div>
    </form>
  );
}
