import type { TFunction } from 'i18next';
import type { FieldWarning } from '@/types';
import { getApiErrorCode, getApiErrorData, getApiErrorRawMessage, getHttpStatus } from '@/utils/apiError';

function translated(t: TFunction, key: string, options?: Record<string, unknown>): string | null {
  const text = t(key, options);
  return text === key ? null : text;
}

/** Warning text in the UI language; the server sentence only for a code this build does not know. */
export function fieldWarningText(warning: FieldWarning, t: TFunction): string {
  const values = warning.values ?? [];
  const text = translated(t, `fieldWarnings.codes.${warning.code}`, {
    count: values.length,
    values: values.join(', '),
  });
  return text ?? warning.message;
}

export function warningsForField(
  warnings: readonly FieldWarning[] | undefined,
  field: string,
): FieldWarning[] {
  return (warnings ?? []).filter((w) => w.field === field);
}

/** `À vérifier : …` for one field, or undefined. The label is text so colour is never the only cue. */
export function inlineFieldWarning(
  warnings: readonly FieldWarning[] | undefined,
  field: string,
  t: TFunction,
): string | undefined {
  const own = warningsForField(warnings, field);
  if (own.length === 0) return undefined;
  return `${t('fieldWarnings.toCheck')} : ${own.map((w) => fieldWarningText(w, t)).join(' ')}`;
}

/** Name of a field as the cataloguer knows it (falls back to the property name). */
export function fieldLabel(field: string, t: TFunction): string {
  return translated(t, `fieldWarnings.fields.${field}`) ?? field;
}

/** Toast text after a record was saved with warnings, or null when there is none. */
export function createdWithWarningsMessage(
  warnings: readonly FieldWarning[] | undefined,
  t: TFunction,
): string | null {
  if (!warnings || warnings.length === 0) return null;
  const details = warnings
    .map((w) => `${fieldLabel(w.field, t)} — ${fieldWarningText(w, t)}`)
    .join(' ');
  return t('items.createdWithWarnings', { details });
}

/**
 * A 4xx that names a rejected field: the message to show next to that field.
 * Null for anything else, so the caller keeps its generic error display.
 */
export function apiFieldError(
  error: unknown,
  t: TFunction,
): { field: string; message: string } | null {
  const status = getHttpStatus(error);
  if (status == null || status < 400 || status >= 500) return null;
  const field = getApiErrorData(error)?.field;
  if (typeof field !== 'string' || field.trim() === '') return null;
  const code = getApiErrorCode(error);
  const fromCode = code ? translated(t, `errors.apiCode.${code}`) : null;
  const message = fromCode ?? getApiErrorRawMessage(error);
  return message ? { field, message } : null;
}
