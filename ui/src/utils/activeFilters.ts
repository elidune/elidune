/**
 * Counts filter fields that differ from their defaults (arrays count each entry).
 * Pagination / sorting keys are passed in `ignore` so they never show as "active".
 */
export function countActiveFilters<T extends object>(
  current: T,
  defaults: T,
  ignore: readonly (keyof T)[] = [],
): number {
  let count = 0;
  for (const key of Object.keys(current) as (keyof T)[]) {
    if (ignore.includes(key)) continue;
    const value = current[key];
    if (Array.isArray(value)) {
      count += value.length;
      continue;
    }
    if (value !== defaults[key]) count += 1;
  }
  return count;
}
