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
import { WATI_PROVIDER_FACTORY } from '../src/whatsapp/whatsapp.tokens';
import { WatiProvider } from '@wa/whatsapp';

const syncQueue = { add: jest.fn(), close: jest.fn() };

/** Stands in for Wati's servers behind the real WatiProvider: keys containing "revoked" get 401. */
const watiCalls: { url: string; auth: string }[] = [];
const watiFetch = async (url: URL, init: RequestInit) => {
  const auth = (init.headers as Record<string, string>).Authorization ?? '';
  watiCalls.push({ url: url.toString(), auth });
  if (auth.includes('revoked')) return new Response('', { status: 401 });
  return new Response(
    JSON.stringify({
      channels: [
        {
          id: 'wa1',
          name: 'Default',
          channel: 'WhatsApp',
          account_name: 'Wati Sandbox',
          phone_number: '14798024855',
          is_sandbox: true,
        },
      ],
    }),
  );
};
let app: NestExpressApplication;
let prisma: PrismaService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn(), getJobCounts: async () => ({}) })
    .overrideProvider(CONTACT_IMPORT_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn() })
    .overrideProvider(CAMPAIGN_DISPATCH_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn() })
    .overrideProvider(WEBHOOK_QUEUE)
    .useValue({ addBulk: jest.fn(), close: jest.fn() })
    .overrideProvider(BILLING_SYNC_QUEUE)
    .useValue({ addBulk: jest.fn(), close: jest.fn() })
    .overrideProvider(TEMPLATE_SYNC_QUEUE)
    .useValue(syncQueue)
    .overrideProvider(WATI_PROVIDER_FACTORY)
    .useValue(
      (host: string) => new WatiProvider({ host, fetch: watiFetch as unknown as typeof fetch }),
    )
    .compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => syncQueue.add.mockClear());

