import { useTranslation } from 'react-i18next';
import type { FieldWarning } from '@/types';
import { warningsForField } from '@/utils/fieldWarnings';
import { FieldWarningMessage } from './FieldWarningsPanel';

/**
 * Non-blocking « À vérifier : … » under one field, or null when the field has no remark.
 * The label is text, so colour is never the only cue.
 */
export function FieldWarningInline({
  warnings,
  field,
}: {
  warnings: readonly FieldWarning[] | undefined;
  field: string;
}) {
  const { t } = useTranslation();
  const own = warningsForField(warnings, field);
  if (own.length === 0) return null;
  return (
    <>
      {t('fieldWarnings.toCheck')} :{' '}
      {own.map((w, i) => (
        <span key={w.code}>
          {i > 0 && ' '}
          <FieldWarningMessage warning={w} />
        </span>
      ))}
    </>
  );
}
