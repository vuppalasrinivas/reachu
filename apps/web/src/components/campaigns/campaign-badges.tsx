import {
  CAMPAIGN_STATUS_LABELS,
  MESSAGE_STATUS_LABELS,
  RECIPIENT_STATUS_LABELS,
  SKIP_REASON_LABELS,
  type CampaignStatus,
  type MessageStatus,
  type RecipientStatus,
  type SkipReason,
} from '@wa/shared';
import { cn } from '@/lib/utils';

const pill =
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap';

const campaignStyles: Record<CampaignStatus, string> = {
  draft: 'bg-muted text-muted-foreground',
  scheduled: 'bg-sky-100 text-sky-900',
  queued: 'bg-sky-100 text-sky-900',
  sending: 'bg-accent text-accent-foreground',
  paused: 'bg-amber-100 text-amber-900',
  completed: 'bg-accent text-accent-foreground',
  cancelled: 'bg-muted text-muted-foreground',
  failed: 'bg-red-100 text-red-800',
};

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  return <span className={cn(pill, campaignStyles[status])}>{CAMPAIGN_STATUS_LABELS[status]}</span>;
}

const recipientStyles: Record<RecipientStatus, string> = {
  queued: 'bg-muted text-muted-foreground',
  submitting: 'bg-sky-100 text-sky-900',
  submitted: 'bg-accent text-accent-foreground',
  failed: 'bg-red-100 text-red-800',
  skipped: 'bg-amber-100 text-amber-900',
  cancelled: 'bg-muted text-muted-foreground',
};

const deliveryStyles: Record<MessageStatus, string> = {
  submitted: 'bg-accent text-accent-foreground',
  sent: 'bg-sky-100 text-sky-900',
  delivered: 'bg-accent text-accent-foreground',
  read: 'bg-primary text-primary-foreground',
  failed: 'bg-red-100 text-red-800',
};

/** Accepted messages show their delivery report (sent, delivered, read, not delivered) once known. */
export function RecipientStatusBadge({
  status,
  skipReason,
  delivery,
}: {
  status: RecipientStatus;
  skipReason: SkipReason | null;
  delivery?: MessageStatus | null;
}) {
  if (status === 'submitted' && delivery && delivery !== 'submitted') {
    return (
      <span className={cn(pill, deliveryStyles[delivery])}>{MESSAGE_STATUS_LABELS[delivery]}</span>
    );
  }
  return (
    <span className={cn(pill, recipientStyles[status])}>
      {status === 'skipped' && skipReason
        ? SKIP_REASON_LABELS[skipReason]
        : RECIPIENT_STATUS_LABELS[status]}
    </span>
  );
}
