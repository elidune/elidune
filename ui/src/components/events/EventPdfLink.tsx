import { FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '@/services/api';
import type { Event } from '@/types';

/** Download link for the original PDF kept with an event; renders nothing without one. */
export default function EventPdfLink({
  event,
}: {
  event: Pick<Event, 'id' | 'attachmentPdfFilename'>;
}) {
  const { t } = useTranslation();
  if (!event.attachmentPdfFilename) return null;
  return (
    <a
      href={api.getEventPdfUrl(event.id)}
      download={event.attachmentPdfFilename}
      rel="noopener"
      className="inline-flex items-center gap-2 font-medium text-amber-600 hover:underline dark:text-amber-400"
    >
      <FileText className="h-4 w-4 shrink-0" aria-hidden />
      {t('events.attachmentPdfDownload', { fileName: event.attachmentPdfFilename })}
    </a>
  );
}
