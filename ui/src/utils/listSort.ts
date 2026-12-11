/** Sort helpers for server-sorted list endpoints (`sort` + `direction` query params). */

export type ListDirection = 'asc' | 'desc';

/** Value for `aria-sort` on the `<th>` of a sortable column. */
export function ariaSortFor(active: boolean, direction: ListDirection): 'ascending' | 'descending' | 'none' {
  if (!active) return 'none';
  return direction === 'asc' ? 'ascending' : 'descending';
}

/**
 * Next sort state when a column header is clicked: same column flips the direction,
 * a new column starts with `firstDirection` (desc for counts, asc for text and dates).
 */
export function nextSort<C extends string>(
  current: { column: C; direction: ListDirection },
  column: C,
  firstDirection: ListDirection = 'asc',
): { column: C; direction: ListDirection } {
  if (current.column === column) {
    return { column, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { column, direction: firstDirection };
}
