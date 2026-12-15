import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createPrismaClient, type PrismaClient, type WhatsAppAccount } from '@wa/db';
import {
  WhatsAppApiError,
  createTokenCipher,
  type PricingAnalytics,
  type PricingDataPoint,
  type WhatsAppProvider,
} from '@wa/whatsapp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { syncBillingActuals } from './sync.processor';

config({ path: resolve(__dirname, '../../../../.env'), quiet: true });
const cipher = createTokenCipher(Buffer.alloc(32, 9).toString('base64'));
let prisma: PrismaClient;
let businessId: string;
let account: WhatsAppAccount;
let campaignId: string;

const NOW = new Date('2026-12-15T12:00:00Z');
/** Meta's day for 14 Dec, starting at 08:00 UTC (not midnight) to prove we use its boundaries. */
const DAY_START = new Date('2026-12-14T08:00:00Z');
const DAY_END = new Date('2026-12-15T08:00:00Z');
const secs = (d: Date) => Math.floor(d.getTime() / 1000);

function point(over: Partial<PricingDataPoint>): PricingDataPoint {
  return {
    start: secs(DAY_START),
    end: secs(DAY_END),
    country: 'IN',
    pricingType: 'regular',
    pricingCategory: 'marketing',
    volume: 0,
    cost: 0,
    ...over,
  };
}

function providerReturning(result: PricingAnalytics | Error) {
  const calls: { start: Date; end: Date }[] = [];
  const provider = {
    kind: 'meta',
    getPricingAnalytics: async (_t: string, _w: string, range: { start: Date; end: Date }) => {
      calls.push(range);
      if (result instanceof Error) throw result;
      return result;
    },
  } as unknown as WhatsAppProvider;
  return { providerFor: () => provider, calls };
}

beforeAll(async () => {
  prisma = createPrismaClient(process.env.DATABASE_URL_TEST!);
  const biz = await prisma.business.create({
    data: { name: 'Billing Test', slug: `billing-test-${Date.now()}`, category: 'retail' },
  });
  businessId = biz.id;
});

afterAll(async () => {
  await prisma.business.deleteMany({ where: { slug: { startsWith: 'billing-test' } } });
  await prisma.$disconnect();
});

let n = 0;
beforeEach(async () => {
  await prisma.whatsAppAccount.deleteMany({ where: { businessId } });
  n += 1;
  account = await prisma.whatsAppAccount.create({
    data: {
      businessId,
      provider: 'meta',
      wabaId: `7${Date.now()}${n}`,
      phoneNumberId: `6${Date.now()}${n}`,
      displayPhoneNumber: '+91 90000 00003',
      accessTokenEncrypted: cipher.encrypt('EAA-valid-token'),
    },
  });
  const tpl = await prisma.messageTemplate.create({
    data: {
      businessId,
      whatsappAccountId: account.id,
      providerTemplateId: `t${n}`,
      name: `offer_${n}`,
      language: 'en',
      category: 'marketing',
      status: 'approved',
      providerStatus: 'APPROVED',
      components: [{ type: 'BODY', text: 'Offer' }],
      variables: [],
      lastSyncedAt: new Date(),
    },
  });
  const c = await prisma.campaign.create({
    data: {
      businessId,
      whatsappAccountId: account.id,
      templateId: tpl.id,
      name: 'Billing campaign',
      status: 'completed',
      audience: { type: 'all' },
    },
  });
  campaignId = c.id;
});

/** Charged marketing messages delivered at the given times. */
async function chargesAt(...times: Date[]) {
  const card = await prisma.rateCard.findFirstOrThrow({ where: { market: 'IN' } });
  await prisma.messageCharge.createMany({
    data: times.map((t) => ({
      businessId,
      whatsappAccountId: account.id,
      campaignId,
      category: 'marketing' as const,
      market: 'IN',
      rateCardId: card.id,
      rate: card.marketingRate,
      status: 'charged' as const,
      estimatedCost: card.marketingRate,
      sentAt: t,
      chargedAt: t,
    })),
  });
}

const reconciled = () =>
  prisma.messageCharge.findMany({
    where: { campaignId, reconciledAt: { not: null } },
    orderBy: { chargedAt: 'asc' },
  });

