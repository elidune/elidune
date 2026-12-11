import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import Button from './Button';
import MobileFormActionBar from './MobileFormActionBar';

type FormPageHeaderProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Shows a back arrow before the title. */
  onBack?: () => void;
  onCancel: () => void;
  formId: string;
  submitLabel: string;
  isLoading?: boolean;
  /** Sticky container classes (pages differ in bleed / z-index). */
  className: string;
};

/**
 * Sticky title + Cancel / Submit for full-page forms (create / edit).
 * Below lg the buttons move to `MobileFormActionBar`, pinned under the thumb.
 */
export default function FormPageHeader({
  title,
  subtitle,
  onBack,
  onCancel,
  formId,
  submitLabel,
  isLoading = false,
  className,
}: FormPageHeaderProps) {
  const { t } = useTranslation();
  return (
    <>
      <div className={className}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="p-2 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-800 shrink-0"
                aria-label={t('common.back')}
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            ) : null}
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white truncate">{title}</h1>
              {subtitle ? (
                <p className="text-sm text-gray-500 dark:text-gray-400 truncate mt-0.5">{subtitle}</p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 max-lg:hidden">
            <Button variant="secondary" type="button" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form={formId} isLoading={isLoading}>
              {submitLabel}
            </Button>
          </div>
        </div>
      </div>
      <MobileFormActionBar formId={formId} submitLabel={submitLabel} isLoading={isLoading} onCancel={onCancel} />
    </>
  );
}
