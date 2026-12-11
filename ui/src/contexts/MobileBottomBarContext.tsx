import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

type MobileBottomBarContextValue = {
  /** DOM node where a page portals its bar (rendered by `Layout` in place of the tab bar). */
  slot: HTMLElement | null;
  setSlot: (node: HTMLElement | null) => void;
  /** Pages currently providing a bar — the tab bar is hidden while > 0. */
  overrideCount: number;
  /** Registers a bar; returns the matching unregister. */
  register: () => () => void;
};

const MobileBottomBarContext = createContext<MobileBottomBarContextValue | null>(null);

export function MobileBottomBarProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [overrideCount, setOverrideCount] = useState(0);
  const register = useCallback(() => {
    setOverrideCount((n) => n + 1);
    return () => setOverrideCount((n) => n - 1);
  }, []);
  const value = useMemo(
    () => ({ slot, setSlot, overrideCount, register }),
    [slot, overrideCount, register],
  );
  return <MobileBottomBarContext.Provider value={value}>{children}</MobileBottomBarContext.Provider>;
}

/** `null` outside the staff/patron shell (public pages): bars then render nothing. */
export function useMobileBottomBar(): MobileBottomBarContextValue | null {
  return useContext(MobileBottomBarContext);
}
