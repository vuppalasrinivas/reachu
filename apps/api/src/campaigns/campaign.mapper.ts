import type { CampaignRecipient, Message, Prisma } from '@wa/db';
import { emptyCostSummary } from '../billing/billing.service';
import type {
  CampaignAudience,
  CampaignCostSummaryDto,
  CampaignDto,
  CampaignRecipientDto,
  SkipReason,
  VariableMapping,
} from '@wa/shared';

export const campaignInclude = {
  template: { select: { id: true, name: true, language: true, category: true, status: true } },
  account: { select: { id: true, displayPhoneNumber: true, provider: true, isSimulated: true } },
  createdBy: { select: { id: true, fullName: true } },
} satisfies Prisma.CampaignInclude;

type CampaignRow = Prisma.CampaignGetPayload<{ include: typeof campaignInclude }>;

const iso = (d: Date | null) => d?.toISOString() ?? null;

export function toCampaignDto(
  c: CampaignRow,
  cost: CampaignCostSummaryDto = emptyCostSummary(),
): CampaignDto {
  const done = c.skippedCount + c.submittedCount + c.failedCount + c.cancelledCount;
  return {
    id: c.id,
    name: c.name,
    status: c.status,
    template: c.template,
    account: c.account,
    audience: c.audience as CampaignAudience,
    variableMapping: c.variableMapping as VariableMapping,
    headerMediaUrl: c.headerMediaUrl,
    counts: {
      recipients: c.recipientCount,
      pending: Math.max(0, c.recipientCount - done),
      submitted: c.submittedCount,
      failed: c.failedCount,
      skipped: c.skippedCount,
      cancelled: c.cancelledCount,
      delivered: c.deliveredCount,
      read: c.readCount,
      undelivered: c.undeliveredCount,
      replied: c.repliedCount,
      optedOut: c.optedOutCount,
    },
    estimatedCostPaise: c.estimatedCostPaise,
    cost,
    failureReason: c.failureReason,
    createdBy: c.createdBy,
    scheduledAt: iso(c.scheduledAt),
    startedAt: iso(c.startedAt),
    completedAt: iso(c.completedAt),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export type RecipientRow = CampaignRecipient & {
  contact: { firstName: string | null; lastName: string | null };
  message: Pick<Message, 'status' | 'deliveredAt' | 'readAt' | 'errorCode' | 'errorTitle'> | null;
};

export const recipientInclude = {
  contact: { select: { firstName: true, lastName: true } },
  message: {
    select: { status: true, deliveredAt: true, readAt: true, errorCode: true, errorTitle: true },
  },
} satisfies Prisma.CampaignRecipientInclude;

export function toRecipientDto(r: RecipientRow): CampaignRecipientDto {
  return {
    id: r.id,
    contactId: r.contactId,
    name: [r.contact.firstName, r.contact.lastName].filter(Boolean).join(' '),
    phone: r.phoneE164,
    status: r.status,
    skipReason: r.skipReason as SkipReason | null,
    errorCode: r.lastErrorCode,
    errorMessage: r.lastErrorMessage,
    attempts: r.attempts,
    submittedAt: iso(r.submittedAt),
    delivery: r.message
      ? {
          status: r.message.status,
          deliveredAt: iso(r.message.deliveredAt),
          readAt: iso(r.message.readAt),
          errorCode: r.message.errorCode,
          errorTitle: r.message.errorTitle,
        }
      : null,
    repliedAt: iso(r.repliedAt),
    lastReply:
      r.lastReplyText !== null && r.lastReplyAt
        ? { text: r.lastReplyText, at: r.lastReplyAt.toISOString() }
        : null,
    updatedAt: r.updatedAt.toISOString(),
  };
}
