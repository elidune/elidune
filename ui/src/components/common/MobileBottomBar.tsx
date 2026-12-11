import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useMobileBottomBar } from '@/contexts/MobileBottomBarContext';

/**
 * Renders `children` in the shell's bottom slot (< lg) instead of the tab bar,
 * for as long as the component is mounted. Desktop never shows it.
 */
export default function MobileBottomBar({ children }: { children: ReactNode }) {
  const ctx = useMobileBottomBar();
  const register = ctx?.register;

  useEffect(() => (register ? register() : undefined), [register]);

  if (!ctx?.slot) return null;
  return createPortal(children, ctx.slot);
}
