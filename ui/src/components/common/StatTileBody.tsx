import type { ComponentType } from 'react';

type StatTileBodyProps = {
  icon: ComponentType<{ className?: string }>;
  /** Background + text colour classes of the icon tile. */
  iconTileClassName: string;
  value: number;
  label: string;
  subtitle?: string;
};

/**
 * Icon + figure + label used by the dashboard and statistics summary cards.
 * Phones: smaller icon and figure so two short tiles fit per row; desktop layout unchanged.
 */
export default function StatTileBody({ icon: Icon, iconTileClassName, value, label, subtitle }: StatTileBodyProps) {
  return (
    <div className="flex items-center gap-4 max-sm:gap-2.5">
      <div
        className={`flex-shrink-0 h-12 w-12 max-sm:h-9 max-sm:w-9 rounded-xl max-sm:rounded-lg flex items-center justify-center ${iconTileClassName}`}
      >
        <Icon className="h-6 w-6 max-sm:h-5 max-sm:w-5" />
      </div>
      <div className="min-w-0">
        <p className="text-2xl max-sm:text-xl max-sm:leading-tight font-bold text-gray-900 dark:text-white">{value.toLocaleString()}</p>
        <p className="text-sm max-sm:text-xs max-sm:truncate text-gray-500 dark:text-gray-400">{label}</p>
        {subtitle && <p className="text-xs text-gray-400 dark:text-gray-500">{subtitle}</p>}
      </div>
    </div>
  );
}
