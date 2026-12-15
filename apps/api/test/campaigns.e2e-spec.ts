import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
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

const dispatchQueue = { add: jest.fn(), close: jest.fn() };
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
    .useValue(dispatchQueue)
    .overrideProvider(WEBHOOK_QUEUE)
    .useValue({ addBulk: jest.fn(), close: jest.fn() })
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

beforeEach(() => dispatchQueue.add.mockClear());

interface Tenant {
  agent: TestAgent;
  businessId: string;
  userId: string;
  accountId: string;
}

let seq = 0;
async function tenant(): Promise<Tenant> {
  seq += 1;
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email: `camp${seq}-${Date.now()}@example.com`,
      password: 'secret123',
      businessName: `Campaign Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  // Sending needs a verified email; that flow is covered in auth.e2e-spec.
  await prisma.user.update({
    where: { id: res.body.user.id },
    data: { emailVerifiedAt: new Date() },
  });
  const n = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-12);
  const acc = await agent
    .post('/api/v1/whatsapp/accounts/manual')
    .send({ wabaId: `1${n}`, phoneNumberId: `2${n}`, accessToken: `EAAmock${n}`.padEnd(60, 'x') })
    .expect(201);
  return {
    agent,
    businessId: res.body.business.id,
    userId: res.body.user.id,
    accountId: acc.body.id,
  };
}

/** Templates normally arrive through the worker's sync; tests insert them directly. */
async function template(
  t: Tenant,
  over: {
    name?: string;
    status?: 'approved' | 'pending';
    category?: 'marketing' | 'utility' | 'authentication';
    image?: boolean;
  } = {},
) {
  const components = over.image
    ? [
        { type: 'HEADER', format: 'IMAGE' },
        { type: 'BODY', text: 'New batch for {{1}}' },
      ]
    : [
        { type: 'HEADER', format: 'TEXT', text: 'Offer for {{1}}' },
        { type: 'BODY', text: 'Hi {{1}}, {{2}} off this week' },
        {
          type: 'BUTTONS',
          buttons: [{ type: 'URL', text: 'View', url: 'https://example.com/{{1}}' }],
        },
      ];
  return prisma.messageTemplate.create({
    data: {
      businessId: t.businessId,
      whatsappAccountId: t.accountId,
      providerTemplateId: `pt-${Math.random()}`,
      name: over.name ?? `offer_${Math.floor(Math.random() * 1e6)}`,
      language: 'en',
      category: over.category ?? 'marketing',
      status: over.status ?? 'approved',
      providerStatus: (over.status ?? 'approved').toUpperCase(),
      components,
      headerFormat: over.image ? 'IMAGE' : 'TEXT',
      variables: [],
      lastSyncedAt: new Date(),
    },
  });
}

let phoneSeq = 0;
function phone(): string {
  phoneSeq += 1;
  return `+9198${String(Date.now()).slice(-4)}${String(phoneSeq).padStart(4, '0')}`;
}

/** `opted_in` opts in to marketing only (the default template category). */
async function contact(
  t: Tenant,
  consent: 'opted_in' | 'unknown',
  firstName?: string,
  categories: ('marketing' | 'utility')[] = ['marketing'],
) {
  const res = await t.agent
    .post('/api/v1/contacts')
    .send({
      phone: phone(),
      firstName,
      consent:
        consent === 'opted_in'
          ? { status: 'opted_in', categories, source: 'in_store', confirmed: true }
          : { status: 'unknown' },
    })
    .expect(201);
  return res.body as { id: string; phone: string };
}

const fullMapping = {
  'header.1': { source: 'field', field: 'first_name', fallback: 'you' },
  'body.1': { source: 'field', field: 'first_name', fallback: 'there' },
  'body.2': { source: 'text', value: '20%' },
  'button.0.1': { source: 'text', value: 'diwali' },
};

async function draft(t: Tenant, templateId: string, body: Record<string, unknown> = {}) {
  const res = await t.agent
    .post('/api/v1/campaigns')
    .send({ name: 'Diwali offer', templateId, audience: { type: 'all' }, ...body })
    .expect(201);
  return res.body as { id: string };
}

describe('Campaign drafts', () => {
  it('creates a draft tied to the template’s number, and edits it', async () => {
    const t = await tenant();
    const tpl = await template(t);
    const res = await t.agent
      .post('/api/v1/campaigns')
      .send({ name: ' Diwali offer ', templateId: tpl.id, audience: { type: 'all' } })
      .expect(201);
    expect(res.body).toMatchObject({
      name: 'Diwali offer',
      status: 'draft',
      template: { id: tpl.id, name: tpl.name, status: 'approved' },
      account: { id: t.accountId, provider: 'mock', isSimulated: true },
      audience: { type: 'all' },
      variableMapping: {},
      counts: { recipients: 0, pending: 0, submitted: 0, failed: 0, skipped: 0, cancelled: 0 },
      createdBy: { id: t.userId, fullName: 'Owner' },
    });

    const patched = await t.agent
      .patch(`/api/v1/campaigns/${res.body.id}`)
      .send({ name: 'Renamed', variableMapping: fullMapping })
      .expect(200);
    expect(patched.body).toMatchObject({ name: 'Renamed', variableMapping: fullMapping });

    const list = await t.agent.get('/api/v1/campaigns').expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].id).toBe(res.body.id);

    await t.agent.delete(`/api/v1/campaigns/${res.body.id}`).expect(204);
    await t.agent.get(`/api/v1/campaigns/${res.body.id}`).expect(404);
  });

  it('refuses templates and groups from another business', async () => {
    const a = await tenant();
    const b = await tenant();
    const foreignTpl = await template(b);
    const foreignGroup = await b.agent
      .post('/api/v1/contact-groups')
      .send({ name: 'VIP' })
      .expect(201);

    const badTpl = await a.agent
      .post('/api/v1/campaigns')
      .send({ name: 'x', templateId: foreignTpl.id, audience: { type: 'all' } })
      .expect(400);
    expect(badTpl.body.fieldErrors.templateId).toBeDefined();

    const own = await template(a);
    const badGroup = await a.agent
      .post('/api/v1/campaigns')
      .send({
        name: 'x',
        templateId: own.id,
        audience: { type: 'groups', groupIds: [foreignGroup.body.id] },
      })
      .expect(400);
    expect(badGroup.body.fieldErrors['audience.groupIds']).toBeDefined();

    const mine = await draft(a, own.id);
    await b.agent.get(`/api/v1/campaigns/${mine.id}`).expect(404);
    await b.agent.post(`/api/v1/campaigns/${mine.id}/validate`).expect(404);
    await b.agent.post(`/api/v1/campaigns/${mine.id}/start`).send({ confirm: true }).expect(404);
  });
});

describe('Validation', () => {
  it('counts only opted-in, unsuppressed contacts and explains what blocks sending', async () => {
    const t = await tenant();
    const tpl = await template(t);
    await contact(t, 'opted_in', 'Asha');
    await contact(t, 'opted_in', 'Ravi');
    await contact(t, 'unknown', 'Uploaded');
    const suppressed = await contact(t, 'opted_in', 'Stopped');
    await t.agent.post('/api/v1/suppression-list').send({ phone: suppressed.phone }).expect(201);

    const c = await draft(t, tpl.id);
    const first = await t.agent.post(`/api/v1/campaigns/${c.id}/validate`).expect(200);
    expect(first.body.audience).toEqual({
      total: 4,
      eligible: 2,
      // Adding to the opt-out list also opts the contact out; suppression takes precedence.
      skipped: { suppressed: 1, opted_out: 0, no_consent: 1 },
    });
    expect(first.body.canSend).toBe(false);
    expect(first.body.errors).toEqual([
      'Fill in every template variable (missing: header.1, body.1, body.2, button.0.1).',
    ]);
    expect(first.body.tier).toEqual({ limit: 1000, usedLast24h: 0 });
    expect(first.body.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('2 contacts will be skipped'),
        expect.stringContaining('simulated'),
      ]),
    );

    await t.agent
      .patch(`/api/v1/campaigns/${c.id}`)
      .send({ variableMapping: fullMapping })
      .expect(200);
    const ok = await t.agent.post(`/api/v1/campaigns/${c.id}/validate`).expect(200);
    expect(ok.body).toMatchObject({ canSend: true, errors: [], estimatedCostPaise: 173 });
  });

  it('blocks unapproved, authentication and media templates without a link, and empty audiences', async () => {
    const t = await tenant();
    await contact(t, 'opted_in', 'Asha');
    const pending = await draft(t, (await template(t, { status: 'pending' })).id, {
      variableMapping: fullMapping,
    });
    const res = await t.agent.post(`/api/v1/campaigns/${pending.id}/validate`).expect(200);
    expect(res.body.errors).toEqual([
      expect.stringMatching(/is in review\. Only approved templates/),
    ]);

    const otp = await draft(t, (await template(t, { category: 'authentication' })).id, {
      variableMapping: fullMapping,
    });
    const otpRes = await t.agent.post(`/api/v1/campaigns/${otp.id}/validate`).expect(200);
    expect(otpRes.body.errors).toEqual([expect.stringContaining('Authentication')]);

    const image = await draft(t, (await template(t, { image: true })).id, {
      variableMapping: { 'body.1': { source: 'text', value: 'NEET' } },
    });
    const imgRes = await t.agent.post(`/api/v1/campaigns/${image.id}/validate`).expect(200);
    expect(imgRes.body.errors).toEqual(['Add a link to the header image.']);
    await t.agent
      .patch(`/api/v1/campaigns/${image.id}`)
      .send({ headerMediaUrl: 'https://cdn.example.com/batch.jpg' })
      .expect(200);
    expect(
      (await t.agent.post(`/api/v1/campaigns/${image.id}/validate`).expect(200)).body.canSend,
    ).toBe(true);

    const group = await t.agent.post('/api/v1/contact-groups').send({ name: 'Empty' }).expect(201);
    const empty = await draft(t, (await template(t)).id, {
      variableMapping: fullMapping,
      audience: { type: 'groups', groupIds: [group.body.id] },
    });
    const emptyRes = await t.agent.post(`/api/v1/campaigns/${empty.id}/validate`).expect(200);
    expect(emptyRes.body.errors).toEqual([expect.stringContaining('No one in this audience')]);
    await t.agent.post(`/api/v1/campaigns/${empty.id}/start`).send({ confirm: true }).expect(400);
  });

  it('counts consent for the template category: utility templates need utility opt-in', async () => {
    const t = await tenant();
    await contact(t, 'opted_in', 'Marketing only');
    await contact(t, 'opted_in', 'Both', ['marketing', 'utility']);
    await contact(t, 'opted_in', 'Utility only', ['utility']);

    const utility = await draft(t, (await template(t, { category: 'utility' })).id, {
      variableMapping: fullMapping,
    });
    const res = await t.agent.post(`/api/v1/campaigns/${utility.id}/validate`).expect(200);
    expect(res.body.audience).toEqual({
      total: 3,
      eligible: 2,
      skipped: { suppressed: 0, opted_out: 0, no_consent: 1 },
    });
    expect(res.body.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('not opted in to utility messages')]),
    );

    const marketing = await draft(t, (await template(t)).id, { variableMapping: fullMapping });
    const m = await t.agent.post(`/api/v1/campaigns/${marketing.id}/validate`).expect(200);
    expect(m.body.audience.eligible).toBe(2);
  });

  it('respects the number’s messaging limit', async () => {
    const t = await tenant();
    await prisma.whatsAppAccount.update({
      where: { id: t.accountId },
      data: { messagingLimitTier: 'TIER_1' },
    });
    await contact(t, 'opted_in', 'Asha');
    await contact(t, 'opted_in', 'Ravi');
    const c = await draft(t, (await template(t)).id, { variableMapping: fullMapping });
    const res = await t.agent.post(`/api/v1/campaigns/${c.id}/validate`).expect(200);
    expect(res.body.errors).toEqual([expect.stringContaining('can message 1 people in 24 hours')]);
  });
});

describe('Lifecycle', () => {
  async function ready() {
    const t = await tenant();
    await contact(t, 'opted_in', 'Asha');
    const c = await draft(t, (await template(t)).id, { variableMapping: fullMapping });
    return { t, c };
  }

  it('starts only with explicit confirmation, queues a dispatch job and locks the draft', async () => {
    const { t, c } = await ready();
    await t.agent.post(`/api/v1/campaigns/${c.id}/start`).send({}).expect(400);
    expect(dispatchQueue.add).not.toHaveBeenCalled();

    const res = await t.agent
      .post(`/api/v1/campaigns/${c.id}/start`)
      .send({ confirm: true })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'queued', estimatedCostPaise: 86 });
    expect(dispatchQueue.add).toHaveBeenCalledWith(
      'dispatch',
      { kind: 'dispatch', campaignId: c.id, businessId: t.businessId },
      { jobId: `dispatch-${c.id}` },
    );
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { businessId: t.businessId, action: 'campaign.start', entityId: c.id },
    });
    expect(audit.metadata).toEqual({ eligible: 1, estimatedCostPaise: 86 });

    await t.agent.post(`/api/v1/campaigns/${c.id}/start`).send({ confirm: true }).expect(409);
    await t.agent.patch(`/api/v1/campaigns/${c.id}`).send({ name: 'x' }).expect(409);
    await t.agent.delete(`/api/v1/campaigns/${c.id}`).expect(409);
    await t.agent.post(`/api/v1/campaigns/${c.id}/validate`).expect(409);
  });

  it('refuses to start or schedule until the email is verified', async () => {
    const { t, c } = await ready();
    await prisma.user.update({ where: { id: t.userId }, data: { emailVerifiedAt: null } });

    const started = await t.agent
      .post(`/api/v1/campaigns/${c.id}/start`)
      .send({ confirm: true })
      .expect(403);
    expect(started.body.message).toBe('Verify your email address before sending campaigns');
    await t.agent
      .post(`/api/v1/campaigns/${c.id}/schedule`)
      .send({ scheduledAt: new Date(Date.now() + 3_600_000).toISOString() })
      .expect(403);
    expect(dispatchQueue.add).not.toHaveBeenCalled();

    await prisma.user.update({ where: { id: t.userId }, data: { emailVerifiedAt: new Date() } });
    await t.agent.post(`/api/v1/campaigns/${c.id}/start`).send({ confirm: true }).expect(200);
  });

  it('schedules within the allowed window and can cancel before it goes out', async () => {
    const { t, c } = await ready();
    const soon = await t.agent
      .post(`/api/v1/campaigns/${c.id}/schedule`)
      .send({ scheduledAt: new Date(Date.now() + 30_000).toISOString() })
      .expect(400);
    expect(soon.body.fieldErrors.scheduledAt).toBeDefined();

    const at = new Date(Date.now() + 3_600_000);
    const res = await t.agent
      .post(`/api/v1/campaigns/${c.id}/schedule`)
      .send({ scheduledAt: at.toISOString() })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'scheduled', scheduledAt: at.toISOString() });
    expect(dispatchQueue.add).not.toHaveBeenCalled();

    const scheduled = await t.agent.get('/api/v1/campaigns?status=scheduled').expect(200);
    expect(scheduled.body.data.map((x: { id: string }) => x.id)).toEqual([c.id]);

    const cancelled = await t.agent.post(`/api/v1/campaigns/${c.id}/cancel`).expect(200);
    expect(cancelled.body.status).toBe('cancelled');
    await t.agent.post(`/api/v1/campaigns/${c.id}/cancel`).expect(409);
  });

  it('pauses, resumes and cancels a sending campaign', async () => {
    const { t, c } = await ready();
    await t.agent.post(`/api/v1/campaigns/${c.id}/pause`).expect(409); // still a draft

    await t.agent.post(`/api/v1/campaigns/${c.id}/start`).send({ confirm: true }).expect(200);
    // Simulate the worker having dispatched: one recipient waiting, one already accepted.
    const contacts = await prisma.contact.findMany({ where: { businessId: t.businessId } });
    const extra = await contact(t, 'opted_in', 'Ravi');
    await prisma.campaignRecipient.createMany({
      data: [
        {
          businessId: t.businessId,
          campaignId: c.id,
          contactId: contacts[0]!.id,
          phoneE164: contacts[0]!.phoneE164,
          status: 'queued',
        },
        {
          businessId: t.businessId,
          campaignId: c.id,
          contactId: extra.id,
          phoneE164: extra.phone,
          status: 'submitted',
        },
      ],
    });
    await prisma.campaign.update({
      where: { id: c.id },
      data: { status: 'sending', recipientCount: 2, submittedCount: 1 },
    });

    expect((await t.agent.post(`/api/v1/campaigns/${c.id}/pause`).expect(200)).body.status).toBe(
      'paused',
    );
    dispatchQueue.add.mockClear();
    const resumed = await t.agent.post(`/api/v1/campaigns/${c.id}/resume`).expect(200);
    expect(resumed.body.status).toBe('sending');
    expect(dispatchQueue.add).toHaveBeenCalledWith(
      'resume',
      { kind: 'resume', campaignId: c.id, businessId: t.businessId },
      { jobId: expect.stringMatching(new RegExp(`^resume-${c.id}-\\d+$`)) },
    );

    const cancelled = await t.agent.post(`/api/v1/campaigns/${c.id}/cancel`).expect(200);
    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      counts: { recipients: 2, submitted: 1, cancelled: 1, pending: 0 },
    });

    const recipients = await t.agent
      .get(`/api/v1/campaigns/${c.id}/recipients?status=cancelled`)
      .expect(200);
    expect(recipients.body.meta.total).toBe(1);
    expect(recipients.body.data[0]).toMatchObject({
      name: 'Asha',
      status: 'cancelled',
      skipReason: null,
    });
  });

  it('will not resume while the number is disconnected', async () => {
    const { t, c } = await ready();
    await t.agent.post(`/api/v1/campaigns/${c.id}/start`).send({ confirm: true }).expect(200);
    await prisma.campaign.update({ where: { id: c.id }, data: { status: 'paused' } });
    await t.agent.delete(`/api/v1/whatsapp/accounts/${t.accountId}`).expect(204);
    const res = await t.agent.post(`/api/v1/campaigns/${c.id}/resume`).expect(409);
    expect(res.body.message).toMatch(/Reconnect/);
  });

  it('duplicates any campaign as a new draft', async () => {
    const { t, c } = await ready();
    await t.agent.post(`/api/v1/campaigns/${c.id}/start`).send({ confirm: true }).expect(200);
    const copy = await t.agent.post(`/api/v1/campaigns/${c.id}/duplicate`).expect(201);
    expect(copy.body).toMatchObject({
      name: 'Copy of Diwali offer',
      status: 'draft',
      variableMapping: fullMapping,
      counts: { recipients: 0 },
    });
    expect(copy.body.id).not.toBe(c.id);
  });

  it('lets members prepare and pause, but only admins start, schedule, resume and cancel', async () => {
    const { t, c } = await ready();
    const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: t.userId } });
    const email = `camp-member-${Date.now()}@example.com`;
    await prisma.user.create({
      data: {
        email,
        fullName: 'Member',
        passwordHash,
        memberships: { create: { businessId: t.businessId, role: 'member' } },
      },
    });
    const member = request.agent(app.getHttpServer());
    await member.post('/api/v1/auth/login').send({ email, password: 'secret123' }).expect(200);

    await member.post(`/api/v1/campaigns/${c.id}/validate`).expect(200);
    await member.patch(`/api/v1/campaigns/${c.id}`).send({ name: 'Edited by member' }).expect(200);
    await member.post(`/api/v1/campaigns/${c.id}/start`).send({ confirm: true }).expect(403);
    await member
      .post(`/api/v1/campaigns/${c.id}/schedule`)
      .send({ scheduledAt: new Date(Date.now() + 3_600_000).toISOString() })
      .expect(403);
    await member.post(`/api/v1/campaigns/${c.id}/cancel`).expect(403);
    await member.post(`/api/v1/campaigns/${c.id}/resume`).expect(403);

    await t.agent.post(`/api/v1/campaigns/${c.id}/start`).send({ confirm: true }).expect(200);
    await prisma.campaign.update({ where: { id: c.id }, data: { status: 'sending' } });
    await member.post(`/api/v1/campaigns/${c.id}/pause`).expect(200);
  });

  it('shows campaigns on the dashboard', async () => {
    const { t, c } = await ready();
    const res = await t.agent.get('/api/v1/dashboard/summary').expect(200);
    expect(res.body.campaigns).toEqual({ total: 1 });
    expect(res.body.recentCampaigns).toEqual([
      { id: c.id, name: 'Diwali offer', status: 'draft', createdAt: expect.any(String) },
    ]);
  });
});
