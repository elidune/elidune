interface CardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  /** Phones: drop the card frame (border, background, padding) — e.g. a search toolbar above a list. */
  flatOnMobile?: boolean;
}

const FLAT_ON_MOBILE =
  'max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none dark:max-sm:bg-transparent';

/**
 * A Card inside another Card is flattened (no border, shadow, background or side padding):
 * nested panels read as sections of their parent instead of stacking frames and gutters.
 */
const NESTED_CARD =
  'in-[.app-card]:border-0 in-[.app-card]:shadow-none in-[.app-card]:bg-transparent in-[.app-card]:px-0 dark:in-[.app-card]:bg-transparent';

export default function Card({ children, className = '', padding = 'md', flatOnMobile = false }: CardProps) {
  const paddingStyles = {
    none: '',
    sm: 'p-3',
    md: 'p-4 sm:p-6',
    lg: 'p-6 sm:p-8',
  };

  return (
    <div
      className={`app-card bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm ${paddingStyles[padding]} ${NESTED_CARD} ${flatOnMobile ? FLAT_ON_MOBILE : ''} ${className}`}
    >
      {children}
    </div>
  );
}

interface CardHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  /** When set, exposed on the title for `aria-labelledby` on related fieldsets. */
  headingId?: string;
}

export function CardHeader({ title, subtitle, action, headingId }: CardHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 mb-4 max-sm:mb-3">
      <div>
        <h3 id={headingId} className="text-lg font-semibold text-gray-900 dark:text-white">
          {title}
        </h3>
        {subtitle && (
          <p className="text-sm text-gray-500 dark:text-gray-400">{subtitle}</p>
        )}
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </div>
  );
}


