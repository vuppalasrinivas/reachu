import { WA_ACCOUNT_STATUS_LABELS, type WaAccountStatus } from '@wa/shared';
import { FlaskConical } from 'lucide-react';
import { cn } from '@/lib/utils';

const pill =
  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap';

/** Marks data that comes from the mock provider: nothing here is real WhatsApp data. */
export function SimulatedBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        pill,
        'border border-dashed border-amber-400 bg-amber-50 text-amber-900',
        className,
      )}
      title="Demo mode: simulated data. Nothing is sent to WhatsApp."
    >
      <FlaskConical className="size-3" aria-hidden /> Simulated
    </span>
  );
}

const statusStyles: Record<WaAccountStatus, string> = {
  connected: 'bg-accent text-accent-foreground',
  token_expired: 'bg-amber-100 text-amber-900',
  error: 'bg-red-100 text-red-800',
  disconnected: 'bg-muted text-muted-foreground',
};

export function AccountStatusBadge({ status }: { status: WaAccountStatus }) {
  return <span className={cn(pill, statusStyles[status])}>{WA_ACCOUNT_STATUS_LABELS[status]}</span>;
}

const TIER_LABELS: Record<string, string> = {
  TIER_50: '50',
  TIER_250: '250',
  TIER_1K: '1,000',
  TIER_2K: '2,000',
  TIER_10K: '10,000',
  TIER_100K: '1,00,000',
  TIER_UNLIMITED: 'Unlimited',
};
export function tierLabel(tier: string | null): string {
  if (!tier) return 'Not reported';
  const n = TIER_LABELS[tier];
  return n ? `${n} customers / 24 h` : tier;
}

const QUALITY_LABELS: Record<string, string> = { GREEN: 'High', YELLOW: 'Medium', RED: 'Low' };
export function qualityLabel(q: string | null): string {
  return (q && QUALITY_LABELS[q]) ?? 'Not rated yet';
}