let seq = 0;
async function tenant(): Promise<{ agent: TestAgent; businessId: string; userId: string }> {
  seq += 1;
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email: `wa${seq}-${Date.now()}@example.com`,
      password: 'secret123',
      businessName: `WA Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  return { agent, businessId: res.body.business.id, userId: res.body.user.id };
}

/** Unique Meta-style ids per test so the global phone-number uniqueness doesn't collide across runs. */
function ids() {
  const n = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-12);
  return { wabaId: `1${n}`, phoneNumberId: `2${n}`, accessToken: `EAAmock${n}`.padEnd(60, 'x') };
}

describe('WhatsApp accounts', () => {
  it('reports demo mode without exposing any secret', async () => {
    const t = await tenant();
    const res = await t.agent.get('/api/v1/whatsapp/config').expect(200);
    expect(res.body).toEqual({ provider: 'mock', embeddedSignup: null });
  });

  it('connects a number, stores the token encrypted and never returns it', async () => {
    const t = await tenant();
    const input = ids();
    const res = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(input).expect(201);
    expect(res.body).toMatchObject({
      wabaId: input.wabaId,
      phoneNumberId: input.phoneNumberId,
      displayPhoneNumber: expect.stringMatching(/^\+91 90000 /),
      status: 'connected',
      isSimulated: true,
      qualityRating: 'GREEN',
    });
    expect(JSON.stringify(res.body)).not.toContain(input.accessToken);
    expect(Object.keys(res.body)).not.toContain('accessTokenEncrypted');

    const row = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.accessTokenEncrypted).toMatch(/^v1:/);
    expect(row.accessTokenEncrypted).not.toContain(input.accessToken);

    expect(syncQueue.add).toHaveBeenCalledWith(
      'sync',
      { accountId: res.body.id, businessId: t.businessId },
      { deduplication: { id: `template-sync-${res.body.id}` } },
    );
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { businessId: t.businessId, action: 'whatsapp.connect' },
    });
    expect(JSON.stringify(audit.metadata)).not.toContain(input.accessToken);

    const list = await t.agent.get('/api/v1/whatsapp/accounts').expect(200);
    expect(list.body.map((a: { id: string }) => a.id)).toEqual([res.body.id]);
  });

  it('explains bad input field by field', async () => {
    const t = await tenant();
    const bad = await t.agent
      .post('/api/v1/whatsapp/accounts/manual')
      .send({ ...ids(), wabaId: 'my-waba' })
      .expect(400);
    expect(bad.body.fieldErrors.wabaId).toBeDefined();

    const expired = await t.agent
      .post('/api/v1/whatsapp/accounts/manual')
      .send({ ...ids(), accessToken: 'EAA-this-token-has-expired-long-enough' })
      .expect(400);
    expect(expired.body.fieldErrors).toEqual({
      accessToken: ['This access token is invalid or has expired'],
    });

    const mismatch = await t.agent
      .post('/api/v1/whatsapp/accounts/manual')
      .send({ ...ids(), wabaId: '1234560000' })
      .expect(400);
    expect(mismatch.body.fieldErrors.wabaId[0]).toMatch(/does not belong/);
    expect(await prisma.whatsAppAccount.count({ where: { businessId: t.businessId } })).toBe(0);
  });

  it("connects when WhatsApp can't list the account's numbers (Meta's test account)", async () => {
    const t = await tenant();
    const input = { ...ids(), wabaId: '1234569999' };
    const res = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(input).expect(201);
    expect(res.body).toMatchObject({ wabaId: '1234569999', status: 'connected' });
  });

  it('refuses a number already connected to another business, but lets the owner reconnect it', async () => {
    const a = await tenant();
    const b = await tenant();
    const input = ids();
    const first = await a.agent.post('/api/v1/whatsapp/accounts/manual').send(input).expect(201);

    const taken = await b.agent.post('/api/v1/whatsapp/accounts/manual').send(input).expect(409);
    expect(taken.body.fieldErrors.phoneNumberId).toBeDefined();

    await a.agent.delete(`/api/v1/whatsapp/accounts/${first.body.id}`).expect(204);
    const again = await a.agent
      .post('/api/v1/whatsapp/accounts/manual')
      .send({ ...input, accessToken: input.accessToken.replace('x', 'y') })
      .expect(201);
    expect(again.body).toMatchObject({ id: first.body.id, status: 'connected' });
  });

  it('disconnect wipes the token; verify and sync then refuse', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    await t.agent.delete(`/api/v1/whatsapp/accounts/${acc.body.id}`).expect(204);

    const row = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: acc.body.id } });
    expect(row).toMatchObject({ status: 'disconnected', accessTokenEncrypted: null });
    await t.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/verify`).expect(409);
    await t.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/sync-templates`).expect(409);
  });

  it('verify marks an expired token for reconnection', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    const ok = await t.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/verify`).expect(200);
    expect(ok.body.status).toBe('connected');

    // Simulate Meta expiring the token: the mock treats tokens containing "expired" as expired.
    const { createTokenCipher } = await import('@wa/whatsapp');
    const cipher = createTokenCipher(process.env.ENCRYPTION_KEY!);
    await prisma.whatsAppAccount.update({
      where: { id: acc.body.id },
      data: { accessTokenEncrypted: cipher.encrypt('EAA-now-expired-token') },
    });
    const res = await t.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/verify`).expect(200);
    expect(res.body).toMatchObject({
      status: 'token_expired',
      lastError: expect.stringMatching(/no longer valid/),
    });
    await t.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/sync-templates`).expect(409);
  });

  it('queues a template sync on request', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    syncQueue.add.mockClear();
    await t.agent
      .post(`/api/v1/whatsapp/accounts/${acc.body.id}/sync-templates`)
      .expect(202, { queued: true });
    expect(syncQueue.add).toHaveBeenCalledTimes(1);
  });

  it('keeps accounts tenant-scoped', async () => {
    const a = await tenant();
    const b = await tenant();
    const acc = await a.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    await b.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/verify`).expect(404);
    await b.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/sync-templates`).expect(404);
    await b.agent.delete(`/api/v1/whatsapp/accounts/${acc.body.id}`).expect(404);
    expect((await b.agent.get('/api/v1/whatsapp/accounts').expect(200)).body).toEqual([]);
  });

  it('only admins can connect, verify or disconnect; members can view and sync', async () => {
    const owner = await tenant();
    const acc = await owner.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: owner.userId } });
    const email = `wa-member-${Date.now()}@example.com`;
    await prisma.user.create({
      data: {
        email,
        fullName: 'Member',
        passwordHash,
        memberships: { create: { businessId: owner.businessId, role: 'member' } },
      },
    });
    const member = request.agent(app.getHttpServer());
    await member.post('/api/v1/auth/login').send({ email, password: 'secret123' }).expect(200);

    await member.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(403);
    await member.post(`/api/v1/whatsapp/accounts/${acc.body.id}/verify`).expect(403);
    await member.delete(`/api/v1/whatsapp/accounts/${acc.body.id}`).expect(403);
    await member.get('/api/v1/whatsapp/accounts').expect(200);
    await member.post(`/api/v1/whatsapp/accounts/${acc.body.id}/sync-templates`).expect(202);
  });

  it('embedded signup is unavailable in demo mode', async () => {
    const t = await tenant();
    await t.agent
      .post('/api/v1/whatsapp/accounts/embedded-signup')
      .send({ code: 'AQBcode1234567', wabaId: '1234567', phoneNumberId: '7654321' })
      .expect(400);
  });
});

