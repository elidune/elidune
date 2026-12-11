/** Minimal shape shared with `SidebarNavSection` (kept structural to stay UI-agnostic). */
type NavSectionLike = { id: string; label?: string; items: { href: string }[] };

/**
 * Sidebar entry the current URL belongs to: longest `href` that prefixes the path
 * (`/users/3` → Lecteurs), query-string entries (`/settings?tab=library`) only on exact match.
 */
export function findNavMatch<S extends NavSectionLike>(
  sections: S[],
  pathname: string,
  search = '',
): { section: S; item: S['items'][number] } | null {
  type I = S['items'][number];
  let best: { section: S; item: I; score: number } | null = null;
  for (const section of sections) {
    for (const item of section.items) {
      const [path, query] = item.href.split('?');
      const exact = pathname === path;
      const prefix = path !== '/' && pathname.startsWith(`${path}/`);
      if (!exact && !prefix) continue;
      if (query && !(exact && search.replace(/^\?/, '').split('&').includes(query))) continue;
      const score = path.length + (query ? 1000 : 0) + (exact ? 1 : 0);
      if (!best || score > best.score) best = { section, item, score };
    }
  }
  return best ? { section: best.section, item: best.item } : null;
}
