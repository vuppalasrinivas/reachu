import { audiencePage, type PrismaClient } from '@wa/db';
import {
  campaignFailedNotice,
  consentCategoryFor,
  resolveVariables,
  type CampaignAudience,
  type VariableMapping,
} from '@wa/shared';
import { noNotify, type Notify } from '../notify';
import { campaignBlocker, completeIfDone, type EnqueueSends } from './common';

const PAGE = 1000;
/** A queued campaign whose dispatch job never ran (e.g. Redis was down) is retried after this. */
const STUCK_QUEUED_MS = 2 * 60_000;

export type DispatchResult =
  | { outcome: 'dispatched'; recipients: number; queued: number; skipped: number }
  | { outcome: 'failed'; reason: string }
  | { outcome: 'ignored'; status: string };

/**
 * Expands a campaign's audience into `campaign_recipients` (eligible → queued, others →
 * skipped with a reason) and queues one send job per eligible recipient.
 *
 * Idempotent: recipients are unique per (campaign, contact), counters are recomputed from the
 * rows, and send jobs carry a per-recipient job id, so a retry after a crash finishes the work
 * without duplicates. All recipients are inserted before any send is queued, so a fast send
 * job cannot see an empty queue and complete the campaign early.
 */
export async function dispatchCampaign(
  prisma: PrismaClient,
  enqueue: EnqueueSends,
  campaignId: string,
  businessId: string,
  notify: Notify = noNotify,
): Promise<DispatchResult> {
  const claimed = await prisma.campaign.updateMany({
    where: { id: campaignId, businessId, status: { in: ['queued', 'scheduled'] } },
    data: { status: 'sending', startedAt: new Date() },
  });
  const c = await prisma.campaign.findFirst({
    where: { id: campaignId, businessId },
    include: { template: true, account: true },
  });
  if (!c) return { outcome: 'ignored', status: 'missing' };
  // Not ours to run (cancelled, paused, already finished), unless this is a retry mid-dispatch.
  if (claimed.count === 0 && c.status !== 'sending')
    return { outcome: 'ignored', status: c.status };

  const blocker = campaignBlocker(c);
  if (blocker) {
    const { count } = await prisma.campaign.updateMany({
      where: { id: campaignId, status: 'sending' },
      data: { status: 'failed', failureReason: blocker, completedAt: new Date() },
    });
    if (count) await notify(businessId, campaignFailedNotice({ ...c, reason: blocker }));
    return { outcome: 'failed', reason: blocker };
  }

  const audience = c.audience as CampaignAudience;
  const mapping = c.variableMapping as VariableMapping;
  let after: string | null = null;
  for (;;) {
    const rows = await audiencePage(
      prisma,
      businessId,
      audience,
      consentCategoryFor(c.template.category),
      after,
      PAGE,
    );
    if (rows.length === 0) break;
    after = rows[rows.length - 1]!.id;
    await prisma.campaignRecipient.createMany({
      data: rows.map((r) => {
        const eligible = r.reason === 'eligible';
        return {
          businessId,
          campaignId,
          contactId: r.id,
          phoneE164: r.phoneE164,
          variables: eligible ? resolveVariables(mapping, r) : {},
          status: eligible ? ('queued' as const) : ('skipped' as const),
          skipReason: eligible ? null : r.reason,
        };
      }),
      skipDuplicates: true,
    });
    if (rows.length < PAGE) break;
  }

  const counts = await recountRecipients(prisma, campaignId);
  const queued = await enqueueWaiting(prisma, enqueue, campaignId, businessId, 'd');
  await completeIfDone(prisma, campaignId, notify);
  return { outcome: 'dispatched', recipients: counts.total, queued, skipped: counts.skipped };
}

/** Re-queues the waiting recipients of a resumed campaign. */
export async function resumeCampaign(
  prisma: PrismaClient,
  enqueue: EnqueueSends,
  campaignId: string,
  businessId: string,
  notify: Notify = noNotify,
): Promise<{ queued: number }> {
  const c = await prisma.campaign.findFirst({ where: { id: campaignId, businessId } });
  if (c?.status !== 'sending') return { queued: 0 };
  // A fresh suffix: jobs from before the pause may still be retained under their old ids.
  const queued = await enqueueWaiting(prisma, enqueue, campaignId, businessId, `r${Date.now()}`);
  await completeIfDone(prisma, campaignId, notify);
  return { queued };
}

/**
 * Finds scheduled campaigns that are due, and queued campaigns whose dispatch never started,
 * and queues their dispatch. The dispatch job id is per campaign, so repeats collapse.
 */
export async function sweepCampaigns(
  prisma: PrismaClient,
  enqueueDispatch: (c: { id: string; businessId: string }) => Promise<void>,
  now = new Date(),
): Promise<number> {
  const due = await prisma.campaign.findMany({
    where: {
      OR: [
        { status: 'scheduled', scheduledAt: { lte: now } },
        { status: 'queued', updatedAt: { lte: new Date(now.getTime() - STUCK_QUEUED_MS) } },
      ],
    },
    select: { id: true, businessId: true },
    orderBy: { scheduledAt: 'asc' },
    take: 100,
  });
  for (const c of due) await enqueueDispatch(c);
  return due.length;
}

async function recountRecipients(prisma: PrismaClient, campaignId: string) {
  const rows = await prisma.campaignRecipient.groupBy({
    by: ['status'],
    where: { campaignId },
    _count: { _all: true },
  });
  const n = (s: string) => rows.find((r) => r.status === s)?._count._all ?? 0;
  const total = rows.reduce((sum, r) => sum + r._count._all, 0);
  const counts = {
    total,
    skipped: n('skipped'),
    submitted: n('submitted'),
    failed: n('failed'),
    cancelled: n('cancelled'),
  };
  await prisma.campaign.update({
    where: { id: campaignId },
    data: {
      recipientCount: counts.total,
      skippedCount: counts.skipped,
      submittedCount: counts.submitted,
      failedCount: counts.failed,
      cancelledCount: counts.cancelled,
    },
  });
  return counts;
}

async function enqueueWaiting(
  prisma: PrismaClient,
  enqueue: EnqueueSends,
  campaignId: string,
  businessId: string,
  suffix: string,
): Promise<number> {
  let after: string | undefined;
  let total = 0;
  for (;;) {
    const batch = await prisma.campaignRecipient.findMany({
      where: { campaignId, status: 'queued', ...(after ? { id: { gt: after } } : {}) },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: PAGE,
    });
    if (batch.length === 0) return total;
    await enqueue(
      batch.map((r) => ({
        jobId: `send-${r.id}-${suffix}`,
        recipientId: r.id,
        campaignId,
        businessId,
      })),
    );
    total += batch.length;
    after = batch[batch.length - 1]!.id;
    if (batch.length < PAGE) return total;
  }
}