describe('Wati', () => {
  const tenantId = () => String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 100));
  const key = (k = 'good') => `eyJhbGciOiJIUzI1NiJ9.${k}.${'x'.repeat(30)}`;

  it('connects a Wati workspace with its Base URL and API key', async () => {
    const t = await tenant();
    const tid = tenantId();
    watiCalls.length = 0;
    const res = await t.agent
      .post('/api/v1/whatsapp/accounts/wati')
      .send({ baseUrl: `https://live-mt-server.wati.io/${tid}`, apiKey: `Bearer ${key()}` })
      .expect(201);
    expect(res.body).toMatchObject({
      provider: 'wati',
      apiHost: 'https://live-mt-server.wati.io',
      wabaId: tid,
      phoneNumberId: `wati:${tid}`,
      displayPhoneNumber: '+1 479 802 4855',
      verifiedName: 'Wati Sandbox',
      isSimulated: false,
      status: 'connected',
    });
    expect(JSON.stringify(res.body)).not.toContain(key());
    expect(watiCalls).toEqual([
      {
        url: 'https://live-mt-server.wati.io/api/ext/v3/channels?page_number=1&page_size=1',
        auth: `Bearer ${key()}`,
      },
    ]);
    const row = await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.accessTokenEncrypted).toMatch(/^v1:/);
    expect(syncQueue.add).toHaveBeenCalledWith(
      'sync',
      { accountId: res.body.id, businessId: t.businessId },
      expect.anything(),
    );
  });

  it('refuses non-Wati addresses before making any request', async () => {
    const t = await tenant();
    watiCalls.length = 0;
    for (const baseUrl of [
      'https://evil.example/123456',
      'http://live-mt-server.wati.io/123456',
      'https://169.254.169.254/123456',
    ]) {
      const res = await t.agent
        .post('/api/v1/whatsapp/accounts/wati')
        .send({ baseUrl, apiKey: key() })
        .expect(400);
      expect(res.body.fieldErrors.baseUrl).toBeDefined();
    }
    expect(watiCalls).toEqual([]);
  });

  it('reports a rejected key on the API key field', async () => {
    const t = await tenant();
    const res = await t.agent
      .post('/api/v1/whatsapp/accounts/wati')
      .send({ baseUrl: `https://live-mt-server.wati.io/${tenantId()}`, apiKey: key('revoked') })
      .expect(400);
    expect(res.body.fieldErrors.apiKey[0]).toMatch(/did not accept this API key/);
  });

  it('keeps a Wati workspace with one business, and verify uses the stored key', async () => {
    const a = await tenant();
    const b = await tenant();
    const baseUrl = `https://live-mt-server.wati.io/${tenantId()}`;
    const acc = await a.agent
      .post('/api/v1/whatsapp/accounts/wati')
      .send({ baseUrl, apiKey: key() })
      .expect(201);
    const taken = await b.agent
      .post('/api/v1/whatsapp/accounts/wati')
      .send({ baseUrl, apiKey: key() })
      .expect(409);
    expect(taken.body.fieldErrors.baseUrl).toBeDefined();

    watiCalls.length = 0;
    expect(
      (await a.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/verify`).expect(200)).body
        .status,
    ).toBe('connected');
    expect(watiCalls[0]?.auth).toBe(`Bearer ${key()}`);

    // The key is revoked in Wati: verify flags the account for reconnection.
    const { createTokenCipher } = await import('@wa/whatsapp');
    await prisma.whatsAppAccount.update({
      where: { id: acc.body.id },
      data: {
        accessTokenEncrypted: createTokenCipher(process.env.ENCRYPTION_KEY!).encrypt(
          key('revoked'),
        ),
      },
    });
    const res = await a.agent.post(`/api/v1/whatsapp/accounts/${acc.body.id}/verify`).expect(200);
    expect(res.body).toMatchObject({
      status: 'token_expired',
      lastError: expect.stringMatching(/did not accept/),
    });
  });

  it('existing direct accounts report their provider', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    expect(acc.body).toMatchObject({ provider: 'mock', apiHost: null });
  });
});

describe('Templates', () => {
  async function seedTemplates(businessId: string, accountId: string) {
    const base = {
      businessId,
      whatsappAccountId: accountId,
      lastSyncedAt: new Date(),
      parameterFormat: 'positional',
      variables: [],
    };
    await prisma.messageTemplate.createMany({
      data: [
        {
          ...base,
          providerTemplateId: 't1',
          name: 'festival_offer',
          language: 'en',
          category: 'marketing',
          status: 'approved',
          providerStatus: 'APPROVED',
          components: [{ type: 'BODY', text: 'Hi {{1}}' }],
          variables: ['body.1'],
        },
        {
          ...base,
          providerTemplateId: 't2',
          name: 'order_ready',
          language: 'en',
          category: 'utility',
          status: 'pending',
          providerStatus: 'IN_APPEAL',
          components: [],
        },
        {
          ...base,
          providerTemplateId: 't3',
          name: 'old_offer',
          language: 'en',
          category: 'marketing',
          status: 'deleted',
          providerStatus: 'DELETED',
          components: [],
        },
      ],
    });
  }

  it('lists, filters and fetches templates, hiding deleted ones by default', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    await seedTemplates(t.businessId, acc.body.id);

    const all = await t.agent.get('/api/v1/templates').expect(200);
    expect(all.body.map((x: { name: string }) => x.name)).toEqual([
      'festival_offer',
      'order_ready',
    ]);
    expect(all.body[0]).toMatchObject({
      accountId: acc.body.id,
      isSimulated: true,
      category: 'marketing',
      status: 'approved',
      variables: ['body.1'],
      components: [{ type: 'BODY', text: 'Hi {{1}}' }],
    });

    const marketing = await t.agent
      .get('/api/v1/templates?category=marketing&status=approved')
      .expect(200);
    expect(marketing.body).toHaveLength(1);
    const deleted = await t.agent.get('/api/v1/templates?status=deleted').expect(200);
    expect(deleted.body.map((x: { name: string }) => x.name)).toEqual(['old_offer']);
    const search = await t.agent.get('/api/v1/templates?q=ORDER').expect(200);
    expect(search.body.map((x: { name: string }) => x.name)).toEqual(['order_ready']);
    await t.agent.get('/api/v1/templates?status=bogus').expect(400);

    const one = await t.agent.get(`/api/v1/templates/${all.body[0].id}`).expect(200);
    expect(one.body.name).toBe('festival_offer');
  });

  it('does not leak templates across businesses', async () => {
    const a = await tenant();
    const b = await tenant();
    const acc = await a.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    await seedTemplates(a.businessId, acc.body.id);
    const mine = await a.agent.get('/api/v1/templates').expect(200);

    expect((await b.agent.get('/api/v1/templates').expect(200)).body).toEqual([]);
    await b.agent.get(`/api/v1/templates/${mine.body[0].id}`).expect(404);
  });

  it('dashboard reflects the connected number and approved templates', async () => {
    const t = await tenant();
    const before = await t.agent.get('/api/v1/dashboard/summary').expect(200);
    expect(before.body.whatsapp).toEqual({
      status: 'not_connected',
      displayPhoneNumber: null,
      isSimulated: false,
      approvedTemplates: 0,
    });

    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    await seedTemplates(t.businessId, acc.body.id);
    const after = await t.agent.get('/api/v1/dashboard/summary').expect(200);
    expect(after.body.whatsapp).toEqual({
      status: 'connected',
      displayPhoneNumber: acc.body.displayPhoneNumber,
      isSimulated: true,
      approvedTemplates: 1,
    });
  });
});

describe('Hand-added templates', () => {
  const helloWorld = {
    name: 'hello_world',
    language: 'en_US',
    category: 'utility',
    headerText: 'Hello World',
    bodyText:
      'Welcome and congratulations!! This message demonstrates your ability to send a WhatsApp message.',
    footerText: 'WhatsApp Business Platform sample message',
  };

  it('are allowed only for numbers whose templates WhatsApp will not list', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    expect(acc.body.templatesNotListable).toBe(false);
    const refused = await t.agent
      .post(`/api/v1/whatsapp/accounts/${acc.body.id}/templates`)
      .send(helloWorld)
      .expect(409);
    expect(refused.body.message).toMatch(/Sync templates/);

    // What the worker records when Meta answers "not supported for this account".
    await prisma.whatsAppAccount.update({
      where: { id: acc.body.id },
      data: { templatesNotListable: true },
    });
    const listed = await t.agent.get('/api/v1/whatsapp/accounts').expect(200);
    expect(listed.body[0].templatesNotListable).toBe(true);

    const res = await t.agent
      .post(`/api/v1/whatsapp/accounts/${acc.body.id}/templates`)
      .send(helloWorld)
      .expect(201);
    expect(res.body).toMatchObject({
      name: 'hello_world',
      language: 'en_US',
      category: 'utility',
      status: 'approved',
      isManual: true,
      headerFormat: 'TEXT',
      variables: [],
      parameterFormat: 'positional',
    });
    expect(res.body.components.map((c: { type: string }) => c.type)).toEqual([
      'HEADER',
      'BODY',
      'FOOTER',
    ]);
    const dup = await t.agent
      .post(`/api/v1/whatsapp/accounts/${acc.body.id}/templates`)
      .send(helloWorld)
      .expect(409);
    expect(dup.body.fieldErrors.name).toBeDefined();

    const named = await t.agent
      .post(`/api/v1/whatsapp/accounts/${acc.body.id}/templates`)
      .send({ name: 'greet', language: 'en', category: 'marketing', bodyText: 'Hi {{first_name}}' })
      .expect(201);
    expect(named.body).toMatchObject({ parameterFormat: 'named', variables: ['body.first_name'] });

    expect(
      await prisma.auditLog.count({
        where: { businessId: t.businessId, action: 'template.add_manual' },
      }),
    ).toBe(2);
  });

  it('validate input, stay tenant-scoped and need an admin', async () => {
    const owner = await tenant();
    const other = await tenant();
    const acc = await owner.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    await prisma.whatsAppAccount.update({
      where: { id: acc.body.id },
      data: { templatesNotListable: true },
    });
    const bad = await owner.agent
      .post(`/api/v1/whatsapp/accounts/${acc.body.id}/templates`)
      .send({ ...helloWorld, name: 'Hello World', language: 'English', category: 'authentication' })
      .expect(400);
    expect(Object.keys(bad.body.fieldErrors).sort()).toEqual(['category', 'language', 'name']);
    await other.agent
      .post(`/api/v1/whatsapp/accounts/${acc.body.id}/templates`)
      .send(helloWorld)
      .expect(404);

    const { passwordHash } = await prisma.user.findFirstOrThrow({
      where: { memberships: { some: { businessId: owner.businessId } } },
    });
    const email = `wa-member-tpl-${Date.now()}@example.com`;
    await prisma.user.create({
      data: {
        email,
        fullName: 'Member',
        passwordHash,
        memberships: { create: { businessId: owner.businessId, role: 'member' } },
      },
    });
    const member = request.agent(app.getHttpServer());
    await member.post('/api/v1/auth/login').send({ email, password: 'secret123' }).expect(200);
    await member
      .post(`/api/v1/whatsapp/accounts/${acc.body.id}/templates`)
      .send(helloWorld)
      .expect(403);
  });
});

describe('Creating templates for review', () => {
  const definition = (accountId: string, patch: Record<string, unknown> = {}) => ({
    accountId,
    name: 'diwali_offer',
    language: 'en_US',
    category: 'marketing',
    headerFormat: 'text',
    headerText: 'Offer for {{1}}',
    headerExample: 'Asha',
    bodyText: 'Hi {{1}}, enjoy {{2}} off this week.',
    bodyExamples: ['Asha', '20%'],
    footerText: 'Reply STOP to opt out',
    buttons: [
      {
        type: 'url',
        text: 'View offer',
        url: 'https://example.com/o/{{1}}',
        urlExample: 'https://example.com/o/diwali',
      },
      { type: 'quick_reply', text: 'Stop promotions' },
    ],
    ...patch,
  });
  const submit = (agent: TestAgent, def: unknown) =>
    agent.post('/api/v1/templates').field('definition', JSON.stringify(def));
  // Smallest valid PNG header bytes are enough: only the type and size are checked here.
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

  it('sends the template to WhatsApp, stores it as in review, and sync brings the decision', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);

    const res = await submit(t.agent, definition(acc.body.id)).expect(201);
    expect(res.body).toMatchObject({
      name: 'diwali_offer',
      language: 'en_US',
      category: 'marketing',
      status: 'pending',
      providerStatus: 'PENDING',
      headerFormat: 'TEXT',
      parameterFormat: 'positional',
      variables: ['header.1', 'body.1', 'body.2', 'button.1.1'],
      isManual: false,
    });
    expect(res.body.submittedAt).toEqual(expect.any(String));
    // Quick replies are grouped before link buttons, as WhatsApp requires.
    expect(res.body.components.at(-1).buttons.map((b: { type: string }) => b.type)).toEqual([
      'QUICK_REPLY',
      'URL',
    ]);
    const listed = await t.agent.get('/api/v1/templates?status=pending').expect(200);
    expect(listed.body.map((x: { id: string }) => x.id)).toContain(res.body.id);

    const dup = await submit(t.agent, definition(acc.body.id)).expect(409);
    expect(dup.body.fieldErrors.name).toBeDefined();
    expect(
      await prisma.auditLog.count({
        where: { businessId: t.businessId, action: 'template.submit' },
      }),
    ).toBe(1);
  });

  it('needs a sample of the right type for media headers and uploads it', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    const def = definition(acc.body.id, {
      name: 'new_batch',
      headerFormat: 'image',
      headerText: undefined,
    });

    const missing = await submit(t.agent, def).expect(400);
    expect(missing.body.fieldErrors.headerSample[0]).toMatch(/sample image/);
    const wrong = await submit(t.agent, def)
      .attach('headerSample', Buffer.from('hello'), {
        filename: 'a.txt',
        contentType: 'text/plain',
      })
      .expect(400);
    expect(wrong.body.fieldErrors.headerSample[0]).toMatch(/JPG or PNG/);

    const res = await submit(t.agent, def)
      .attach('headerSample', png, { filename: 'offer.png', contentType: 'image/png' })
      .expect(201);
    expect(res.body.headerFormat).toBe('IMAGE');
    expect(res.body.components[0]).toEqual({
      type: 'HEADER',
      format: 'IMAGE',
      example: { header_handle: [expect.stringMatching(/^mock-handle-/)] },
    });
  });

  it('validates the definition, stays tenant-scoped, needs an admin and refuses Wati numbers', async () => {
    const owner = await tenant();
    const other = await tenant();
    const acc = await owner.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);

    const bad = await submit(
      owner.agent,
      definition(acc.body.id, {
        name: 'Diwali Offer',
        bodyText: 'Hi {{name}} there',
        bodyExamples: [],
      }),
    ).expect(400);
    expect(Object.keys(bad.body.fieldErrors).sort()).toEqual(['bodyText', 'name']);
    await owner.agent.post('/api/v1/templates').field('definition', '{not json').expect(400);

    const foreign = await submit(other.agent, definition(acc.body.id)).expect(400);
    expect(foreign.body.fieldErrors.accountId).toBeDefined();

    const tid = String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 100));
    const wati = await owner.agent
      .post('/api/v1/whatsapp/accounts/wati')
      .send({
        baseUrl: `https://live-mt-server.wati.io/${tid}`,
        apiKey: `eyJhbGciOiJIUzI1NiJ9.good.${'x'.repeat(30)}`,
      })
      .expect(201);
    const refused = await submit(owner.agent, definition(wati.body.id)).expect(409);
    expect(refused.body.message).toMatch(/created in Wati/);

    const { passwordHash } = await prisma.user.findFirstOrThrow({
      where: { memberships: { some: { businessId: owner.businessId } } },
    });
    const email = `wa-member-create-${Date.now()}@example.com`;
    await prisma.user.create({
      data: {
        email,
        fullName: 'Member',
        passwordHash,
        memberships: { create: { businessId: owner.businessId, role: 'member' } },
      },
    });
    const member = request.agent(app.getHttpServer());
    await member.post('/api/v1/auth/login').send({ email, password: 'secret123' }).expect(200);
    await submit(member, definition(acc.body.id)).expect(403);
  });
});

