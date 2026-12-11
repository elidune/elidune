import { useEffect, useId, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MoreHorizontal } from 'lucide-react';

/** One page-level action, described once for the mobile title row and its overflow sheet. */
export type PageAction = {
  key: string;
  label: string;
  /** Shorter text for the visible title-row button (defaults to `label`). */
  shortLabel?: string;
  icon: ComponentType<{ className?: string }>;
  onClick?: () => void;
  /** Route to open instead of `onClick`. */
  to?: string;
  /** `primary` stays visible in the title row; `danger` is styled red in the sheet. */
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
};

type MobileActionSheetProps = {
  actions: PageAction[];
};

/**
 * "⋯" button that opens a bottom sheet listing secondary page actions (icon + label).
 * Mobile only — callers render it inside an `lg:hidden` container.
 */
export default function MobileActionSheet({ actions }: MobileActionSheetProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    firstItemRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const run = (action: PageAction) => {
    close();
    if (action.to) navigate(action.to);
    else action.onClick?.();
  };

  if (actions.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('common.moreActions')}
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 active:bg-gray-100 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:active:bg-gray-800"
      >
        <MoreHorizontal className="h-5 w-5" aria-hidden />
      </button>
      {open
        ? createPortal(
            <div className="fixed inset-0 z-[60] lg:hidden" role="presentation">
              <div className="absolute inset-0 bg-black/40" onClick={close} aria-hidden />
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-white pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-xl dark:bg-gray-900"
              >
                <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-gray-300 dark:bg-gray-700" aria-hidden />
                <h2 id={titleId} className="sr-only">
                  {t('common.moreActions')}
                </h2>
                <ul className="px-2 pt-2">
                  {actions.map((action, index) => {
                    const Icon = action.icon;
                    return (
                      <li key={action.key}>
                        <button
                          ref={index === 0 ? firstItemRef : undefined}
                          type="button"
                          disabled={action.disabled}
                          onClick={() => run(action)}
                          className={[
                            'flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-base active:bg-gray-100 disabled:opacity-50 dark:active:bg-gray-800',
                            action.variant === 'danger'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-gray-900 dark:text-gray-100',
                          ].join(' ')}
                        >
                          <Icon className="h-5 w-5 shrink-0 opacity-80" aria-hidden />
                          {action.label}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <div className="px-4 pt-2">
                  <button
                    type="button"
                    onClick={close}
                    className="min-h-12 w-full rounded-lg bg-gray-100 text-base font-medium text-gray-800 active:bg-gray-200 dark:bg-gray-800 dark:text-gray-100"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
