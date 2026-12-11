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
 * Phones: icon above the figure so two tiles fit per row; desktop keeps the side-by-side layout.
 */
export default function StatTileBody({ icon: Icon, iconTileClassName, value, label, subtitle }: StatTileBodyProps) {
  return (
    <div className="flex items-center gap-4 max-sm:flex-col max-sm:items-start max-sm:gap-2">
      <div
        className={`flex-shrink-0 h-12 w-12 max-sm:h-10 max-sm:w-10 rounded-xl flex items-center justify-center ${iconTileClassName}`}
      >
        <Icon className="h-6 w-6 max-sm:h-5 max-sm:w-5" />
      </div>
      <div className="min-w-0">
        <p className="text-2xl font-bold text-gray-900 dark:text-white">{value.toLocaleString()}</p>
        <p className="text-sm text-gray-500 dark:text-gray-400">{label}</p>
        {subtitle && <p className="text-xs text-gray-400 dark:text-gray-500">{subtitle}</p>}
      </div>
    </div>
  );
}
