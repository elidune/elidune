/**
 * Pages whose main content is a list or table: they keep the full desktop width.
 * Everything else (forms, records, dashboards, settings) is capped at 80rem.
 * Exact paths only, so `/users/3` (a record) is capped while `/users` is not.
 */
const WIDE_ROUTES = new Set([
  '/users',
  '/biblios',
  '/holds',
  '/pick-list',
  '/transits',
  '/weeding',
  '/inventory',
  '/acquisitions',
  '/serials',
  '/deposits',
  '/z3950',
  '/catalog',
]);

export function isWideContentRoute(pathname: string): boolean {
  return WIDE_ROUTES.has(pathname.replace(/\/+$/, '') || '/');
}
