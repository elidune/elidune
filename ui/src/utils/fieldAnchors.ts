/**
 * DOM ids of the biblio form controls, so the summary boxes can link to a field.
 * Warning codes name the JSON property (`series`, `collections`, `authors`, `lang`...).
 */
export function fieldAnchorId(formId: string, field: string): string {
  return `${formId}-field-${field}`;
}

/** Move keyboard focus to a form field (or its section) and scroll it into view. */
export function focusField(formId: string, field: string): void {
  const anchor = document.getElementById(fieldAnchorId(formId, field));
  if (!anchor) return;
  const control = anchor.matches('input, select, textarea, button, [tabindex]')
    ? anchor
    : anchor.querySelector<HTMLElement>('input, select, textarea, button, [tabindex]');
  (control ?? anchor).focus({ preventScroll: true });
  anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** Group warnings by field, keeping the server order of first appearance. */
export function groupWarningsByField<T extends { field: string }>(
  warnings: readonly T[],
): { field: string; warnings: T[] }[] {
  const groups: { field: string; warnings: T[] }[] = [];
  for (const w of warnings) {
    const group = groups.find((g) => g.field === w.field);
    if (group) group.warnings.push(w);
    else groups.push({ field: w.field, warnings: [w] });
  }
  return groups;
}
