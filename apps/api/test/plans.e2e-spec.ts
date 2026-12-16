import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import type { CashfreePayment, CashfreeSubscription, NewSubscription } from '../src/plans/cashfree';
import { CASHFREE } from '../src/plans/plans.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  BILLING_SYNC_QUEUE,
  CAMPAIGN_DISPATCH_QUEUE,
  CONTACT_IMPORT_QUEUE,
  EMAIL_QUEUE,
  TEMPLATE_SYNC_QUEUE,
  WEBHOOK_QUEUE,
} from '../src/queue/queue.module';

/** Stands in for Cashfree: subscriptions live in this map and tests move them between states. */
const remote = new Map<string, CashfreeSubscription>();
/** Payments per subscription; tests add a successful CHARGE to mark a month as paid. */
const payments = new Map<string, CashfreePayment[]>();
const AUTH_OK = { payment_type: 'AUTH', payment_status: 'SUCCESS' };
const CHARGE_OK = { payment_type: 'CHARGE', payment_status: 'SUCCESS' };
const CHARGE_SCHEDULED = { payment_type: 'CHARGE', payment_status: 'INITIALIZED' };
const cashfree = {
  mode: 'sandbox' as const,
  createSubscription: jest.fn(async (s: NewSubscription) => {
    const sub = {
      subscription_id: s.subscriptionId,
      subscription_status: 'INITIALIZED',
      subscription_session_id: `sub_session_${s.subscriptionId}`,
      next_schedule_date: null,
    };
    remote.set(sub.subscription_id, sub);
    return sub;
  }),
  getSubscription: jest.fn(async (id: string) => remote.get(id)!),
  listPayments: jest.fn(async (id: string) => payments.get(id) ?? []),
  cancelSubscription: jest.fn(async (id: string) => {
    const sub = remote.get(id)!;
    sub.subscription_status = 'CANCELLED';
    sub.next_schedule_date = null;
    return sub;
  }),
};

let app: NestExpressApplication;
let prisma: PrismaService;
const emailQueue = { add: jest.fn(), addBulk: jest.fn(), close: jest.fn() };

beforeAll(async () => {
  const queue = { add: jest.fn(), addBulk: jest.fn(), close: jest.fn(), getJobCounts: jest.fn() };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_QUEUE)
    .useValue(emailQueue)
    .overrideProvider(CONTACT_IMPORT_QUEUE)
    .useValue(queue)
    .overrideProvider(TEMPLATE_SYNC_QUEUE)
    .useValue(queue)
    .overrideProvider(CAMPAIGN_DISPATCH_QUEUE)
    .useValue(queue)
    .overrideProvider(WEBHOOK_QUEUE)
    .useValue(queue)
    .overrideProvider(BILLING_SYNC_QUEUE)
    .useValue(queue)
    .overrideProvider(CASHFREE)
    .useValue(cashfree)
    .compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app.close();
});

