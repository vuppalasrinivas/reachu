import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { BILLING_CURRENCY } from '@wa/db';
import {
  TEMPLATE_CATEGORIES,
  gstRateBpsFor,
  taxOn,
  type ActualsSourceDto,
  type BillingOverviewDto,
  type BillingSyncJob,
  type CampaignCostDto,
  type CampaignCostLineDto,
  type CampaignCostSummaryDto,
  type CampaignStatus,
  type RateCardDto,
  type TemplateCategory,
  type WaAccountProvider,
} from '@wa/shared';
import type { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { BILLING_SYNC_QUEUE } from '../queue/queue.module';

const zeroByCategory = () =>
  Object.fromEntries(TEMPLATE_CATEGORIES.map((c) => [c, 0])) as Record<TemplateCategory, number>;

/** A campaign with no messages sent yet. */
export const emptyCostSummary = (): CampaignCostSummaryDto => ({
  currency: BILLING_CURRENCY,
  estimated: 0,
  chargedMessages: 0,
  pendingMessages: 0,
  actual: null,
  reconciledMessages: 0,
});

type AccountRow = {
  id: string;
  displayPhoneNumber: string;
  provider: WaAccountProvider;
  isSimulated: boolean;
  billingSyncedAt: Date | null;
  billingSyncError: string | null;
};

function toActualsSource(a: AccountRow): ActualsSourceDto {
  const supported = a.provider === 'meta' && !a.isSimulated;
  return {
    accountId: a.id,
    displayPhoneNumber: a.displayPhoneNumber,
    provider: a.provider,
    isSimulated: a.isSimulated,
    supported,
    syncedAt: a.billingSyncedAt?.toISOString() ?? null,
    error: supported
      ? a.billingSyncError
      : a.isSimulated
        ? 'Simulated number: nothing is billed.'
        : 'Meta’s figures are not available through Wati. Wati bills you directly.',
  };
}

const accountSelect = {
  id: true,
  displayPhoneNumber: true,
  provider: true,
  isSimulated: true,
  billingSyncedAt: true,
  billingSyncError: true,
} as const;

/** Per-campaign rows for the CSV report. */
export interface CampaignCostReportRow {
  id: string;
  name: string;
  status: CampaignStatus;
  startedAt: Date | null;
  charged: number;
  estimated: number;
  actual: number | null;
  reconciled: number;
}

/** Per-message rows for a campaign's CSV export. No phone numbers or names. */
export interface ChargeExportRow {
  messageId: string | null;
  recipientId: string | null;
  category: string;
  status: string;
  market: string | null;
  version: string | null;
  rate: string | null;
  currency: string;
  estimatedCost: string;
  actualCost: string | null;
  sentAt: Date;
  chargedAt: Date | null;
  reconciledAt: Date | null;
}

/**
 * Usage & billing reports. Every query filters by the caller's businessId. Amounts are estimates
 * from rate cards, plus Meta's own figures where fetched; none of them is an invoice.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(BILLING_SYNC_QUEUE) private readonly syncQueue: Queue<BillingSyncJob>,
  ) {}

  /** Cost summaries for the given campaigns of one business (campaigns list and detail). */
  async summaries(
    businessId: string,
    campaignIds: string[],
  ): Promise<Map<string, CampaignCostSummaryDto>> {
    const out = new Map<string, CampaignCostSummaryDto>();
    if (campaignIds.length === 0) return out;
    const rows = await this.prisma.$queryRaw<
      {
        campaign_id: string;
        estimated: number;
        charged: number;
        pending: number;
        actual: number | null;
        reconciled: number;
      }[]
    >`
      SELECT campaign_id,
        sum(estimated_cost)::float8 AS estimated,
        count(*) FILTER (WHERE status = 'charged')::int AS charged,
        count(*) FILTER (WHERE status = 'pending')::int AS pending,
        sum(actual_cost)::float8 AS actual,
        count(reconciled_at)::int AS reconciled
      FROM message_charges
      WHERE business_id = ${businessId}::uuid AND campaign_id = ANY(${campaignIds}::uuid[])
      GROUP BY campaign_id`;
    for (const r of rows) {
      out.set(r.campaign_id, {
        currency: BILLING_CURRENCY,
        estimated: r.estimated,
        chargedMessages: r.charged,
        pendingMessages: r.pending,
        actual: r.reconciled > 0 ? r.actual : null,
        reconciledMessages: r.reconciled,
      });
    }
    return out;
  }

  async campaignCost(businessId: string, campaignId: string): Promise<CampaignCostDto> {
    const c = await this.prisma.campaign.findFirst({
      where: { id: campaignId, businessId },
      include: {
        template: { select: { name: true } },
        account: { select: accountSelect },
        business: { select: { countryCode: true } },
      },
    });
    if (!c) throw new NotFoundException('Campaign not found');

    const rows = await this.prisma.$queryRaw<
      {
        category: TemplateCategory;
        version: string | null;
        rate: number | null;
        charged: number;
        free: number;
        not_charged: number;
        pending: number;
        simulated: number;
        estimated: number;
        actual: number | null;
        reconciled: number;
        variance: number | null;
        pending_up_to: number;
        unpriced: number;
      }[]
    >`
      SELECT mc.category::text AS category, rc.version, mc.rate::float8 AS rate,
        count(*) FILTER (WHERE mc.status = 'charged')::int AS charged,
        count(*) FILTER (WHERE mc.status = 'free')::int AS free,
        count(*) FILTER (WHERE mc.status = 'not_charged')::int AS not_charged,
        count(*) FILTER (WHERE mc.status = 'pending')::int AS pending,
        count(*) FILTER (WHERE mc.status = 'simulated')::int AS simulated,
        sum(mc.estimated_cost)::float8 AS estimated,
        sum(mc.actual_cost)::float8 AS actual,
        count(mc.reconciled_at)::int AS reconciled,
        sum(mc.actual_cost - mc.estimated_cost)::float8 AS variance,
        coalesce(sum(mc.rate) FILTER (WHERE mc.status = 'pending'), 0)::float8 AS pending_up_to,
        count(*) FILTER (WHERE mc.status = 'charged' AND mc.rate IS NULL)::int AS unpriced
      FROM message_charges mc
      LEFT JOIN rate_cards rc ON rc.id = mc.rate_card_id
      WHERE mc.business_id = ${businessId}::uuid AND mc.campaign_id = ${campaignId}::uuid
      GROUP BY 1, 2, 3
      ORDER BY 1, 2`;

    const lines: CampaignCostLineDto[] = rows.map((r) => ({
      category: r.category,
      version: r.version,
      rate: r.rate,
      charged: r.charged,
      free: r.free,
      notCharged: r.not_charged,
      pending: r.pending,
      simulated: r.simulated,
      estimated: r.estimated,
      actual: r.reconciled > 0 ? r.actual : null,
      reconciled: r.reconciled,
    }));
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
    const estimated = sum((r) => r.estimated);
    const reconciled = sum((r) => r.reconciled);
    const actual = reconciled > 0 ? sum((r) => r.actual ?? 0) : null;
    const gstRateBps = gstRateBpsFor(c.business.countryCode);
    const gst = gstRateBps === null ? null : taxOn(estimated, gstRateBps);

    return {
      campaign: {
        id: c.id,
        name: c.name,
        status: c.status,
        templateName: c.template.name,
        startedAt: c.startedAt?.toISOString() ?? null,
        completedAt: c.completedAt?.toISOString() ?? null,
      },
      currency: BILLING_CURRENCY,
      gstRateBps,
      messages: {
        sent: c.submittedCount,
        delivered: c.deliveredCount,
        read: c.readCount,
        failed: c.failedCount + c.undeliveredCount,
      },
      lines,
      totals: {
        estimated,
        gst,
        estimatedWithGst: estimated + (gst ?? 0),
        chargedMessages: sum((r) => r.charged),
        pendingMessages: sum((r) => r.pending),
        pendingUpTo: sum((r) => r.pending_up_to),
        unpricedMessages: sum((r) => r.unpriced),
        actual,
        actualGst: actual === null || gstRateBps === null ? null : taxOn(actual, gstRateBps),
        reconciledMessages: reconciled,
        variance: reconciled > 0 ? sum((r) => r.variance ?? 0) : null,
      },
      actualsSource: toActualsSource(c.account),
    };
  }

  /** Start of the period: the first day of the month `months - 1` months ago, business time. */
  private async period(businessId: string, months: number) {
    const b = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true, countryCode: true },
    });
    const [{ since }] = await this.prisma.$queryRaw<[{ since: Date }]>`
      SELECT ((date_trunc('month', now() AT TIME ZONE ${b.timezone})
        - make_interval(months => ${months - 1}::int)) AT TIME ZONE ${b.timezone}) AS since`;
    return { ...b, since };
  }

  async overview(businessId: string, months: number): Promise<BillingOverviewDto> {
    const { timezone, countryCode, since } = await this.period(businessId, months);

    const [monthKeys, byMonth, metaByMonth, pending, campaigns, accounts, cards] =
      await Promise.all([
        this.prisma.$queryRaw<{ month: string }[]>`
          SELECT to_char(m, 'YYYY-MM') AS month
          FROM generate_series(date_trunc('month', ${since}::timestamptz AT TIME ZONE ${timezone}),
                               date_trunc('month', now() AT TIME ZONE ${timezone}),
                               interval '1 month') AS m`,
        this.prisma.$queryRaw<
          { month: string; category: TemplateCategory; n: number; estimated: number }[]
        >`
          SELECT to_char(date_trunc('month', charged_at AT TIME ZONE ${timezone}), 'YYYY-MM') AS month,
            category::text AS category, count(*)::int AS n, sum(estimated_cost)::float8 AS estimated
          FROM message_charges
          WHERE business_id = ${businessId}::uuid AND status = 'charged' AND charged_at >= ${since}
          GROUP BY 1, 2`,
        this.prisma.$queryRaw<{ month: string; cost: number }[]>`
          SELECT to_char(date_trunc('month', period_start AT TIME ZONE ${timezone}), 'YYYY-MM') AS month,
            sum(cost)::float8 AS cost
          FROM billing_actuals
          WHERE business_id = ${businessId}::uuid AND period_start >= ${since}
            AND currency = ${BILLING_CURRENCY}
          GROUP BY 1`,
        this.prisma.$queryRaw<[{ n: number; up_to: number }]>`
          SELECT count(*)::int AS n, coalesce(sum(rate), 0)::float8 AS up_to
          FROM message_charges
          WHERE business_id = ${businessId}::uuid AND status = 'pending' AND sent_at >= ${since}`,
        this.campaignReport(businessId, since, 20),
        this.prisma.whatsAppAccount.findMany({
          where: { businessId },
          select: accountSelect,
          orderBy: { createdAt: 'asc' },
        }),
        this.currentRateCards(),
      ]);

    const metaMap = new Map(metaByMonth.map((m) => [m.month, m.cost]));
    const monthly = monthKeys.map(({ month }) => {
      const byCategory = zeroByCategory();
      let chargedMessages = 0;
      for (const r of byMonth.filter((x) => x.month === month)) {
        byCategory[r.category] = r.estimated;
        chargedMessages += r.n;
      }
      return {
        month,
        byCategory,
        estimated: Object.values(byCategory).reduce((a, b) => a + b, 0),
        chargedMessages,
        metaReported: metaMap.get(month) ?? null,
      };
    });
    const categories = TEMPLATE_CATEGORIES.map((category) => ({
      category,
      chargedMessages: byMonth.filter((r) => r.category === category).reduce((n, r) => n + r.n, 0),
      estimated: byMonth
        .filter((r) => r.category === category)
        .reduce((n, r) => n + r.estimated, 0),
    }));
    const estimated = categories.reduce((n, c) => n + c.estimated, 0);
    const gstRateBps = gstRateBpsFor(countryCode);
    const gst = gstRateBps === null ? null : taxOn(estimated, gstRateBps);

    return {
      currency: BILLING_CURRENCY,
      timezone,
      months,
      gstRateBps,
      monthly,
      totals: {
        estimated,
        gst,
        estimatedWithGst: estimated + (gst ?? 0),
        chargedMessages: categories.reduce((n, c) => n + c.chargedMessages, 0),
        pendingMessages: pending[0].n,
        pendingUpTo: pending[0].up_to,
        metaReported: metaByMonth.length ? metaByMonth.reduce((n, m) => n + m.cost, 0) : null,
      },
      categories,
      campaigns: campaigns.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        startedAt: c.startedAt?.toISOString() ?? null,
        chargedMessages: c.charged,
        estimated: c.estimated,
        actual: c.actual,
        reconciledMessages: c.reconciled,
      })),
      actualsSources: accounts.map(toActualsSource),
      rateCards: cards,
    };
  }

  /** Campaigns with charges since `since`, highest estimated spend first. */
  private async campaignReport(
    businessId: string,
    since: Date,
    limit?: number,
  ): Promise<CampaignCostReportRow[]> {
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        name: string;
        status: CampaignStatus;
        started_at: Date | null;
        charged: number;
        estimated: number;
        actual: number | null;
        reconciled: number;
      }[]
    >`
      SELECT c.id, c.name, c.status::text AS status, c.started_at,
        count(*)::int AS charged, sum(mc.estimated_cost)::float8 AS estimated,
        sum(mc.actual_cost)::float8 AS actual, count(mc.reconciled_at)::int AS reconciled
      FROM message_charges mc
      JOIN campaigns c ON c.id = mc.campaign_id AND c.business_id = mc.business_id
      WHERE mc.business_id = ${businessId}::uuid AND mc.status = 'charged'
        AND mc.charged_at >= ${since}
      GROUP BY c.id
      ORDER BY estimated DESC, c.started_at DESC NULLS LAST
      LIMIT ${limit ?? null}`;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      startedAt: r.started_at,
      charged: r.charged,
      estimated: r.estimated,
      actual: r.reconciled > 0 ? r.actual : null,
      reconciled: r.reconciled,
    }));
  }

  /** All campaigns with charges in the period, for the CSV report. */
  async periodReport(businessId: string, months: number) {
    const { since, countryCode } = await this.period(businessId, months);
    return {
      since,
      gstRateBps: gstRateBpsFor(countryCode),
      rows: await this.campaignReport(businessId, since),
    };
  }

  async chargeExport(businessId: string, campaignId: string) {
    const c = await this.prisma.campaign.findFirst({
      where: { id: campaignId, businessId },
      select: { id: true, name: true, business: { select: { countryCode: true } } },
    });
    if (!c) throw new NotFoundException('Campaign not found');
    const rows = await this.prisma.$queryRaw<ChargeExportRow[]>`
      SELECT mc.message_id AS "messageId", mc.campaign_recipient_id AS "recipientId",
        mc.category::text AS category, mc.status::text AS status, mc.market, rc.version,
        mc.rate::text AS rate, mc.currency, mc.estimated_cost::text AS "estimatedCost",
        mc.actual_cost::text AS "actualCost", mc.sent_at AS "sentAt",
        mc.charged_at AS "chargedAt", mc.reconciled_at AS "reconciledAt"
      FROM message_charges mc
      LEFT JOIN rate_cards rc ON rc.id = mc.rate_card_id
      WHERE mc.business_id = ${businessId}::uuid AND mc.campaign_id = ${campaignId}::uuid
      ORDER BY mc.sent_at, mc.id`;
    return { campaign: c, gstRateBps: gstRateBpsFor(c.business.countryCode), rows };
  }

  private async currentRateCards(): Promise<RateCardDto[]> {
    const cards = await this.prisma.$queryRaw<
      {
        version: string;
        market: string;
        currency: string;
        effective_from: Date;
        marketing: number;
        utility: number;
        authentication: number;
      }[]
    >`
      SELECT DISTINCT ON (market) version, market, currency, effective_from,
        marketing_rate::float8 AS marketing, utility_rate::float8 AS utility,
        authentication_rate::float8 AS authentication
      FROM rate_cards
      WHERE currency = ${BILLING_CURRENCY} AND effective_from <= now()
      ORDER BY market, effective_from DESC`;
    return cards.map((c) => ({
      version: c.version,
      market: c.market,
      currency: c.currency,
      effectiveFrom: c.effective_from.toISOString(),
      rates: { marketing: c.marketing, utility: c.utility, authentication: c.authentication },
    }));
  }

  /** Queues a fetch of Meta's figures for each of the business's direct Meta numbers. */
  async requestSync(businessId: string): Promise<{ queued: number }> {
    const accounts = await this.prisma.whatsAppAccount.findMany({
      where: {
        businessId,
        provider: 'meta',
        isSimulated: false,
        status: { not: 'disconnected' },
        accessTokenEncrypted: { not: null },
      },
      select: { id: true },
    });
    const minute = Math.floor(Date.now() / 60_000);
    await this.syncQueue.addBulk(
      accounts.map((a) => ({
        name: 'account',
        data: { kind: 'account' as const, accountId: a.id, businessId },
        opts: { jobId: `billing-${a.id}-m${minute}` },
      })),
    );
    return { queued: accounts.length };
  }
}
