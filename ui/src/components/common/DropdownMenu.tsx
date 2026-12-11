import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PageAction } from './MobileActionSheet';

type DropdownMenuProps = {
  /** Accessible name of the trigger (icon-only triggers need it). */
  label: string;
  /** Trigger content (icon, text…). */
  trigger: ReactNode;
  items: PageAction[];
  /** Static rows shown under the actions (e.g. version numbers). */
  footer?: ReactNode;
  triggerClassName?: string;
  align?: 'start' | 'end';
  menuClassName?: string;
};

/**
 * Button + popover menu (desktop). Keyboard: Enter/Space/ArrowDown open, arrows move,
 * Escape closes and returns focus. `danger` items are listed last, after a separator.
 */
export default function DropdownMenu({
  label,
  trigger,
  items,
  footer,
  triggerClassName = '',
  align = 'end',
  menuClassName = 'w-60',
}: DropdownMenuProps) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const regular = items.filter((i) => i.variant !== 'danger');
  const danger = items.filter((i) => i.variant === 'danger');
  const ordered = [...regular, ...danger];

  useEffect(() => {
    if (!open) return;
    const items = () =>
      Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? []);
    items()[0]?.focus();
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      const list = items();
      const index = list.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        list[(index + 1) % list.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        list[(index - 1 + list.length) % list.length]?.focus();
      } else if (e.key === 'Tab') {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const run = (action: PageAction) => {
    setOpen(false);
    if (action.to) navigate(action.to);
    else action.onClick?.();
  };

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          className={`absolute top-full z-50 mt-1.5 rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg dark:border-gray-700 dark:bg-gray-900 ${
            align === 'end' ? 'right-0' : 'left-0'
          } ${menuClassName}`}
        >
          {ordered.map((action, index) => {
            const Icon = action.icon;
            const isDanger = action.variant === 'danger';
            return (
              <div key={action.key}>
                {isDanger && index > 0 && index === regular.length ? (
                  <div role="separator" className="my-1 border-t border-gray-100 dark:border-gray-800" />
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  disabled={action.disabled}
                  onClick={() => run(action)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm outline-none hover:bg-gray-100 focus-visible:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800 dark:focus-visible:bg-gray-800 ${
                    isDanger ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-200'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 opacity-80" />
                  <span className="truncate">{action.label}</span>
                </button>
              </div>
            );
          })}
          {footer ? (
            <div className="mt-1 border-t border-gray-100 px-2.5 pt-2 pb-1 dark:border-gray-800">{footer}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
