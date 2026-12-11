import { MoreHorizontal } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Button from './Button';
import DropdownMenu from './DropdownMenu';
import type { PageAction } from './MobileActionSheet';

/** Secondary actions shown as outline buttons before the rest moves to « ⋯ ». */
const MAX_VISIBLE_SECONDARY = 2;

/**
 * Desktop (lg+) page actions from the same `PageAction[]` as the mobile sheet:
 * up to two outline buttons, the primary filled button, then « ⋯ » with the rest —
 * destructive actions always sit in « ⋯ », last, after a separator.
 */
export default function PageActionBar({ actions, className = '' }: { actions: PageAction[]; className?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const primary = actions.find((a) => a.variant === 'primary');
  const secondary = actions.filter((a) => a !== primary && a.variant !== 'danger');
  const visible = secondary.slice(0, MAX_VISIBLE_SECONDARY);
  const overflow = [...secondary.slice(MAX_VISIBLE_SECONDARY), ...actions.filter((a) => a.variant === 'danger')];
  const run = (a: PageAction) => (a.to ? navigate(a.to) : a.onClick?.());

  return (
    <div className={`flex shrink-0 items-center gap-2 ${className}`}>
      {visible.map((a) => (
        <Button key={a.key} variant="secondary" disabled={a.disabled} onClick={() => run(a)} leftIcon={<a.icon className="h-4 w-4" />}>
          {a.label}
        </Button>
      ))}
      {primary ? (
        <Button disabled={primary.disabled} onClick={() => run(primary)} leftIcon={<primary.icon className="h-4 w-4" />}>
          {primary.label}
        </Button>
      ) : null}
      {overflow.length > 0 ? (
        <DropdownMenu
          label={t('common.moreActions')}
          trigger={<MoreHorizontal className="h-4 w-4" />}
          items={overflow}
          triggerClassName="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-gray-100 text-gray-900 transition-colors hover:bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 aria-expanded:bg-amber-100 aria-expanded:text-amber-900 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700"
        />
      ) : null}
    </div>
  );
}
