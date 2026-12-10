import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import type { FieldWarning } from '@/types';
import { fieldLabel, fieldWarningText } from '@/utils/fieldWarnings';

/** Everything the cataloguer should check in a Z39.50 record, one line per remark. */
export function FieldWarningsPanel({ warnings }: { warnings: readonly FieldWarning[] }) {
  const { t } = useTranslation();
  const titleId = useId();
  if (warnings.length === 0) return null;
  return (
    <section
      aria-labelledby={titleId}
      className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-950 dark:text-amber-100"
    >
      <h4 id={titleId} className="flex items-center gap-2 font-semibold">
        <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
        {t('fieldWarnings.panelTitle')} ({warnings.length})
      </h4>
      <p className="mt-1 text-xs">{t('fieldWarnings.panelIntro')}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {warnings.map((w) => (
          <li key={`${w.field}-${w.code}`}>
            <span className="font-medium">{fieldLabel(w.field, t)}</span>
            {' — '}
            {fieldWarningText(w, t)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One line under a Z39.50 pick-list entry: which fields will need a check. */
export function PickWarningsLine({ warnings }: { warnings: readonly FieldWarning[] | undefined }) {
  const { t } = useTranslation();
  if (!warnings || warnings.length === 0) return null;
  const fields = [...new Set(warnings.map((w) => fieldLabel(w.field, t)))].join(', ');
  return (
    <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-300">
      <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        {t('fieldWarnings.toCheck')} : {fields}
      </span>
    </p>
  );
}