let seq = 0;
/** A new business whose owner is signed in; it has a phone unless `phone` is null. */
async function owner(
  phone: string | null = '+919812345678',
): Promise<{ agent: TestAgent; businessId: string; email: string }> {
  seq += 1;
  const agent = request.agent(app.getHttpServer());
  const email = `plan${seq}-${Date.now()}@example.com`;
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email,
      password: 'secret123',
      businessName: `Plan Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  const businessId = res.body.business.id;
  await prisma.business.update({ where: { id: businessId }, data: { phoneE164: phone } });
  return { agent, businessId, email };
}

/** Subjects of the notice emails queued for this address. */
function noticesTo(email: string): string[] {
  return emailQueue.addBulk.mock.calls
    .flatMap(([jobs]) => jobs as { data: { to: string; data: { subject: string } } }[])
    .filter((j) => j.data.to === email)
    .map((j) => j.data.data.subject);
}

const row = (businessId: string) =>
  prisma.subscription.findUniqueOrThrow({ where: { businessId } });

/** Moves the fake Cashfree subscription into a state, as Cashfree would. */
function setRemote(id: string, status: string, next: string | null = null) {
  Object.assign(remote.get(id)!, { subscription_status: status, next_schedule_date: next });
}

/** Delivers a webhook signed the way Cashfree signs them. */
function webhook(subscriptionId: string, secret = process.env.CASHFREE_CLIENT_SECRET!) {
  const body = JSON.stringify({
    type: 'SUBSCRIPTION_STATUS_CHANGED',
    event_time: new Date().toISOString(),
    data: { subscription_details: { subscription_id: subscriptionId, subscription_status: 'X' } },
  });
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', secret)
    .update(timestamp + body)
    .digest('base64');
  return request(app.getHttpServer())
    .post('/api/v1/webhooks/cashfree')
    .set('Content-Type', 'application/json')
    .set('x-webhook-timestamp', timestamp)
    .set('x-webhook-signature', signature)
    .send(body);
}

async function fillContacts(businessId: string, count: number) {
  await prisma.contact.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      businessId,
      phoneE164: `+9170000${String(i).padStart(5, '0')}`,
      countryCode: 'IN',
    })),
  });
}

const NEXT_MONTH = '2099-01-16T00:00:00Z';

const planOf = async (agent: TestAgent) =>
  (await agent.get('/api/v1/billing/plan').expect(200)).body;

describe('Plans (e2e)', () => {
  it('starts every business on Starter with its usage', async () => {
    const t = await owner();
    const res = await t.agent.get('/api/v1/billing/plan').expect(200);
    expect(res.body).toEqual({
      plan: 'starter',
      limits: { contacts: 500, whatsappNumbers: 1 },
      usage: { contacts: 0, whatsappNumbers: 0 },
      subscription: null,
      paymentsMode: 'sandbox',
    });
  });

  it('refuses a contact past the plan limit, and allows it once the mandate is active', async () => {
    const t = await owner();
    await fillContacts(t.businessId, 500);
    const add = () =>
      t.agent
        .post('/api/v1/contacts')
        .send({ phone: '+919876543210', consent: { status: 'unknown' } });
    const refused = await add().expect(403);
    expect(refused.body.message).toMatch(/Starter plan allows 500 contacts/);

    const checkout = await t.agent
      .post('/api/v1/billing/subscription')
      .send({ plan: 'growth' })
      .expect(200);
    const sub = await row(t.businessId);
    expect(checkout.body).toEqual({
      sessionId: `sub_session_${sub.gatewaySubscriptionId}`,
      mode: 'sandbox',
    });
    expect(sub).toMatchObject({ plan: 'growth', status: 'initialized' });
    expect(cashfree.createSubscription).toHaveBeenLastCalledWith(
      expect.objectContaining({
        planName: 'Reachu Growth',
        monthlyAmount: 999,
        customer: expect.objectContaining({ phone: '9812345678' }),
        returnUrl: 'http://localhost:3000/api/v1/billing/subscription/return',
      }),
    );
    // Not authorised yet: still Starter.
    await add().expect(403);

    setRemote(sub.gatewaySubscriptionId, 'ACTIVE', NEXT_MONTH);
    await webhook(sub.gatewaySubscriptionId).expect(200);
    await add().expect(201);

    const plan = (await t.agent.get('/api/v1/billing/plan').expect(200)).body;
    expect(plan).toMatchObject({
      plan: 'growth',
      limits: { contacts: 10_000 },
      usage: { contacts: 501 },
      subscription: {
        plan: 'growth',
        status: 'active',
        currentPeriodEnd: new Date(NEXT_MONTH).toISOString(),
      },
    });
  });

  it('needs the business phone number, which Cashfree requires', async () => {
    const t = await owner(null);
    const res = await t.agent
      .post('/api/v1/billing/subscription')
      .send({ plan: 'growth' })
      .expect(400);
    expect(res.body.message).toMatch(/business phone number/);
  });

  it('replaces an unfinished checkout with a new one', async () => {
    const t = await owner();
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'growth' }).expect(200);
    const first = await row(t.businessId);
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'business' }).expect(200);
    expect(cashfree.cancelSubscription).toHaveBeenLastCalledWith(first.gatewaySubscriptionId);
    const second = await row(t.businessId);
    expect(second).toMatchObject({ plan: 'business', status: 'initialized' });
    expect(second.gatewaySubscriptionId).not.toBe(first.gatewaySubscriptionId);
  });

  it('picks up an authorisation on the next plan read, before any webhook', async () => {
    const t = await owner();
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'business' }).expect(200);
    setRemote((await row(t.businessId)).gatewaySubscriptionId, 'BANK_APPROVAL_PENDING');
    const plan = (await t.agent.get('/api/v1/billing/plan').expect(200)).body;
    expect(plan.plan).toBe('business');
    expect(plan.limits.whatsappNumbers).toBe(5);
  });

  it('cancels future charges but keeps the plan until the paid period ends', async () => {
    const t = await owner();
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'growth' }).expect(200);
    const sub = await row(t.businessId);
    setRemote(sub.gatewaySubscriptionId, 'ACTIVE', NEXT_MONTH);
    payments.set(sub.gatewaySubscriptionId, [AUTH_OK, CHARGE_OK]);
    await webhook(sub.gatewaySubscriptionId).expect(200);

    const conflict = await t.agent
      .post('/api/v1/billing/subscription')
      .send({ plan: 'business' })
      .expect(409);
    expect(conflict.body.message).toMatch(/already have the Growth plan/);

    const cancelled = (await t.agent.post('/api/v1/billing/subscription/cancel').expect(200)).body;
    expect(cashfree.cancelSubscription).toHaveBeenLastCalledWith(sub.gatewaySubscriptionId);
    expect(cancelled).toMatchObject({
      plan: 'growth',
      subscription: { status: 'cancelled', currentPeriodEnd: new Date(NEXT_MONTH).toISOString() },
    });
    // Cashfree's own webhook for the cancellation must not cut the paid period short.
    await webhook(sub.gatewaySubscriptionId).expect(200);
    expect((await t.agent.get('/api/v1/billing/plan').expect(200)).body.plan).toBe('growth');

    const early = await t.agent
      .post('/api/v1/billing/subscription')
      .send({ plan: 'business' })
      .expect(409);
    expect(early.body.message).toMatch(/runs until/);

    // Once the period is over, Starter applies.
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { currentPeriodEnd: new Date(Date.now() - 1000) },
    });
    expect((await t.agent.get('/api/v1/billing/plan').expect(200)).body.plan).toBe('starter');

    const actions = await prisma.auditLog.findMany({
      where: { businessId: t.businessId, action: { startsWith: 'billing.subscription' } },
      orderBy: { createdAt: 'asc' },
      select: { action: true },
    });
    expect(actions.map((a) => a.action)).toEqual([
      'billing.subscription_started',
      'billing.subscription_updated',
      'billing.subscription_cancelled',
    ]);
  });

  it('ends the plan at once when cancelled before the first monthly charge', async () => {
    const t = await owner();
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'growth' }).expect(200);
    const sub = await row(t.businessId);
    setRemote(sub.gatewaySubscriptionId, 'ACTIVE', NEXT_MONTH);
    payments.set(sub.gatewaySubscriptionId, [AUTH_OK, CHARGE_SCHEDULED]);
    await webhook(sub.gatewaySubscriptionId).expect(200);
    expect((await t.agent.get('/api/v1/billing/plan').expect(200)).body.plan).toBe('growth');

    const cancelled = (await t.agent.post('/api/v1/billing/subscription/cancel').expect(200)).body;
    expect(cancelled).toMatchObject({
      plan: 'starter',
      subscription: { status: 'cancelled', currentPeriodEnd: null },
    });
    // A new plan can be chosen straight away.
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'business' }).expect(200);
  });

  it('applies the same rule when the customer revokes the mandate from their UPI app', async () => {
    const paidMonth = await owner();
    const unpaid = await owner();
    for (const [t, history] of [
      [paidMonth, [AUTH_OK, CHARGE_OK]],
      [unpaid, [AUTH_OK]],
    ] as const) {
      await t.agent.post('/api/v1/billing/subscription').send({ plan: 'growth' }).expect(200);
      const id = (await row(t.businessId)).gatewaySubscriptionId;
      payments.set(id, [...history]);
      setRemote(id, 'ACTIVE', NEXT_MONTH);
      await webhook(id).expect(200);
      setRemote(id, 'CUSTOMER_CANCELLED');
      await webhook(id).expect(200);
    }
    expect((await planOf(paidMonth.agent)).plan).toBe('growth');
    expect(await planOf(unpaid.agent)).toMatchObject({
      plan: 'starter',
      subscription: { status: 'customer_cancelled', currentPeriodEnd: null },
    });
  });

  it('records each change once when webhooks race, and emails failed payments and cancellation', async () => {
    const t = await owner();
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'growth' }).expect(200);
    const sub = await row(t.businessId);
    setRemote(sub.gatewaySubscriptionId, 'ACTIVE', NEXT_MONTH);
    payments.set(sub.gatewaySubscriptionId, [AUTH_OK, CHARGE_OK]);
    // Cashfree sends several events for one authorisation, at the same moment.
    await Promise.all([1, 2, 3].map(() => webhook(sub.gatewaySubscriptionId).expect(200)));
    const updates = await prisma.auditLog.count({
      where: { businessId: t.businessId, action: 'billing.subscription_updated' },
    });
    expect(updates).toBe(1);
    expect(noticesTo(t.email)).toEqual([]);

    setRemote(sub.gatewaySubscriptionId, 'ON_HOLD');
    await webhook(sub.gatewaySubscriptionId).expect(200);
    expect(noticesTo(t.email)).toEqual(['Payment for your Growth plan failed']);
    expect((await planOf(t.agent)).plan).toBe('starter');

    setRemote(sub.gatewaySubscriptionId, 'ACTIVE', NEXT_MONTH);
    await webhook(sub.gatewaySubscriptionId).expect(200);
    await t.agent.post('/api/v1/billing/subscription/cancel').expect(200);
    await webhook(sub.gatewaySubscriptionId).expect(200);
    expect(noticesTo(t.email)).toEqual([
      'Payment for your Growth plan failed',
      'Your Growth plan is cancelled',
    ]);
  });

  it('takes Cashfree’s state when the plan was already cancelled there', async () => {
    const t = await owner();
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'growth' }).expect(200);
    const sub = await row(t.businessId);
    setRemote(sub.gatewaySubscriptionId, 'ACTIVE', NEXT_MONTH);
    await webhook(sub.gatewaySubscriptionId).expect(200);
    // Revoked from the customer's UPI app; Cashfree's webhook has not arrived yet.
    setRemote(sub.gatewaySubscriptionId, 'CUSTOMER_CANCELLED');
    cashfree.cancelSubscription.mockRejectedValueOnce(
      new Error('subscription_status : is invalid for action'),
    );
    const res = await t.agent.post('/api/v1/billing/subscription/cancel').expect(200);
    expect(res.body).toMatchObject({
      plan: 'starter',
      subscription: { status: 'customer_cancelled', currentPeriodEnd: null },
    });
  });

  it('rejects webhooks with a wrong or missing signature', async () => {
    const t = await owner();
    await t.agent.post('/api/v1/billing/subscription').send({ plan: 'growth' }).expect(200);
    const sub = await row(t.businessId);
    setRemote(sub.gatewaySubscriptionId, 'ACTIVE', NEXT_MONTH);

    await webhook(sub.gatewaySubscriptionId, 'wrong-secret').expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/cashfree')
      .send({ data: { subscription_details: { subscription_id: sub.gatewaySubscriptionId } } })
      .expect(403);
    expect((await row(t.businessId)).status).toBe('initialized');
  });

  it('sends Cashfree’s return, GET or form POST and without a session, on to the Plan page', async () => {
    const server = app.getHttpServer();
    for (const res of [
      await request(server).get('/api/v1/billing/subscription/return'),
      await request(server)
        .post('/api/v1/billing/subscription/return')
        .type('form')
        .send({ subscription_id: 'anything', status: 'ACTIVE' }),
    ]) {
      expect(res.status).toBe(303);
      expect(res.headers.location).toBe('http://localhost:3000/plan');
    }
  });

  it('logs why a webhook was refused, naming the other signing form when it matches', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const body = JSON.stringify({ data: { subscription_details: { subscription_id: 'x' } } });
    const timestamp = String(Date.now());
    const dotted = createHmac('sha256', process.env.CASHFREE_CLIENT_SECRET!)
      .update(`${timestamp}.${body}`)
      .digest('base64');
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/cashfree')
      .set('Content-Type', 'application/json')
      .set('x-webhook-timestamp', timestamp)
      .set('x-webhook-signature', dotted)
      .send(body)
      .expect(403);
    await request(app.getHttpServer()).post('/api/v1/webhooks/cashfree').send({}).expect(403);
    const messages = warn.mock.calls.map((c) => String(c[0]));
    expect(messages).toContainEqual(expect.stringMatching(/matches the "timestamp\.body" form/));
    expect(messages).toContainEqual(
      expect.stringMatching(/missing x-webhook-timestamp and x-webhook-signature/),
    );
    expect(messages.join(' ')).not.toContain(process.env.CASHFREE_CLIENT_SECRET!);
    warn.mockRestore();
  });

  it('acknowledges webhooks for unknown subscriptions without changing anything', async () => {
    await webhook('reachu_not_ours').expect(200);
  });

  it('lets only the owner pay or cancel', async () => {
    const t = await owner();
    const member = request.agent(app.getHttpServer());
    const email = `member${Date.now()}@example.com`;
    await member
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Member',
        email,
        password: 'secret123',
        businessName: 'Member Biz',
        businessCategory: 'retail',
      })
      .expect(201);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    // Move the user into the owner's business as a plain member and sign in again.
    await prisma.businessMember.deleteMany({ where: { userId: user.id } });
    await prisma.businessMember.create({
      data: { businessId: t.businessId, userId: user.id, role: 'member' },
    });
    await member.post('/api/v1/auth/login').send({ email, password: 'secret123' }).expect(200);

    await member.get('/api/v1/billing/plan').expect(200);
    await member.post('/api/v1/billing/subscription').send({ plan: 'growth' }).expect(403);
    await member.post('/api/v1/billing/subscription/cancel').expect(403);
  });
});
