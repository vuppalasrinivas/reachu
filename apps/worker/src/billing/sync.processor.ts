import { BILLING_CURRENCY, Prisma, type PrismaClient, type WhatsAppAccount } from '@wa/db';
import { WhatsAppApiError, type TokenCipher, type WhatsAppProvider } from '@wa/whatsapp';

/** Meta revises recent figures, so every sync re-reads this many days. */
export const BILLING_SYNC_DAYS = 35;

export type BillingSyncResult =
  { outcome: 'synced'; rows: number; reconciled: number } | { outcome: 'skipped'; reason: string };

/**
 * Fetches Meta's own cost figures (pricing analytics) for one direct Meta account, replaces the
 * stored figures for the window, and reconciles them with our estimated charges. Errors are
 * stored on the account for the billing page; outages throw so BullMQ retries.
 */
export async function syncBillingActuals(
  prisma: PrismaClient,
  providerFor: (account: WhatsAppAccount) => WhatsAppProvider,
  cipher: TokenCipher,
  accountId: string,
  businessId: string,
  now = new Date(),
): Promise<BillingSyncResult> {
  const account = await prisma.whatsAppAccount.findFirst({ where: { id: accountId, businessId } });
  if (!account) return { outcome: 'skipped', reason: 'account not found' };
  if (account.provider !== 'meta' || account.isSimulated) {
    return { outcome: 'skipped', reason: 'Meta figures are only available for Meta accounts' };
  }
  if (account.status === 'disconnected' || !account.accessTokenEncrypted) {
    return { outcome: 'skipped', reason: 'account disconnected' };
  }
  const provider = providerFor(account);
  if (!provider.getPricingAnalytics) return { outcome: 'skipped', reason: 'not supported' };

  const start = new Date(now.getTime() - BILLING_SYNC_DAYS * 86_400_000);
  let analytics;
  try {
    analytics = await provider.getPricingAnalytics(
      cipher.decrypt(account.accessTokenEncrypted),
      account.wabaId,
      { start, end: now },
    );
  } catch (err) {
    if (!(err instanceof WhatsAppApiError) || err.isRetryable) throw err;
    const reason = err.isUnsupportedForAccount
      ? 'Meta does not provide cost figures for this account (for example, a developer test account).'
      : `Meta refused the request: ${err.message}`;
    await prisma.whatsAppAccount.updateMany({
      where: { id: accountId, businessId },
      data: { billingSyncError: reason.slice(0, 300) },
    });
    return { outcome: 'skipped', reason };
  }

  // One row per Meta period, category, country and pricing type (merging any repeats).
  const rows = new Map<string, Prisma.BillingActualCreateManyInput>();
  for (const p of analytics.points) {
    const periodStart = new Date(p.start * 1000);
    const key = [p.start, p.pricingCategory, p.country, p.pricingType].join('|');
    const prev = rows.get(key);
    rows.set(key, {
      businessId,
      whatsappAccountId: accountId,
      periodStart,
      periodEnd: new Date(p.end * 1000),
      category: p.pricingCategory.slice(0, 50),
      market: p.country.slice(0, 2),
      pricingType: p.pricingType.slice(0, 50),
      volume: (prev ? Number(prev.volume) : 0) + p.volume,
      cost: new Prisma.Decimal(prev ? String(prev.cost) : 0).plus(p.cost),
      currency: analytics.currency,
      fetchedAt: now,
    });
  }

  const comparable = analytics.currency === BILLING_CURRENCY;
  const reconciled = await prisma.$transaction(async (tx) => {
    await tx.billingActual.deleteMany({
      where: { whatsappAccountId: accountId, periodStart: { gte: start } },
    });
    await tx.billingActual.createMany({ data: [...rows.values()] });
    await tx.whatsAppAccount.update({
      where: { id: accountId },
      data: {
        billingSyncedAt: now,
        billingSyncError: comparable
          ? null
          : analytics.currency
            ? `Meta reports this number's costs in ${analytics.currency}; only ${BILLING_CURRENCY} figures are compared with estimates.`
            : `Meta did not say which currency this number is billed in, so its figures are not compared with estimates.`,
      },
    });
    return reconcileCharges(tx, accountId, start, now);
  });
  return { outcome: 'synced', rows: rows.size, reconciled };
}

/**
 * Sets each charged message's actual cost from Meta's figures, but only where they agree with
 * ours: for a Meta period, category and country, Meta's billable (regular) volume must equal the
 * number of messages we estimate as charged in it. Then every one of them costs cost ÷ volume.
 * Anything else stays unreconciled rather than guessed. Only billing-currency figures are used.
 */
export async function reconcileCharges(
  tx: Prisma.TransactionClient,
  accountId: string,
  since: Date,
  now: Date,
): Promise<number> {
  await tx.messageCharge.updateMany({
    where: { whatsappAccountId: accountId, chargedAt: { gte: since }, reconciledAt: { not: null } },
    data: { actualCost: null, reconciledAt: null },
  });
  return tx.$executeRaw`
    WITH meta AS (
      SELECT period_start, period_end, category, market, sum(volume) AS volume, sum(cost) AS cost
      FROM billing_actuals
      WHERE whatsapp_account_id = ${accountId}::uuid AND period_start >= ${since}
        AND pricing_type = 'regular' AND currency = ${BILLING_CURRENCY}
      GROUP BY 1, 2, 3, 4
    ),
    ours AS (
      SELECT mc.id, meta.volume, meta.cost,
        count(*) OVER (PARTITION BY meta.period_start, meta.category, meta.market) AS n
      FROM message_charges mc
      JOIN meta ON mc.charged_at >= meta.period_start AND mc.charged_at < meta.period_end
        AND mc.category::text = meta.category AND mc.market = meta.market
      WHERE mc.whatsapp_account_id = ${accountId}::uuid AND mc.status = 'charged'
    )
    UPDATE message_charges mc
    SET actual_cost = ours.cost / ours.volume, reconciled_at = ${now}, updated_at = ${now}
    FROM ours
    WHERE mc.id = ours.id AND ours.volume > 0 AND ours.n = ours.volume`;
}

/** Accounts whose Meta figures are fetched by the scheduled sweep. */
export function billingSyncAccounts(prisma: PrismaClient) {
  return prisma.whatsAppAccount.findMany({
    where: {
      provider: 'meta',
      isSimulated: false,
      status: { not: 'disconnected' },
      accessTokenEncrypted: { not: null },
    },
    select: { id: true, businessId: true },
  });
}
