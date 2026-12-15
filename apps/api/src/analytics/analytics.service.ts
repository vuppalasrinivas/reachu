import { Injectable, NotFoundException } from '@nestjs/common';
import {
  SKIP_REASONS,
  type AnalyticsOverviewDto,
  type CampaignReportDto,
  type SkipReason,
} from '@wa/shared';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Reporting is tenant-scoped like everything else: every query filters by the caller's
 * businessId. Days are calendar days in the business's timezone.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(businessId: string, days: number): Promise<AnalyticsOverviewDto> {
    const { timezone } = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true },
    });
    const [bounds] = await this.prisma.$queryRaw<[{ since: Date }]>`
      SELECT ((date_trunc('day', now() AT TIME ZONE ${timezone}) - make_interval(days => ${days - 1}::int))
        AT TIME ZONE ${timezone}) AS since`;
    const { since } = bounds;

    const daily = await this.prisma.$queryRaw<AnalyticsOverviewDto['daily']>`
      WITH sent AS (
        SELECT (submitted_at AT TIME ZONE ${timezone})::date AS day, status
        FROM messages
        WHERE business_id = ${businessId}::uuid AND submitted_at >= ${since}
      ),
      days AS (
        SELECT generate_series((${since}::timestamptz AT TIME ZONE ${timezone})::date,
                               (now() AT TIME ZONE ${timezone})::date, interval '1 day')::date AS day
      )
      SELECT to_char(days.day, 'YYYY-MM-DD') AS date,
        count(sent.day)::int AS submitted,
        count(sent.day) FILTER (WHERE sent.status IN ('delivered', 'read'))::int AS delivered,
        count(sent.day) FILTER (WHERE sent.status = 'read')::int AS read,
        count(sent.day) FILTER (WHERE sent.status = 'failed')::int AS undelivered
      FROM days LEFT JOIN sent ON sent.day = days.day
      GROUP BY days.day ORDER BY days.day`;

    const [campaigns, sendFailed, replied, optedOut, top] = await Promise.all([
      this.prisma.campaign.count({ where: { businessId, startedAt: { gte: since } } }),
      this.prisma.campaignRecipient.count({
        where: { businessId, status: 'failed', updatedAt: { gte: since } },
      }),
      this.prisma.campaignRecipient.count({ where: { businessId, repliedAt: { gte: since } } }),
      this.prisma.suppressionEntry.count({
        where: { businessId, reason: 'opt_out_keyword', createdAt: { gte: since } },
      }),
      this.prisma.campaign.findMany({
        where: { businessId, startedAt: { gte: since } },
        orderBy: [{ submittedCount: 'desc' }, { startedAt: 'desc' }],
        take: 5,
        select: {
          id: true,
          name: true,
          status: true,
          startedAt: true,
          submittedCount: true,
          deliveredCount: true,
          readCount: true,
          repliedCount: true,
        },
      }),
    ]);

    const sum = (k: 'submitted' | 'delivered' | 'read' | 'undelivered') =>
      daily.reduce((n, d) => n + d[k], 0);
    const submitted = sum('submitted');
    const delivered = sum('delivered');
    const undelivered = sum('undelivered');
    return {
      days,
      timezone,
      totals: {
        campaigns,
        submitted,
        delivered,
        read: sum('read'),
        undelivered,
        awaitingReport: submitted - delivered - undelivered,
        sendFailed,
        replied,
        optedOut,
      },
      daily,
      topCampaigns: top.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        startedAt: c.startedAt?.toISOString() ?? null,
        submitted: c.submittedCount,
        delivered: c.deliveredCount,
        read: c.readCount,
        replied: c.repliedCount,
      })),
    };
  }

  async campaignReport(businessId: string, campaignId: string): Promise<CampaignReportDto> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, businessId },
      select: { id: true },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');

    const [skips, sendFailures, deliveryFailures] = await Promise.all([
      this.prisma.campaignRecipient.groupBy({
        by: ['skipReason'],
        where: { campaignId, businessId, status: 'skipped' },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ code: string | null; title: string | null; count: number }[]>`
        SELECT last_error_code AS code, min(last_error_message) AS title, count(*)::int AS count
        FROM campaign_recipients
        WHERE campaign_id = ${campaignId}::uuid AND business_id = ${businessId}::uuid
          AND status = 'failed'
        GROUP BY last_error_code`,
      this.prisma.$queryRaw<{ code: string | null; title: string | null; count: number }[]>`
        SELECT m.error_code AS code, min(m.error_title) AS title, count(*)::int AS count
        FROM messages m JOIN campaign_recipients r ON r.id = m.campaign_recipient_id
        WHERE r.campaign_id = ${campaignId}::uuid AND m.business_id = ${businessId}::uuid
          AND m.status = 'failed'
        GROUP BY m.error_code`,
    ]);

    const skipped = Object.fromEntries(SKIP_REASONS.map((r) => [r, 0])) as Record<
      SkipReason,
      number
    >;
    for (const s of skips) {
      if (s.skipReason && s.skipReason in skipped) {
        skipped[s.skipReason as SkipReason] = s._count._all;
      }
    }
    const failures = [
      ...sendFailures.map((f) => ({ stage: 'send' as const, ...f })),
      ...deliveryFailures.map((f) => ({ stage: 'delivery' as const, ...f })),
    ]
      .map((f) => ({ ...f, title: f.title ?? 'Unknown error' }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return { campaignId, skipped, failures };
  }
}
