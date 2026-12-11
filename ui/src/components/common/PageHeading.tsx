import { type ComponentType, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from './Button';
import MobileActionSheet, { type PageAction } from './MobileActionSheet';

export type PageHeadingProps = {
  title: ReactNode;
  subtitle: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  iconClassName?: string;
  iconTileClassName?: string;
  actions?: ReactNode;
  className?: string;
  titleClassName?: string;
  subtitleClassName?: string;
  /**
   * Mobile (< lg) replacement for `actions`: the `primary` one stays in the title row
   * (icon + label), the others go into a "⋯" bottom sheet. Desktop keeps `actions`.
   */
  mobileActions?: PageAction[];
};

const defaultSubtitleClass = 'mt-1 text-sm text-gray-500 dark:text-gray-400';
const defaultIconTileClass = 'bg-amber-100 dark:bg-amber-900/40';
const defaultIconClass = 'text-amber-700 dark:text-amber-300';

export default function PageHeading({
  title,
  subtitle,
  icon: Icon,
  iconClassName = defaultIconClass,
  iconTileClassName = defaultIconTileClass,
  actions,
  className = '',
  titleClassName = '',
  subtitleClassName = defaultSubtitleClass,
  mobileActions,
}: PageHeadingProps) {
  const navigate = useNavigate();
  // A lone secondary action stays visible as a button; a menu for one entry would hide it for nothing.
  const mobilePrimary =
    mobileActions?.find((a) => a.variant === 'primary') ??
    (mobileActions?.length === 1 ? mobileActions[0] : undefined);
  const mobileOverflow = mobileActions?.filter((a) => a !== mobilePrimary) ?? [];
  const hasMobileActions = Boolean(mobileActions && mobileActions.length > 0);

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
        {Icon ? (
          <div
            className={[
              // Phones/tablets: compact heading — the bottom bar already shows where you are.
              'flex w-14 shrink-0 items-center justify-center rounded-xl max-lg:hidden',
              iconTileClassName,
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <Icon className={['h-8 w-8', iconClassName].join(' ')} aria-hidden />
          </div>
        ) : null}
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
        {hasMobileActions ? (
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
      {actions ? (
        <div
          className={[
            'flex w-full shrink-0 flex-wrap gap-2 sm:w-auto sm:justify-end',
            hasMobileActions ? 'max-lg:hidden' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
