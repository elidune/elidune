import { type ComponentType, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from './Button';
import MobileActionSheet, { type PageAction } from './MobileActionSheet';
import PageActionBar from './PageActionBar';

export type PageHeadingProps = {
  title: ReactNode;
  subtitle: ReactNode;
  /** Kept for call-site compatibility: the heading no longer draws an icon tile (sidebar + breadcrumb show the section). */
  icon?: ComponentType<{ className?: string }>;
  iconClassName?: string;
  iconTileClassName?: string;
  actions?: ReactNode;
  className?: string;
  titleClassName?: string;
  subtitleClassName?: string;
  /**
   * Page actions described once for every screen size (preferred over `actions`):
   * - desktop: up to two outline buttons, the primary button, then « ⋯ » (destructive last);
   * - mobile: the primary stays in the title row, the others go into a bottom sheet.
   */
  pageActions?: PageAction[];
};

const defaultSubtitleClass = 'mt-1 text-sm text-gray-500 dark:text-gray-400';

export default function PageHeading({
  title,
  subtitle,
  actions,
  className = '',
  titleClassName = '',
  subtitleClassName = defaultSubtitleClass,
  pageActions,
}: PageHeadingProps) {
  const navigate = useNavigate();
  // A lone secondary action stays visible as a button; a menu for one entry would hide it for nothing.
  const mobilePrimary =
    pageActions?.find((a) => a.variant === 'primary') ??
    (pageActions?.length === 1 ? pageActions[0] : undefined);
  const mobileOverflow = pageActions?.filter((a) => a !== mobilePrimary) ?? [];
  const hasPageActions = Boolean(pageActions && pageActions.length > 0);

  return (
    <div
      className={[
        'flex flex-col gap-4 max-lg:gap-3 sm:flex-row sm:items-start sm:justify-between',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="flex min-w-0 flex-1 items-stretch gap-3 max-lg:items-center">
        <div className="min-w-0 max-lg:flex-1">
          <h1
            className={[
              'text-2xl max-lg:text-xl max-lg:leading-tight font-bold text-gray-900 dark:text-white',
              titleClassName,
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {title}
          </h1>
          {subtitle ? (
            // Subtitle is explanatory copy: hidden below lg to give the list the space.
            <div className={[subtitleClassName, 'max-lg:hidden'].join(' ')}>{subtitle}</div>
          ) : null}
        </div>
        {hasPageActions ? (
          <div className="flex shrink-0 items-center gap-2 lg:hidden">
            {mobilePrimary ? (
              <Button
                size="sm"
                variant={mobilePrimary.variant === 'primary' ? 'primary' : 'secondary'}
                disabled={mobilePrimary.disabled}
                onClick={() =>
                  mobilePrimary.to ? navigate(mobilePrimary.to) : mobilePrimary.onClick?.()
                }
                leftIcon={<mobilePrimary.icon className="h-4 w-4" />}
              >
                <span className="max-w-[10rem] truncate">{mobilePrimary.shortLabel ?? mobilePrimary.label}</span>
              </Button>
            ) : null}
            <MobileActionSheet actions={mobileOverflow} />
          </div>
        ) : null}
      </div>
      {hasPageActions && pageActions ? (
        <PageActionBar actions={pageActions} className="max-lg:hidden" />
      ) : actions ? (
        <div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto sm:justify-end">{actions}</div>
      ) : null}
    </div>
  );
}
