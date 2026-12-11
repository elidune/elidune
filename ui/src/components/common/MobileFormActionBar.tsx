import { useTranslation } from 'react-i18next';
import Button from './Button';
import MobileBottomBar from './MobileBottomBar';

type MobileFormActionBarProps = {
  /** `id` of the `<form>` the submit button belongs to (works across the portal). */
  formId: string;
  submitLabel: string;
  isLoading?: boolean;
  /** Omit for in-place edits (e.g. a record tab) — only the submit button is shown. */
  onCancel?: () => void;
};

/**
 * Phones/tablets: « Annuler | Enregistrer » pinned under the thumb, replacing the tab bar
 * while a form page is open. Pair with `max-lg:hidden` on the page's own header buttons.
 */
export default function MobileFormActionBar({
  formId,
  submitLabel,
  isLoading = false,
  onCancel,
}: MobileFormActionBarProps) {
  const { t } = useTranslation();
  return (
    <MobileBottomBar>
      <div className="flex items-center gap-3 border-t border-gray-200 bg-white/95 px-4 py-2.5 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95 pb-[max(0.625rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
        {onCancel ? (
          <Button type="button" variant="secondary" className="flex-1" onClick={onCancel} disabled={isLoading}>
            {t('common.cancel')}
          </Button>
        ) : null}
        <Button type="submit" form={formId} className="flex-[2]" isLoading={isLoading}>
          <span className="truncate">{submitLabel}</span>
        </Button>
      </div>
    </MobileBottomBar>
  );
}
