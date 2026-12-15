import {
  CONSENT_CATEGORY_LABELS,
  CONSENT_STATUS_LABELS,
  type ConsentCategory,
  type ConsentStatus,
} from '@wa/shared';
import { cn } from '@/lib/utils';

const styles: Record<ConsentStatus, string> = {
  opted_in: 'bg-accent text-accent-foreground',
  unknown: 'bg-amber-100 text-amber-900',
  opted_out: 'bg-red-100 text-red-800',
};

export function ConsentBadge({
  status,
  category,
  className,
}: {
  status: ConsentStatus;
  /** Shown before the status, e.g. "Marketing: Opted in". */
  category?: ConsentCategory;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
        styles[status],
        className,
      )}
    >
      {category && `${CONSENT_CATEGORY_LABELS[category]}: `}
      {CONSENT_STATUS_LABELS[status]}
    </span>
  );
}