describe('Deleting templates', () => {
  let n = 0;
  async function template(
    businessId: string,
    accountId: string,
    patch: Partial<{ providerTemplateId: string; name: string; status: 'approved' }> = {},
  ) {
    n += 1;
    return prisma.messageTemplate.create({
      data: {
        businessId,
        whatsappAccountId: accountId,
        providerTemplateId: `55${n}`,
        name: `tpl_${n}`,
        language: 'en',
        category: 'utility',
        status: 'approved',
        providerStatus: 'APPROVED',
        components: [{ type: 'BODY', text: 'Hello' }],
        variables: [],
        lastSyncedAt: new Date(),
        ...patch,
      },
    });
  }
  const campaign = (
    t: { businessId: string; whatsappAccountId: string; id: string },
    status: 'scheduled' | 'completed',
  ) =>
    prisma.campaign.create({
      data: {
        businessId: t.businessId,
        whatsappAccountId: t.whatsappAccountId,
        templateId: t.id,
        name: `Campaign ${status}`,
        status,
        audience: { kind: 'all' },
      },
    });

  it('deletes in WhatsApp, removes unused hand-added ones and keeps what campaigns still need', async () => {
    const t = await tenant();
    const acc = await t.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    const synced = await template(t.businessId, acc.body.id);
    const manualUnused = await template(t.businessId, acc.body.id, {
      providerTemplateId: `manual-${Date.now()}-a`,
    });
    const manualUsed = await template(t.businessId, acc.body.id, {
      providerTemplateId: `manual-${Date.now()}-b`,
    });
    await campaign(manualUsed, 'completed');
    const scheduled = await template(t.businessId, acc.body.id);
    await campaign(scheduled, 'scheduled');

    const res = await t.agent
      .post('/api/v1/templates/delete')
      .send({ ids: [synced.id, manualUnused.id, manualUsed.id, scheduled.id] })
      .expect(200);
    expect(res.body).toEqual({
      deleted: 3,
      removedLocally: 0,
      failed: [
        {
          id: scheduled.id,
          name: scheduled.name,
          reason: 'Used by a scheduled or running campaign',
        },
      ],
    });
    const rows = await prisma.messageTemplate.findMany({
      where: { whatsappAccountId: acc.body.id },
      select: { id: true, status: true },
    });
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
      [synced.id]: 'deleted',
      [manualUsed.id]: 'deleted',
      [scheduled.id]: 'approved',
    });
    // Campaign history still points at its template.
    expect(await prisma.campaign.count({ where: { templateId: manualUsed.id } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { businessId: t.businessId, action: 'template.delete' },
      }),
    ).toBe(3);
  });

  it('removes templates of Wati and disconnected numbers from Reachu only', async () => {
    const owner = await tenant();
    const other = await tenant();
    const tid = String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 100));
    const wati = await owner.agent
      .post('/api/v1/whatsapp/accounts/wati')
      .send({
        baseUrl: `https://live-mt-server.wati.io/${tid}`,
        apiKey: `eyJhbGciOiJIUzI1NiJ9.good.${'x'.repeat(30)}`,
      })
      .expect(201);
    const watiTpl = await template(owner.businessId, wati.body.id);
    const acc = await owner.agent.post('/api/v1/whatsapp/accounts/manual').send(ids()).expect(201);
    const offline = await template(owner.businessId, acc.body.id);
    await campaign(offline, 'completed');
    await owner.agent.delete(`/api/v1/whatsapp/accounts/${acc.body.id}`).expect(204);

    // Other businesses and members can't touch them.
    const foreign = await other.agent
      .post('/api/v1/templates/delete')
      .send({ ids: [watiTpl.id] })
      .expect(200);
    expect(foreign.body).toEqual({ deleted: 0, removedLocally: 0, failed: [] });
    const { passwordHash } = await prisma.user.findFirstOrThrow({
      where: { memberships: { some: { businessId: owner.businessId } } },
    });
    const email = `wa-member-del-${Date.now()}@example.com`;
    await prisma.user.create({
      data: {
        email,
        fullName: 'Member',
        passwordHash,
        memberships: { create: { businessId: owner.businessId, role: 'member' } },
      },
    });
    const member = request.agent(app.getHttpServer());
    await member.post('/api/v1/auth/login').send({ email, password: 'secret123' }).expect(200);
    await member
      .post('/api/v1/templates/delete')
      .send({ ids: [watiTpl.id] })
      .expect(403);
    await owner.agent.post('/api/v1/templates/delete').send({ ids: [] }).expect(400);

    const res = await owner.agent
      .post('/api/v1/templates/delete')
      .send({ ids: [watiTpl.id, offline.id] })
      .expect(200);
    expect(res.body).toEqual({ deleted: 2, removedLocally: 2, failed: [] });
    // Unused: gone. Used by a past campaign: kept for history, marked deleted.
    expect(await prisma.messageTemplate.findUnique({ where: { id: watiTpl.id } })).toBeNull();
    expect(
      (await prisma.messageTemplate.findUniqueOrThrow({ where: { id: offline.id } })).status,
    ).toBe('deleted');
    const audit = await prisma.auditLog.findMany({
      where: { businessId: owner.businessId, action: 'template.delete' },
    });
    expect(audit.map((a) => a.metadata)).toEqual(
      expect.arrayContaining([expect.objectContaining({ inMeta: false, removedLocally: true })]),
    );
  });
});
