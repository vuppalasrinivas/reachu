import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  BILLING_SYNC_QUEUE,
  CAMPAIGN_DISPATCH_QUEUE,
  CONTACT_IMPORT_QUEUE,
  EMAIL_QUEUE,
  TEMPLATE_SYNC_QUEUE,
  WEBHOOK_QUEUE,
} from '../src/queue/queue.module';

const billingQueue = { addBulk: jest.fn(), close: jest.fn() };
let app: NestExpressApplication;
let prisma: PrismaService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn(), getJobCounts: async () => ({}) })
    .overrideProvider(CONTACT_IMPORT_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn() })
    .overrideProvider(TEMPLATE_SYNC_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn() })
    .overrideProvider(CAMPAIGN_DISPATCH_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn() })
    .overrideProvider(WEBHOOK_QUEUE)
    .useValue({ addBulk: jest.fn(), close: jest.fn() })
    .overrideProvider(BILLING_SYNC_QUEUE)
    .useValue(billingQueue)
    .compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => billingQueue.addBulk.mockClear());

interface Tenant {
  agent: TestAgent;
  businessId: string;
  accountId: string;
}

let seq = 0;
async function tenant(provider: 'meta' | 'mock' = 'meta'): Promise<Tenant> {
  seq += 1;
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email: `bill${seq}-${Date.now()}@example.com`,
      password: 'secret123',
      businessName: `Billing Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  const n = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-12);
  const acc = await agent
    .post('/api/v1/whatsapp/accounts/manual')
    .send({ wabaId: `1${n}`, phoneNumberId: `2${n}`, accessToken: `EAAmock${n}`.padEnd(60, 'x') })
    .expect(201);
  await prisma.whatsAppAccount.update({
    where: { id: acc.body.id },
    data: { provider, isSimulated: provider === 'mock' },
  });
  return { agent, businessId: res.body.business.id, accountId: acc.body.id };
}

const RATE = 0.8631;

/**
 * A sent campaign with six charges: three charged (one reconciled at ₹0.85), one awaiting
 * delivery, one undelivered and one Meta reported free.
 */
async function costedCampaign(t: Tenant, name = 'Diwali offer') {
  const card = await prisma.rateCard.findFirstOrThrow({ where: { market: 'IN' } });
  const tpl = await prisma.messageTemplate.create({
    data: {
      businessId: t.businessId,
      whatsappAccountId: t.accountId,
      providerTemplateId: `t${Math.random()}`,
      name: `offer_${Math.floor(Math.random() * 1e9)}`,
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
      businessId: t.businessId,
      whatsappAccountId: t.accountId,
      templateId: tpl.id,
      name,
      status: 'completed',
      audience: { type: 'all' },
      startedAt: new Date(),
      recipientCount: 6,
      submittedCount: 6,
      deliveredCount: 4,
      readCount: 2,
      undeliveredCount: 1,
    },
  });
  const now = new Date();
  const base = {
    businessId: t.businessId,
    whatsappAccountId: t.accountId,
    campaignId: c.id,
    category: 'marketing' as const,
    market: 'IN',
    rateCardId: card.id,
    rate: card.marketingRate,
    sentAt: now,
  };
  const charged = { ...base, status: 'charged' as const, estimatedCost: RATE, chargedAt: now };
  await prisma.messageCharge.createMany({
    data: [
      { ...charged, actualCost: 0.85, reconciledAt: now },
      charged,
      charged,
      { ...base, status: 'pending' },
      { ...base, status: 'not_charged' },
      { ...base, status: 'free', chargedAt: now },
    ],
  });
  return c;
}

const close = (n: number) => expect.closeTo(n, 6);

describe('campaign costs', () => {
  it('adds a cost summary to the campaigns list and detail, per business', async () => {
    const t = await tenant();
    const other = await tenant();
    const c = await costedCampaign(t);
    await costedCampaign(other, 'Their campaign');

    const list = await t.agent.get('/api/v1/campaigns').expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].cost).toEqual({
      currency: 'INR',
      estimated: close(3 * RATE),
      chargedMessages: 3,
      pendingMessages: 1,
      actual: 0.85,
      reconciledMessages: 1,
    });
    const one = await t.agent.get(`/api/v1/campaigns/${c.id}`).expect(200);
    expect(one.body.cost.chargedMessages).toBe(3);

    // A campaign with nothing sent has an empty summary.
    const draft = await t.agent.post(`/api/v1/campaigns/${c.id}/duplicate`).expect(201);
    expect(draft.body.cost).toEqual({
      currency: 'INR',
      estimated: 0,
      chargedMessages: 0,
      pendingMessages: 0,
      actual: null,
      reconciledMessages: 0,
    });
  });

  it('breaks a campaign’s cost down with GST, pending and reconciliation', async () => {
    const t = await tenant();
    const other = await tenant();
    const c = await costedCampaign(t);

    const res = await t.agent.get(`/api/v1/billing/campaigns/${c.id}`).expect(200);
    expect(res.body).toMatchObject({
      campaign: { id: c.id, name: 'Diwali offer', status: 'completed' },
      currency: 'INR',
      gstRateBps: 1800,
      messages: { sent: 6, delivered: 4, read: 2, failed: 1 },
      lines: [
        {
          category: 'marketing',
          version: 'meta-IN-INR-2026-10-01',
          rate: RATE,
          charged: 3,
          free: 1,
          notCharged: 1,
          pending: 1,
          simulated: 0,
          estimated: close(3 * RATE),
          actual: 0.85,
          reconciled: 1,
        },
      ],
      totals: {
        estimated: close(3 * RATE),
        gst: close(3 * RATE * 0.18),
        estimatedWithGst: close(3 * RATE * 1.18),
        chargedMessages: 3,
        pendingMessages: 1,
        pendingUpTo: close(RATE),
        unpricedMessages: 0,
        actual: 0.85,
        actualGst: close(0.85 * 0.18),
        reconciledMessages: 1,
        variance: close(0.85 - RATE),
      },
      actualsSource: { accountId: t.accountId, provider: 'meta', supported: true },
    });
    await other.agent.get(`/api/v1/billing/campaigns/${c.id}`).expect(404);
  });

  it('exports a campaign’s charges as CSV, with no personal data', async () => {
    const t = await tenant();
    const other = await tenant();
    const c = await costedCampaign(t);

    const res = await t.agent.get(`/api/v1/billing/campaigns/${c.id}/export`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = res.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toMatch(/not a Meta invoice/);
    expect(lines[1]).toBe(
      'campaign_id,message_id,recipient_id,category,charge_status,recipient_country,pricing_version,rate,currency,estimated_cost_excl_gst,estimated_gst,meta_reported_cost_excl_gst,sent_at,delivered_at,reconciled_at',
    );
    expect(lines).toHaveLength(8);
    const reconciled = lines.find((l) => l.includes(',0.850000,'));
    expect(reconciled).toContain(
      `${c.id},,,marketing,charged,IN,meta-IN-INR-2026-10-01,0.863100,INR,0.863100,0.1554,0.850000`,
    );
    expect(res.text).not.toMatch(/\+91/);

    const audit = await prisma.auditLog.findFirst({
      where: { businessId: t.businessId, action: 'billing.campaign_export' },
    });
    expect(audit).toMatchObject({ entityId: c.id, metadata: { rows: 6 } });
    await other.agent.get(`/api/v1/billing/campaigns/${c.id}/export`).expect(404);
  });
});

describe('usage & billing overview', () => {
  it('reports spend by month, category and campaign, with Meta’s figures, per business', async () => {
    const t = await tenant();
    const other = await tenant();
    const c = await costedCampaign(t);
    await prisma.billingActual.create({
      data: {
        businessId: t.businessId,
        whatsappAccountId: t.accountId,
        periodStart: new Date(Date.now() - 3_600_000),
        periodEnd: new Date(Date.now() + 3_600_000),
        category: 'marketing',
        market: 'IN',
        pricingType: 'regular',
        volume: 3,
        cost: 2.55,
        currency: 'INR',
      },
    });

    const res = await t.agent.get('/api/v1/billing/overview?months=3').expect(200);
    expect(res.body).toMatchObject({ currency: 'INR', months: 3, gstRateBps: 1800 });
    expect(res.body.monthly).toHaveLength(3);
    expect(res.body.monthly.at(-1)).toMatchObject({
      byCategory: { marketing: close(3 * RATE), utility: 0, authentication: 0 },
      estimated: close(3 * RATE),
      chargedMessages: 3,
      metaReported: 2.55,
    });
    expect(res.body.monthly[0].metaReported).toBeNull();
    expect(res.body.totals).toEqual({
      estimated: close(3 * RATE),
      gst: close(3 * RATE * 0.18),
      estimatedWithGst: close(3 * RATE * 1.18),
      chargedMessages: 3,
      pendingMessages: 1,
      pendingUpTo: close(RATE),
      metaReported: 2.55,
    });
    expect(res.body.categories[0]).toMatchObject({ category: 'marketing', chargedMessages: 3 });
    expect(res.body.campaigns).toEqual([
      expect.objectContaining({
        id: c.id,
        chargedMessages: 3,
        actual: 0.85,
        reconciledMessages: 1,
      }),
    ]);
    expect(res.body.actualsSources).toEqual([
      expect.objectContaining({ accountId: t.accountId, supported: true, syncedAt: null }),
    ]);
    expect(res.body.rateCards).toContainEqual(
      expect.objectContaining({
        version: 'meta-IN-INR-2026-10-01',
        market: 'IN',
        rates: { marketing: RATE, utility: 0.115, authentication: 0.115 },
      }),
    );

    const theirs = await other.agent.get('/api/v1/billing/overview').expect(200);
    expect(theirs.body.months).toBe(6);
    expect(theirs.body.totals).toMatchObject({
      estimated: 0,
      chargedMessages: 0,
      metaReported: null,
    });
    expect(theirs.body.campaigns).toEqual([]);

    await t.agent.get('/api/v1/billing/overview?months=5').expect(400);
  });

  it('exports the campaign cost report as CSV, neutralising formulas in names', async () => {
    const t = await tenant();
    await costedCampaign(t, '=HYPERLINK("http://x")');
    await costedCampaign(await tenant(), 'Not mine');

    const res = await t.agent.get('/api/v1/billing/export?months=6').expect(200);
    const lines = res.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toMatch(/not a Meta invoice/);
    expect(lines[1]).toBe(
      'campaign_id,campaign_name,status,started_at,charged_messages,currency,estimated_cost_excl_gst,estimated_gst,estimated_total_incl_gst,meta_reported_cost_excl_gst,reconciled_messages',
    );
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(lines[2]).toContain(',3,INR,2.5893,0.4661,3.0554,0.8500,1');
    expect(res.text).not.toContain('Not mine');
  });

  it('lets an admin queue a fetch of Meta’s figures for direct Meta numbers only', async () => {
    const t = await tenant();
    const res = await t.agent.post('/api/v1/billing/sync').expect(202);
    expect(res.body).toEqual({ queued: 1 });
    expect(billingQueue.addBulk).toHaveBeenCalledWith([
      expect.objectContaining({
        data: { kind: 'account', accountId: t.accountId, businessId: t.businessId },
      }),
    ]);

    const simulated = await tenant('mock');
    expect((await simulated.agent.post('/api/v1/billing/sync').expect(202)).body).toEqual({
      queued: 0,
    });
  });
});
