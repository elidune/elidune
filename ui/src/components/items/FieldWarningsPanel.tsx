import { useId, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, TriangleAlert } from 'lucide-react';
import type { FieldWarning } from '@/types';
import { fieldAnchorId, focusField, groupWarningsByField } from '@/utils/fieldAnchors';
import { fieldLabel, fieldWarningText, warningValuesAsList } from '@/utils/fieldWarnings';

const LINK_CLASS =
  'font-medium underline underline-offset-2 hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 rounded';

/** A link to a form field: moves focus there (keyboard users land on the control). */
function FieldLink({ formId, field, label }: { formId: string; field: string; label: string }) {
  return (
    <a
      href={`#${fieldAnchorId(formId, field)}`}
      className={LINK_CLASS}
      onClick={(e) => {
        e.preventDefault();
        focusField(formId, field);
      }}
    >
      {label}
    </a>
  );
}

/** One remark, with the values it cites (other ISBNs...) as a list, one per line. */
export function FieldWarningMessage({ warning }: { warning: FieldWarning }) {
  const { t } = useTranslation();
  const values = warning.values ?? [];
  return (
    <>
      <span>{fieldWarningText(warning, t)}</span>
      {warningValuesAsList(warning) && values.length > 0 && (
        <ul className="mt-0.5 list-disc pl-5 font-mono text-xs">
          {values.map((v) => (
            <li key={v}>{v}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Summary at the top of the form after a Z39.50 import: « N champs à vérifier ».
 * Non-blocking, so it is a status, not an alert, and uses the warning style.
 */
export function FieldWarningsPanel({
  warnings,
  formId,
}: {
  warnings: readonly FieldWarning[];
  /** When set, each field name links to its control in that form. */
  formId?: string;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  if (warnings.length === 0) return null;
  const groups = groupWarningsByField(warnings);
  return (
    <section
      role="status"
      aria-labelledby={titleId}
      className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-900 dark:text-amber-200"
    >
      <h2 id={titleId} className="flex items-center gap-2 font-semibold">
        <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
        {t('fieldWarnings.summaryTitle', { count: groups.length })}
      </h2>
      <p className="mt-1 text-xs">{t('fieldWarnings.panelIntro')}</p>
      <ul className="mt-2 space-y-1.5">
        {groups.map((g) => (
          <li key={g.field}>
            {formId ? (
              <FieldLink formId={formId} field={g.field} label={fieldLabel(g.field, t)} />
            ) : (
              <span className="font-medium">{fieldLabel(g.field, t)}</span>
            )}
            {g.warnings.map((w) => (
              <div key={w.code} className="pl-3">
                <FieldWarningMessage warning={w} />
              </div>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Summary of the fields the server refused. Takes focus when a save is refused. */
export function ErrorSummary({
  errors,
  general,
  formId,
  summaryRef,
}: {
  errors: Readonly<Record<string, string>>;
  general: string | null;
  formId: string;
  summaryRef: Ref<HTMLDivElement>;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const entries = Object.entries(errors);
  if (entries.length === 0 && !general) return null;
  return (
    <div
      ref={summaryRef}
      role="alert"
      tabIndex={-1}
      aria-labelledby={titleId}
      className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300"
    >
      <h2 id={titleId} className="flex items-center gap-2 font-semibold">
        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        {t('fieldWarnings.errorSummaryTitle')}
      </h2>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {entries.map(([field, message]) => (
          <li key={field}>
            <FieldLink formId={formId} field={field} label={fieldLabel(field, t)} />
            {' : '}
            {message}
          </li>
        ))}
        {general && <li>{general}</li>}
      </ul>
    </div>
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

/** Non-blocking remark under a field that is not an `Input` (select, author list...). */
export function FieldWarningNote({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <p
      id={id}
      className="mt-1 flex items-start gap-1 text-xs font-medium text-amber-800 dark:text-amber-300"
    >
      <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}