describe('syncBillingActuals', () => {
  it('stores Meta’s figures and reconciles only periods where the counts match', async () => {
    // Three messages in Meta's 14 Dec period (one before UTC midnight, two after).
    await chargesAt(
      new Date('2026-12-14T20:00:00Z'),
      new Date('2026-12-15T01:00:00Z'),
      new Date('2026-12-15T07:59:00Z'),
    );
    // Two on 13 Dec, but Meta counts three there: left unreconciled, not guessed.
    await chargesAt(new Date('2026-12-13T10:00:00Z'), new Date('2026-12-13T11:00:00Z'));
    const { providerFor, calls } = providerReturning({
      currency: 'INR',
      points: [
        point({ volume: 3, cost: 2.6 }),
        point({
          start: secs(DAY_START) - 86_400,
          end: secs(DAY_START),
          volume: 3,
          cost: 2.5893,
        }),
        point({ pricingType: 'free_entry_point', volume: 4, cost: 0 }),
      ],
    });

    const res = await syncBillingActuals(prisma, providerFor, cipher, account.id, businessId, NOW);
    expect(res).toEqual({ outcome: 'synced', rows: 3, reconciled: 3 });
    expect(calls[0]!.end).toEqual(NOW);
    expect(calls[0]!.start).toEqual(new Date(NOW.getTime() - 35 * 86_400_000));

    const rows = await reconciled();
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.actualCost?.toFixed(6)).toBe((2.6 / 3).toFixed(6));
    }
    const acc = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(acc).toMatchObject({ billingSyncedAt: NOW, billingSyncError: null });
    expect(await prisma.billingActual.count({ where: { whatsappAccountId: account.id } })).toBe(3);
  });

  it('replaces the window’s figures on every sync and re-reconciles', async () => {
    await chargesAt(new Date('2026-12-14T20:00:00Z'));
    await syncBillingActuals(
      prisma,
      providerReturning({ currency: 'INR', points: [point({ volume: 1, cost: 0.8631 })] })
        .providerFor,
      cipher,
      account.id,
      businessId,
      NOW,
    );
    expect(await reconciled()).toHaveLength(1);

    // Meta revised the day: now two messages, so ours no longer matches.
    const res = await syncBillingActuals(
      prisma,
      providerReturning({ currency: 'INR', points: [point({ volume: 2, cost: 1.7262 })] })
        .providerFor,
      cipher,
      account.id,
      businessId,
      NOW,
    );
    expect(res).toMatchObject({ outcome: 'synced', reconciled: 0 });
    expect(await reconciled()).toHaveLength(0);
    const actuals = await prisma.billingActual.findMany({
      where: { whatsappAccountId: account.id },
    });
    expect(actuals).toHaveLength(1);
    expect(actuals[0]!.volume).toBe(2);
  });

  it('keeps figures in another currency but does not compare them', async () => {
    await chargesAt(new Date('2026-12-14T20:00:00Z'));
    const res = await syncBillingActuals(
      prisma,
      providerReturning({ currency: 'USD', points: [point({ volume: 1, cost: 0.0107 })] })
        .providerFor,
      cipher,
      account.id,
      businessId,
      NOW,
    );
    expect(res).toMatchObject({ outcome: 'synced', reconciled: 0 });
    const acc = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(acc.billingSyncError).toMatch(/USD/);
  });

  it('records why Meta refused, without failing the job', async () => {
    const unsupported = new WhatsAppApiError('Unsupported get request', {
      httpStatus: 400,
      code: 100,
      subcode: 33,
    });
    const res = await syncBillingActuals(
      prisma,
      providerReturning(unsupported).providerFor,
      cipher,
      account.id,
      businessId,
      NOW,
    );
    expect(res.outcome).toBe('skipped');
    const acc = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(acc.billingSyncError).toBeTruthy();
    expect(acc.billingSyncedAt).toBeNull();
  });

  it('skips simulated numbers and other businesses’ accounts', async () => {
    const { providerFor, calls } = providerReturning({ currency: 'INR', points: [] });
    await prisma.whatsAppAccount.update({ where: { id: account.id }, data: { isSimulated: true } });
    expect(
      (await syncBillingActuals(prisma, providerFor, cipher, account.id, businessId, NOW)).outcome,
    ).toBe('skipped');
    await prisma.whatsAppAccount.update({
      where: { id: account.id },
      data: { isSimulated: false },
    });
    const other = '00000000-0000-7000-8000-000000000000';
    expect(await syncBillingActuals(prisma, providerFor, cipher, account.id, other, NOW)).toEqual({
      outcome: 'skipped',
      reason: 'account not found',
    });
    expect(calls).toHaveLength(0);
  });
});
