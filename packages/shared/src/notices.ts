import { PLANS, type PaidPlanId } from './plans';
import type { NoticeEmailJob } from './queues';

/**
 * Emails telling a business's owner and admins that something happened which may need them.
 * The API and the worker build them here so the wording stays in one place; `actionPath` is a
 * path in the web app.
 */
export interface Notice {
  subject: string;
  lines: string[];
  actionLabel?: string;
  actionPath?: string;
}

/** In-app notifications older than this are deleted by the worker's daily maintenance. */
export const NOTIFICATION_RETENTION_DAYS = 90;

/** One in-app notification for the signed-in person. */
export interface NotificationDto {
  id: string;
  title: string;
  lines: string[];
  actionLabel: string | null;
  actionPath: string | null;
  read: boolean;
  createdAt: string;
}

export interface NotificationListDto {
  items: NotificationDto[];
  unreadCount: number;
}

/** Columns of the `notifications` row for one recipient of a notice. */
export function toNotificationRow(businessId: string, userId: string, notice: Notice) {
  return {
    businessId,
    userId,
    title: notice.subject,
    lines: notice.lines,
    actionLabel: notice.actionLabel ?? null,
    actionPath: notice.actionPath ?? null,
  };
}

const fmt = (n: number) => n.toLocaleString('en-IN');

export function campaignFinishedNotice(c: {
  id: string;
  name: string;
  submittedCount: number;
  skippedCount: number;
  failedCount: number;
}): Notice {
  const parts = [`${fmt(c.submittedCount)} sent`];
  if (c.skippedCount) parts.push(`${fmt(c.skippedCount)} skipped`);
  if (c.failedCount) parts.push(`${fmt(c.failedCount)} failed`);
  return {
    subject: `Campaign finished: ${c.name}`,
    lines: [
      `Your campaign "${c.name}" has finished sending: ${parts.join(', ')}.`,
      'Delivered, read and reply numbers keep updating on the campaign page as WhatsApp reports them.',
    ],
    actionLabel: 'View campaign',
    actionPath: `/campaigns/${c.id}`,
  };
}

export function campaignPausedNotice(c: { id: string; name: string; reason: string }): Notice {
  return {
    subject: `Campaign paused: ${c.name}`,
    lines: [
      `Your campaign "${c.name}" was paused before it finished.`,
      `Reason: ${c.reason}`,
      'Messages not sent yet are waiting. Fix the problem, then resume the campaign.',
    ],
    actionLabel: 'View campaign',
    actionPath: `/campaigns/${c.id}`,
  };
}

export function campaignFailedNotice(c: { id: string; name: string; reason: string }): Notice {
  return {
    subject: `Campaign could not start: ${c.name}`,
    lines: [
      `Your campaign "${c.name}" could not start, so no messages were sent.`,
      `Reason: ${c.reason}`,
    ],
    actionLabel: 'View campaign',
    actionPath: `/campaigns/${c.id}`,
  };
}

export function templateDecisionNotice(t: {
  name: string;
  language: string;
  approved: boolean;
  reason?: string | null;
}): Notice {
  const label = `${t.name} (${t.language})`;
  return t.approved
    ? {
        subject: `Template approved: ${t.name}`,
        lines: [`WhatsApp approved your template ${label}. You can use it in campaigns now.`],
        actionLabel: 'Create a campaign',
        actionPath: '/campaigns/new',
      }
    : {
        subject: `Template rejected: ${t.name}`,
        lines: [
          `WhatsApp rejected your template ${label}.`,
          ...(t.reason ? [`Reason given: ${t.reason}`] : []),
          'You can edit it and submit it again.',
        ],
        actionLabel: 'View templates',
        actionPath: '/templates',
      };
}

export function paymentFailedNotice(plan: PaidPlanId): Notice {
  return {
    subject: `Payment for your ${PLANS[plan].name} plan failed`,
    lines: [
      `We could not collect this month's payment for your ${PLANS[plan].name} plan through your UPI or bank mandate.`,
      'Until a payment goes through, your business has the limits of the free Starter plan. Check that the mandate is active in your UPI or bank app, or choose the plan again.',
    ],
    actionLabel: 'Open plan',
    actionPath: '/plan',
  };
}

export function planCancelledNotice(plan: PaidPlanId, paidUntil: Date | null): Notice {
  const name = PLANS[plan].name;
  const until = paidUntil?.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  return {
    subject: `Your ${name} plan is cancelled`,
    lines: [
      until
        ? `Your ${name} plan is cancelled and will not renew. You keep its limits until ${until}, then your business moves to the free Starter plan.`
        : `Your ${name} plan is cancelled. Your business is now on the free Starter plan.`,
      'You can choose a paid plan again at any time.',
    ],
    actionLabel: 'Open plan',
    actionPath: '/plan',
  };
}

/** The email job for one recipient of a notice. */
export function toNoticeEmail(
  to: { email: string; fullName: string },
  notice: Notice,
  webAppUrl: string,
): NoticeEmailJob {
  return {
    template: 'notice',
    to: to.email,
    data: {
      fullName: to.fullName,
      subject: notice.subject,
      lines: notice.lines,
      ...(notice.actionPath && notice.actionLabel
        ? {
            actionLabel: notice.actionLabel,
            actionUrl: new URL(notice.actionPath, webAppUrl).toString(),
          }
        : {}),
    },
  };
}
