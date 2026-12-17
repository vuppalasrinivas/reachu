import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  CAMPAIGN_DISPATCH_QUEUE,
  CONTACT_IMPORT_QUEUE,
  EMAIL_QUEUE,
  TEMPLATE_SYNC_QUEUE,
  BILLING_SYNC_QUEUE,
  WEBHOOK_QUEUE,
} from '../src/queue/queue.module';

const webhookQueue = { addBulk: jest.fn(), close: jest.fn() };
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
    .useValue(webhookQueue)
    .overrideProvider(BILLING_SYNC_QUEUE)
    .useValue({ addBulk: jest.fn(), close: jest.fn() })
    .compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => webhookQueue.addBulk.mockClear());

interface Tenant {
  agent: TestAgent;
  businessId: string;
  accountId: string;
  phoneNumberId: string;
}

let seq = 0;
async function tenant(provider: 'meta' | 'mock' = 'meta'): Promise<Tenant> {
  seq += 1;
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email: `hook${seq}-${Date.now()}@example.com`,
      password: 'secret123',
      businessName: `Webhook Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  const n = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-12);
  const acc = await agent
    .post('/api/v1/whatsapp/accounts/manual')
    .send({ wabaId: `1${n}`, phoneNumberId: `2${n}`, accessToken: `EAAmock${n}`.padEnd(60, 'x') })
    .expect(201);
  // Tests run with the simulated provider; webhooks are for direct Meta accounts.
  await prisma.whatsAppAccount.update({
    where: { id: acc.body.id },
    data: { provider, isSimulated: provider === 'mock' },
  });
  return {
    agent,
    businessId: res.body.business.id,
    accountId: acc.body.id,
    phoneNumberId: `2${n}`,
  };
}

const sign = (raw: string, secret = 'e2e-app-secret') =>
  'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');

function payload(phoneNumberId: string, wamid: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: phoneNumberId },
              statuses: [{ id: wamid, status: 'delivered', timestamp: '1765700000' }],
              messages: [
                {
                  from: '919876500001',
                  id: `in-${wamid}`,
                  timestamp: '1765700001',
                  type: 'text',
                  text: { body: 'STOP' },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

describe('GET /webhooks/whatsapp (subscription check)', () => {
  const url = '/api/v1/webhooks/whatsapp';

  it('echoes the challenge as plain text when the verify token matches', async () => {
    const res = await request(app.getHttpServer())
      .get(url)
      .query({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'e2e-verify-token-0123456789',
        'hub.challenge': '1158201444',
      })
      .expect(200);
    expect(res.text).toBe('1158201444');
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
  });

  it('refuses a wrong token or an odd challenge', async () => {
    await request(app.getHttpServer())
      .get(url)
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })
      .expect(403);
    await request(app.getHttpServer())
      .get(url)
      .query({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'e2e-verify-token-0123456789',
        'hub.challenge': '<script>',
      })
      .expect(403);
  });
});

describe('POST /webhooks/whatsapp', () => {
  const url = '/api/v1/webhooks/whatsapp';
  const post = (raw: string, signature?: string) => {
    const r = request(app.getHttpServer()).post(url).set('Content-Type', 'application/json');
    if (signature) r.set('X-Hub-Signature-256', signature);
    return r.send(raw);
  };

  it('rejects unsigned and wrongly signed payloads without storing anything', async () => {
    const t = await tenant();
    const raw = JSON.stringify(payload(t.phoneNumberId, `wamid.${Date.now()}`));
    await post(raw).expect(403);
    await post(raw, sign(raw, 'wrong-secret')).expect(403);
    // Signature over different bytes (re-serialised JSON) is not accepted either.
    await post(JSON.stringify(JSON.parse(raw), null, 2), sign(raw)).expect(403);
    expect(await prisma.webhookEvent.count({ where: { businessId: t.businessId } })).toBe(0);
  });

  it('stores signed events for the owning business once and queues them', async () => {
    const t = await tenant();
    const raw = JSON.stringify(payload(t.phoneNumberId, `wamid.${Date.now()}`));
    const res = await post(raw, sign(raw)).expect(200);
    expect(res.body).toEqual({ received: 2 });

    const rows = await prisma.webhookEvent.findMany({
      where: { businessId: t.businessId },
      orderBy: { eventType: 'asc' },
    });
    expect(rows.map((r) => [r.eventType, r.whatsappAccountId, r.processedAt])).toEqual([
      ['message', t.accountId, null],
      ['status', t.accountId, null],
    ]);
    const jobs = webhookQueue.addBulk.mock.calls[0][0];
    expect(jobs.map((j: { opts: { jobId: string } }) => j.opts.jobId).sort()).toEqual(
      rows.map((r) => `wh-${r.id}`).sort(),
    );

    // Meta retries the same delivery: nothing new is stored.
    expect((await post(raw, sign(raw)).expect(200)).body).toEqual({ received: 0 });
  });

  it('stores a template decision for the number on that WhatsApp Business Account, once', async () => {
    const t = await tenant();
    const acc = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: t.accountId } });
    const raw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: acc.wabaId,
          time: 1765800000,
          changes: [
            {
              field: 'message_template_status_update',
              value: {
                event: 'APPROVED',
                message_template_id: 123456,
                message_template_name: 'offer',
                message_template_language: 'en',
                reason: 'NONE',
              },
            },
          ],
        },
      ],
    });
    expect((await post(raw, sign(raw)).expect(200)).body).toEqual({ received: 1 });
    const row = await prisma.webhookEvent.findFirstOrThrow({
      where: { businessId: t.businessId, eventType: 'template_status' },
    });
    expect(row.whatsappAccountId).toBe(t.accountId);
    expect(row.payload).toMatchObject({ templateId: '123456', status: 'APPROVED', reason: null });
    expect((await post(raw, sign(raw)).expect(200)).body).toEqual({ received: 0 });
  });

  it('drops events for numbers that are not direct Meta accounts', async () => {
    const simulated = await tenant('mock');
    const raw = JSON.stringify(payload(simulated.phoneNumberId, `wamid.${Date.now()}`));
    expect((await post(raw, sign(raw)).expect(200)).body).toEqual({ received: 0 });
    const unknown = JSON.stringify(payload('999999', `wamid.${Date.now()}`));
    expect((await post(unknown, sign(unknown)).expect(200)).body).toEqual({ received: 0 });
  });

  it('still answers 200 when the queue is down (the worker sweep picks events up)', async () => {
    const t = await tenant();
    webhookQueue.addBulk.mockRejectedValueOnce(new Error('redis down'));
    const raw = JSON.stringify(payload(t.phoneNumberId, `wamid.${Date.now()}`));
    expect((await post(raw, sign(raw)).expect(200)).body).toEqual({ received: 2 });
  });
});

describe("a business's own Meta app", () => {
  const OWN_SECRET = 'c'.repeat(32);

  /** A tenant whose number is connected with a token from its own Meta app. */
  async function ownAppTenant() {
    const t = await tenant();
    const account = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: t.accountId } });
    const res = await t.agent
      .post('/api/v1/whatsapp/accounts/manual')
      .send({
        wabaId: account.wabaId,
        phoneNumberId: t.phoneNumberId,
        accessToken: `EAAown${t.phoneNumberId}`.padEnd(60, 'x'),
        appId: '1234567890123',
        appSecret: OWN_SECRET,
      })
      .expect(201);
    await prisma.whatsAppAccount.update({ where: { id: t.accountId }, data: { provider: 'meta' } });
    return { ...t, ownApp: res.body.ownApp as { webhookUrl: string; verifyToken: string } };
  }

  const hookUrl = (accountId: string) => `/api/v1/webhooks/whatsapp/accounts/${accountId}`;
  const post = (accountId: string, raw: string, signature?: string) => {
    const r = request(app.getHttpServer())
      .post(hookUrl(accountId))
      .set('Content-Type', 'application/json');
    if (signature) r.set('X-Hub-Signature-256', signature);
    return r.send(raw);
  };

  it('shows the webhook URL and verify token, and stores the app secret encrypted', async () => {
    const t = await ownAppTenant();
    expect(t.ownApp).toMatchObject({ appId: '1234567890123' });
    expect(t.ownApp.webhookUrl).toMatch(new RegExp(`${hookUrl(t.accountId)}$`));
    expect(t.ownApp.verifyToken).toMatch(/^[\w-]{32}$/);
    const row = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: t.accountId } });
    expect(row.ownAppSecretEncrypted).toMatch(/^v1:/);
    expect(row.ownAppSecretEncrypted).not.toContain(OWN_SECRET);

    const list = await t.agent.get('/api/v1/whatsapp/accounts').expect(200);
    expect(JSON.stringify(list.body)).not.toContain(OWN_SECRET);
  });

  it('needs the App ID and the secret together', async () => {
    const t = await tenant();
    const res = await t.agent
      .post('/api/v1/whatsapp/accounts/manual')
      .send({
        wabaId: '1234567',
        phoneNumberId: '7654321',
        accessToken: 'EAA'.padEnd(40, 'x'),
        appId: '1234567890123',
      })
      .expect(400);
    expect(res.body.fieldErrors).toHaveProperty('appSecret');
  });

  it("answers Meta's subscription check with that number's verify token only", async () => {
    const t = await ownAppTenant();
    const other = await tenant();
    const check = (id: string, token: string) =>
      request(app.getHttpServer())
        .get(hookUrl(id))
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': 'ok123' });
    expect((await check(t.accountId, t.ownApp.verifyToken).expect(200)).text).toBe('ok123');
    await check(t.accountId, 'wrong').expect(403);
    await check(t.accountId, process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? 'x').expect(403);
    // A number without its own app has no per-number webhook.
    await check(other.accountId, t.ownApp.verifyToken).expect(403);
    await check('not-a-uuid', t.ownApp.verifyToken).expect(400);
  });

  it("stores events signed with the app's secret, only for that number", async () => {
    const t = await ownAppTenant();
    const victim = await tenant();
    const raw = JSON.stringify(payload(t.phoneNumberId, `wamid.own.${Date.now()}`));
    expect((await post(t.accountId, raw, sign(raw, OWN_SECRET)).expect(200)).body).toEqual({
      received: 2,
    });
    const rows = await prisma.webhookEvent.findMany({ where: { whatsappAccountId: t.accountId } });
    expect(rows.map((r) => r.eventType).sort()).toEqual(['message', 'status']);

    // The app's secret can't be used to write into another business's number.
    const forged = JSON.stringify(payload(victim.phoneNumberId, `wamid.forged.${Date.now()}`));
    expect((await post(t.accountId, forged, sign(forged, OWN_SECRET)).expect(200)).body).toEqual({
      received: 0,
    });
    expect(
      await prisma.webhookEvent.count({ where: { whatsappAccountId: victim.accountId } }),
    ).toBe(0);
  });

  it('rejects the wrong signature, and keeps the two endpoints apart', async () => {
    const t = await ownAppTenant();
    const raw = JSON.stringify(payload(t.phoneNumberId, `wamid.sig.${Date.now()}`));
    await post(t.accountId, raw).expect(403);
    await post(t.accountId, raw, sign(raw)).expect(403); // Reachu's own app secret
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', sign(raw, OWN_SECRET))
      .send(raw)
      .expect(403);
    expect(webhookQueue.addBulk).not.toHaveBeenCalled();
  });

  it('keeps the verify token on reconnect, and stops taking webhooks after disconnect', async () => {
    const t = await ownAppTenant();
    const account = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: t.accountId } });
    const again = await t.agent
      .post('/api/v1/whatsapp/accounts/manual')
      .send({
        wabaId: account.wabaId,
        phoneNumberId: t.phoneNumberId,
        accessToken: `EAAnew${t.phoneNumberId}`.padEnd(60, 'y'),
        appId: '1234567890123',
        appSecret: OWN_SECRET,
      })
      .expect(201);
    expect(again.body.ownApp.verifyToken).toBe(t.ownApp.verifyToken);

    await t.agent.delete(`/api/v1/whatsapp/accounts/${t.accountId}`).expect(204);
    const row = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: t.accountId } });
    expect(row.ownAppSecretEncrypted).toBeNull();
    const raw = JSON.stringify(payload(t.phoneNumberId, `wamid.gone.${Date.now()}`));
    await post(t.accountId, raw, sign(raw, OWN_SECRET)).expect(403);
  });
});

describe('analytics', () => {
  /** A started campaign with one delivered+read message and one undelivered message. */
  async function deliveredCampaign(t: Tenant) {
    const tpl = await prisma.messageTemplate.create({
      data: {
        businessId: t.businessId,
        whatsappAccountId: t.accountId,
        providerTemplateId: `pt-${Math.random()}`,
        name: `report_${Math.floor(Math.random() * 1e6)}`,
        language: 'en',
        category: 'marketing',
        status: 'approved',
        providerStatus: 'APPROVED',
        components: [{ type: 'BODY', text: 'Hello' }],
        variables: [],
        lastSyncedAt: new Date(),
      },
    });
    const c = await prisma.campaign.create({
      data: {
        businessId: t.businessId,
        whatsappAccountId: t.accountId,
        templateId: tpl.id,
        name: 'Report campaign',
        status: 'completed',
        audience: { type: 'all' },
        startedAt: new Date(),
        recipientCount: 4,
        submittedCount: 2,
        failedCount: 1,
        skippedCount: 1,
        deliveredCount: 1,
        readCount: 1,
        undeliveredCount: 1,
        repliedCount: 1,
      },
    });
    const now = Date.now();
    const rows = [
      {
        status: 'submitted',
        msg: { status: 'read', statusRank: 5 },
        repliedAt: new Date(),
        lastReplyText: 'Is it valid on Sunday?',
        lastReplyAt: new Date(),
      },
      {
        status: 'submitted',
        msg: { status: 'failed', statusRank: 3, errorCode: '131049', errorTitle: 'Ecosystem' },
      },
      { status: 'failed', lastErrorCode: '131026', lastErrorMessage: 'Undeliverable' },
      { status: 'skipped', skipReason: 'no_consent' },
    ] as const;
    for (const [i, r] of rows.entries()) {
      const ct = await prisma.contact.create({
        data: { businessId: t.businessId, phoneE164: `+91987${String(now).slice(-5)}${i}0` },
      });
      const { msg, ...rest } = r as typeof r & { msg?: Record<string, unknown> };
      const rec = await prisma.campaignRecipient.create({
        data: {
          businessId: t.businessId,
          campaignId: c.id,
          contactId: ct.id,
          phoneE164: ct.phoneE164,
          ...rest,
          submittedAt: msg ? new Date() : null,
        },
      });
      if (msg) {
        await prisma.message.create({
          data: {
            businessId: t.businessId,
            whatsappAccountId: t.accountId,
            campaignRecipientId: rec.id,
            providerMessageId: `wamid.${Math.random()}`,
            deliveredAt: msg.status === 'read' ? new Date() : null,
            readAt: msg.status === 'read' ? new Date() : null,
            ...(msg as object),
          },
        });
      }
    }
    return c;
  }

  it('reports delivery for the period from the sending day, scoped to the business', async () => {
    const t = await tenant();
    const other = await tenant();
    const c = await deliveredCampaign(t);

    const res = await t.agent.get('/api/v1/analytics/overview?days=7').expect(200);
    expect(res.body.days).toBe(7);
    expect(res.body.timezone).toBe('Asia/Kolkata');
    expect(res.body.daily).toHaveLength(7);
    expect(res.body.totals).toEqual({
      campaigns: 1,
      submitted: 2,
      delivered: 1,
      read: 1,
      undelivered: 1,
      awaitingReport: 0,
      sendFailed: 1,
      replied: 1,
      optedOut: 0,
    });
    expect(res.body.daily.at(-1)).toMatchObject({ submitted: 2, delivered: 1, read: 1 });
    expect(res.body.topCampaigns[0]).toMatchObject({ id: c.id, submitted: 2, delivered: 1 });

    const theirs = await other.agent.get('/api/v1/analytics/overview').expect(200);
    expect(theirs.body.days).toBe(30);
    expect(theirs.body.totals.submitted).toBe(0);
    expect(theirs.body.topCampaigns).toEqual([]);

    await t.agent.get('/api/v1/analytics/overview?days=5').expect(400);

    // The dashboard counts failures the same way: refused + not delivered.
    const dash = await t.agent.get('/api/v1/dashboard/summary').expect(200);
    expect(dash.body.messages).toEqual({ sent: 2, delivered: 1, failed: 2 });
  });

  it('breaks a campaign down by skip reason and failure', async () => {
    const t = await tenant();
    const other = await tenant();
    const c = await deliveredCampaign(t);

    const res = await t.agent.get(`/api/v1/analytics/campaigns/${c.id}`).expect(200);
    expect(res.body.skipped).toEqual({ suppressed: 0, opted_out: 0, no_consent: 1 });
    expect(res.body.failures).toEqual(
      expect.arrayContaining([
        { stage: 'send', code: '131026', title: 'Undeliverable', count: 1 },
        { stage: 'delivery', code: '131049', title: 'Ecosystem', count: 1 },
      ]),
    );
    await other.agent.get(`/api/v1/analytics/campaigns/${c.id}`).expect(404);

    const rec = await t.agent.get(`/api/v1/campaigns/${c.id}/recipients`).expect(200);
    const read = rec.body.data.find(
      (r: { delivery: { status: string } | null }) => r.delivery?.status === 'read',
    );
    expect(read.repliedAt).not.toBeNull();
    expect(read.lastReply).toMatchObject({ text: 'Is it valid on Sunday?' });
    expect(rec.body.data.filter((r: { lastReply: unknown }) => r.lastReply === null)).toHaveLength(
      3,
    );
    expect(read.delivery.readAt).not.toBeNull();
    const detail = await t.agent.get(`/api/v1/campaigns/${c.id}`).expect(200);
    expect(detail.body.counts).toMatchObject({ delivered: 1, read: 1, undelivered: 1, replied: 1 });
  });
});
