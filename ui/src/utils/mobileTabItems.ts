import type { ComponentType } from 'react';

export type MobileTabBarItem = {
  name: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
};

/** Hrefs promoted to the bottom bar, in priority order (first matches win). */
export const MOBILE_TAB_PRIORITY = [
  '/loans',
  '/biblios',
  '/catalog',
  '/users',
  '/my-loans',
  '/holds',
  '/my-holds',
  '/events',
] as const;

/** Number of destinations next to Home and the menu button. */
const MAX_PROMOTED = 3;

/**
 * Picks the bottom-bar destinations from the sidebar items the user can already see.
 * Same source as the drawer, so rights and feature flags stay in one place.
 */
export function pickMobileTabItems(
  available: MobileTabBarItem[],
  shortLabels: Partial<Record<string, string>> = {},
): MobileTabBarItem[] {
  const byHref = new Map(available.map((item) => [item.href, item]));
  const picked: MobileTabBarItem[] = [];
  for (const href of MOBILE_TAB_PRIORITY) {
    const item = byHref.get(href);
    if (item) picked.push({ ...item, name: shortLabels[href] ?? item.name });
    if (picked.length === MAX_PROMOTED) break;
  }
  return picked;
}
