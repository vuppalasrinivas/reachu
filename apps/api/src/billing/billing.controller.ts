import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  billingPeriodQuerySchema,
  taxOn,
  type BillingOverviewDto,
  type BillingPeriodQuery,
  type CampaignCostDto,
} from '@wa/shared';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { MinRole } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { csvRow } from '../common/utils/csv';
import { BillingService } from './billing.service';

const UUID = new ParseUUIDPipe({ version: '7' });

/** First line of every export, so a forwarded file still says what it is. */
const ESTIMATE_NOTICE =
  'Estimated from Meta rate cards; not a Meta invoice. meta_reported values come from Meta pricing analytics (approximate).';

const iso = (d: Date | null) => d?.toISOString() ?? '';
const money = (n: number | null) => (n === null ? '' : n.toFixed(4));

function sendCsv(res: Response, filename: string, lines: string[]): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('﻿' + lines.join(''));
}

/**
 * Usage & billing: estimates from rate cards and Meta's own figures where available. Any member
 * can view (the same numbers appear on campaigns); fetching Meta's figures needs an admin.
 */
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly audit: AuditService,
  ) {}

  @Get('overview')
  overview(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(billingPeriodQuerySchema)) q: BillingPeriodQuery,
  ): Promise<BillingOverviewDto> {
    return this.billing.overview(user.businessId, q.months);
  }

  /** Campaign cost report for the period: one row per campaign with charges in it. */
  @Get('export')
  async exportPeriod(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(billingPeriodQuerySchema)) q: BillingPeriodQuery,
    @ReqContext() ctx: RequestContext,
    @Res() res: Response,
  ): Promise<void> {
    const { since, gstRateBps, rows } = await this.billing.periodReport(user.businessId, q.months);
    const gst = (n: number | null) =>
      n === null || gstRateBps === null ? null : taxOn(n, gstRateBps);
    const lines = [
      csvRow([ESTIMATE_NOTICE]),
      csvRow([
        'campaign_id',
        'campaign_name',
        'status',
        'started_at',
        'charged_messages',
        'currency',
        'estimated_cost_excl_gst',
        'estimated_gst',
        'estimated_total_incl_gst',
        'meta_reported_cost_excl_gst',
        'reconciled_messages',
      ]),
      ...rows.map((r) =>
        csvRow([
          r.id,
          r.name,
          r.status,
          iso(r.startedAt),
          r.charged,
          'INR',
          money(r.estimated),
          money(gst(r.estimated)),
          money(r.estimated + (gst(r.estimated) ?? 0)),
          money(r.actual),
          r.reconciled,
        ]),
      ),
    ];
    sendCsv(res, `campaign-costs-since-${since.toISOString().slice(0, 7)}.csv`, lines);
    await this.audit.record({
      action: 'billing.export',
      businessId: user.businessId,
      userId: user.userId,
      metadata: { months: q.months, campaigns: rows.length },
      context: ctx,
    });
  }

  @Get('campaigns/:id')
  campaign(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<CampaignCostDto> {
    return this.billing.campaignCost(user.businessId, id);
  }

  /** One row per message. Holds ids only: no phone numbers or names. */
  @Get('campaigns/:id/export')
  async exportCampaign(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
    @Res() res: Response,
  ): Promise<void> {
    const { campaign, gstRateBps, rows } = await this.billing.chargeExport(user.businessId, id);
    const lines = [
      csvRow([ESTIMATE_NOTICE]),
      csvRow([
        'campaign_id',
        'message_id',
        'recipient_id',
        'category',
        'charge_status',
        'recipient_country',
        'pricing_version',
        'rate',
        'currency',
        'estimated_cost_excl_gst',
        'estimated_gst',
        'meta_reported_cost_excl_gst',
        'sent_at',
        'delivered_at',
        'reconciled_at',
      ]),
      ...rows.map((r) =>
        csvRow([
          campaign.id,
          r.messageId,
          r.recipientId,
          r.category,
          r.status,
          r.market,
          r.version,
          r.rate,
          r.currency,
          r.estimatedCost,
          gstRateBps === null ? '' : money(taxOn(Number(r.estimatedCost), gstRateBps)),
          r.actualCost,
          iso(r.sentAt),
          iso(r.chargedAt),
          iso(r.reconciledAt),
        ]),
      ),
    ];
    sendCsv(res, `campaign-cost-${campaign.id}.csv`, lines);
    await this.audit.record({
      action: 'billing.campaign_export',
      businessId: user.businessId,
      userId: user.userId,
      entityType: 'campaign',
      entityId: campaign.id,
      metadata: { rows: rows.length },
      context: ctx,
    });
  }

  /** Fetches Meta's figures now, instead of waiting for the next scheduled fetch. */
  @Post('sync')
  @HttpCode(202)
  @MinRole('admin')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async sync(
    @CurrentUser() user: AuthUser,
    @ReqContext() ctx: RequestContext,
  ): Promise<{ queued: number }> {
    const result = await this.billing.requestSync(user.businessId);
    await this.audit.record({
      action: 'billing.sync_requested',
      businessId: user.businessId,
      userId: user.userId,
      metadata: result,
      context: ctx,
    });
    return result;
  }
}
