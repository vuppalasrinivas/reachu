import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { createTokenCipher } from '@wa/whatsapp';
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

const emailQueue = { add: jest.fn(), addBulk: jest.fn(), close: jest.fn() };
const webhookQueue = {
  add: jest.fn(),
  addBulk: jest.fn(),
  close: jest.fn(),
  getJobCounts: jest.fn(),
};
const cipher = createTokenCipher(process.env.ENCRYPTION_KEY!);
let app: NestExpressApplication;
let prisma: PrismaService;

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
    .useValue(webhookQueue)
    .overrideProvider(BILLING_SYNC_QUEUE)
    .useValue(queue)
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
const email = (name: string) => `${name}${++seq}-${Date.now()}@inbox.example.com`;
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

/** A business with a WhatsApp number, an owner and a plain member, both signed in. */
async function tenant() {
  const owner = request.agent(app.getHttpServer());
  const res = await owner
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email: email('owner'),
      password: 'secret123',
      businessName: `Inbox Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  const businessId: string = res.body.business.id;
  emailQueue.add.mockClear();
  await owner
    .post('/api/v1/team/invites')
    .send({ email: email('member'), role: 'member' })
    .expect(201);
  const token = new URL(emailQueue.add.mock.calls[0][1].data.acceptUrl).searchParams.get('token');
  const member = request.agent(app.getHttpServer());
  await member
    .post('/api/v1/team/invites/accept')
    .send({ token, fullName: 'Member', password: 'secret456' })
    .expect(201);
  const n = `${Date.now()}${seq}`;
  const account = await prisma.whatsAppAccount.create({
    data: {
      businessId,
      provider: 'mock',
      wabaId: `8${n}`,
      phoneNumberId: `5${n}`,
      displayPhoneNumber: '+91 90000 00003',
      isSimulated: true,
      accessTokenEncrypted: cipher.encrypt('EAA-valid-token-for-inbox'),
    },
  });
  return { businessId, accountId: account.id, owner, member };
}
type Tenant = Awaited<ReturnType<typeof tenant>>;

/** A conversation with customer messages, sent the given minutes ago. */
async function conversation(
  t: Tenant,
  phoneE164: string,
  messages: { text: string | null; kind?: string; ago: number }[],
  extra: { profileName?: string; unreadCount?: number } = {},
) {
  const last = messages[messages.length - 1]!;
  return prisma.conversation.create({
    data: {
      businessId: t.businessId,
      whatsappAccountId: t.accountId,
      phoneE164,
      profileName: extra.profileName ?? null,
      lastMessageAt: minutesAgo(last.ago),
      lastMessagePreview: last.text ?? `[${last.kind}]`,
      unreadCount: extra.unreadCount ?? messages.length,
      messages: {
        create: messages.map((m) => ({
          businessId: t.businessId,
          providerMessageId: `wamid.${Math.random()}`,
          kind: m.kind ?? 'text',
          text: m.text,
          sentAt: minutesAgo(m.ago),
        })),
      },
    },
  });
}

/** A campaign message sent to the contact `ago` minutes ago. */
async function campaignMessage(t: Tenant, contactId: string, phoneE164: string, ago: number) {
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
      name: 'Diwali offer',
      status: 'completed',
      audience: { type: 'all' },
    },
  });
  const r = await prisma.campaignRecipient.create({
    data: {
      businessId: t.businessId,
      campaignId: c.id,
      contactId,
      phoneE164,
      status: 'submitted',
      submittedAt: minutesAgo(ago),
    },
  });
  await prisma.message.create({
    data: {
      businessId: t.businessId,
      whatsappAccountId: t.accountId,
      campaignRecipientId: r.id,
      providerMessageId: `mock_${Math.random()}`,
      status: 'read',
      bodyPreview: '20% off this Diwali',
      submittedAt: minutesAgo(ago),
    },
  });
  return c;
}

const list = async (agent: TestAgent, query = '') =>
  (await agent.get(`/api/v1/inbox/conversations${query}`).expect(200)).body;

describe('inbox', () => {
  it('lists conversations newest first with contact names, unread filter and search', async () => {
    const t = await tenant();
    const contact = await prisma.contact.create({
      data: { businessId: t.businessId, phoneE164: '+919876560001', firstName: 'Meera' },
    });
    await conversation(t, contact.phoneE164, [{ text: 'Price?', ago: 30 }]);
    await conversation(t, '+919876560002', [{ text: null, kind: 'image', ago: 10 }], {
      profileName: 'Ravi K',
      unreadCount: 0,
    });

    const all = await list(t.member);
    expect(all.unreadConversations).toBe(1);
    expect(all.nextCursor).toBeNull();
    expect(all.items).toMatchObject([
      {
        phoneE164: '+919876560002',
        profileName: 'Ravi K',
        contact: null,
        lastMessagePreview: '[image]',
        unreadCount: 0,
        whatsappAccount: { id: t.accountId, displayPhoneNumber: '+91 90000 00003' },
      },
      {
        phoneE164: contact.phoneE164,
        contact: { id: contact.id, firstName: 'Meera', marketingConsent: 'unknown' },
        lastMessagePreview: 'Price?',
        unreadCount: 1,
      },
    ]);

    const phones = (body: { items: { phoneE164: string }[] }) => body.items.map((c) => c.phoneE164);
    expect(phones(await list(t.owner, '?unread=true'))).toEqual([contact.phoneE164]);
    expect(phones(await list(t.owner, '?q=meera'))).toEqual([contact.phoneE164]);
    expect(phones(await list(t.owner, '?q=ravi'))).toEqual(['+919876560002']);
    expect(phones(await list(t.owner, '?q=60002'))).toEqual(['+919876560002']);
    expect(phones(await list(t.owner, '?q=nobody'))).toEqual([]);
  });

  it('pages through conversations without skipping or repeating any', async () => {
    const t = await tenant();
    const at = new Date();
    await prisma.conversation.createMany({
      data: Array.from({ length: 33 }, (_, i) => ({
        businessId: t.businessId,
        whatsappAccountId: t.accountId,
        phoneE164: `+9198765700${String(i).padStart(2, '0')}`,
        // Several share a time, so the cursor must also order by id.
        lastMessageAt: new Date(at.getTime() - Math.floor(i / 4) * 1000),
        lastMessagePreview: 'hi',
      })),
    });
    const first = await list(t.owner);
    expect(first.items).toHaveLength(30);
    const second = await list(t.owner, `?cursor=${first.nextCursor}`);
    expect(second.items).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
    const seen = [...first.items, ...second.items].map((c: { id: string }) => c.id);
    expect(new Set(seen).size).toBe(33);
  });

  it('shows the thread with campaign messages in order, older pages on request', async () => {
    const t = await tenant();
    const contact = await prisma.contact.create({
      data: { businessId: t.businessId, phoneE164: '+919876560003', firstName: 'Asha' },
    });
    const campaign = await campaignMessage(t, contact.id, contact.phoneE164, 60);
    const conv = await conversation(t, contact.phoneE164, [
      { text: 'Is it on all items?', ago: 50 },
      { text: 'Thanks', ago: 5 },
    ]);

    const { body } = await t.member.get(`/api/v1/inbox/conversations/${conv.id}`).expect(200);
    expect(body.hasOlder).toBe(false);
    expect(body.contact).toMatchObject({ id: contact.id, firstName: 'Asha' });
    expect(body.messages).toMatchObject([
      {
        direction: 'outbound',
        text: '20% off this Diwali',
        status: 'read',
        campaign: { id: campaign.id, name: 'Diwali offer' },
      },
      { direction: 'inbound', kind: 'text', text: 'Is it on all items?' },
      { direction: 'inbound', text: 'Thanks' },
    ]);

    const before = encodeURIComponent(body.messages[1].at);
    const older = await t.member
      .get(`/api/v1/inbox/conversations/${conv.id}?before=${before}`)
      .expect(200);
    expect(older.body.messages.map((m: { direction: string }) => m.direction)).toEqual([
      'outbound',
    ]);
    await t.member.get(`/api/v1/inbox/conversations/${conv.id}?before=soon`).expect(400);
  });

  it('marks a conversation read for the whole team', async () => {
    const t = await tenant();
    const conv = await conversation(t, '+919876560004', [{ text: 'Hello', ago: 1 }]);
    await t.member.post(`/api/v1/inbox/conversations/${conv.id}/read`).expect(204);
    const owner = await list(t.owner);
    expect(owner.unreadConversations).toBe(0);
    expect(owner.items[0].unreadCount).toBe(0);
  });

  it("keeps each business's conversations to itself", async () => {
    const a = await tenant();
    const b = await tenant();
    const conv = await conversation(a, '+919876560005', [{ text: 'Private', ago: 1 }]);
    expect((await list(b.owner)).items).toEqual([]);
    await b.owner.get(`/api/v1/inbox/conversations/${conv.id}`).expect(404);
    await b.owner.post(`/api/v1/inbox/conversations/${conv.id}/read`).expect(404);
    await b.owner.delete(`/api/v1/inbox/conversations/${conv.id}`).expect(404);
    await request(app.getHttpServer()).get('/api/v1/inbox/conversations').expect(401);
  });

  it('lets admins delete a conversation, audited; members cannot', async () => {
    const t = await tenant();
    const conv = await conversation(t, '+919876560006', [{ text: 'Delete me', ago: 1 }]);
    await t.member.delete(`/api/v1/inbox/conversations/${conv.id}`).expect(403);
    await t.owner.delete(`/api/v1/inbox/conversations/${conv.id}`).expect(204);
    expect(await prisma.inboundMessage.count({ where: { conversationId: conv.id } })).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: { businessId: t.businessId, action: 'inbox.delete_conversation', entityId: conv.id },
      }),
    ).toBe(1);
  });

  it('opens conversations imported from webhook events by the inbox migration', async () => {
    const t = await tenant();
    const messageId = `wamid.imported.${Math.random()}`;
    await prisma.webhookEvent.create({
      data: {
        businessId: t.businessId,
        whatsappAccountId: t.accountId,
        provider: 'mock',
        dedupeKey: `msg:${messageId}`,
        eventType: 'message',
        payload: {
          type: 'message',
          phoneNumberId: 'x',
          messageId,
          from: '919876560099',
          timestamp: Math.floor(Date.now() / 1000) - 3600,
          kind: 'text',
          text: 'Imported hello',
          profileName: 'Imported Ira',
        },
        processedAt: new Date(),
      },
    });
    // The migration's own backfill SQL, run again (it skips rows that already exist).
    const dir = join(__dirname, '../../../packages/db/prisma/migrations');
    const sql = readFileSync(
      join(
        dir,
        readdirSync(dir).find((d) => d.endsWith('_inbox'))!,
        'migration.sql',
      ),
      'utf8',
    );
    const statements = sql
      .slice(sql.indexOf('-- Backfill'))
      .split(/;\s*\n/)
      .map((st) => st.trim())
      .filter(Boolean);
    await prisma.$transaction(async (tx) => {
      for (const st of statements) await tx.$executeRawUnsafe(st);
    });

    const [item] = (await list(t.owner)).items;
    expect(item).toMatchObject({
      phoneE164: '+919876560099',
      profileName: 'Imported Ira',
      lastMessagePreview: 'Imported hello',
      unreadCount: 1,
    });
    expect(item.id[14]).toBe('7'); // a UUIDv7, which the API's id check accepts
    const { body } = await t.owner.get(`/api/v1/inbox/conversations/${item.id}`).expect(200);
    expect(body.messages).toMatchObject([{ direction: 'inbound', text: 'Imported hello' }]);
  });

  it("erases a contact's conversations when the contact is deleted", async () => {
    const t = await tenant();
    const contact = await prisma.contact.create({
      data: { businessId: t.businessId, phoneE164: '+919876560007' },
    });
    const conv = await conversation(t, contact.phoneE164, [{ text: 'My address is…', ago: 1 }]);
    const other = await conversation(t, '+919876560008', [{ text: 'Stays', ago: 1 }]);
    await t.owner.delete(`/api/v1/contacts/${contact.id}`).expect(204);
    expect(await prisma.conversation.findUnique({ where: { id: conv.id } })).toBeNull();
    expect(await prisma.conversation.findUnique({ where: { id: other.id } })).not.toBeNull();
  });
});

describe('inbox replies', () => {
  const reply = (agent: TestAgent, id: string, body: object) =>
    agent.post(`/api/v1/inbox/conversations/${id}/replies`).send(body);

  async function template(
    t: Tenant,
    over: {
      category?: 'marketing' | 'utility' | 'authentication';
      status?: 'approved' | 'pending';
    } = {},
  ) {
    return prisma.messageTemplate.create({
      data: {
        businessId: t.businessId,
        whatsappAccountId: t.accountId,
        providerTemplateId: `t${Math.random()}`,
        name: `order_${Math.floor(Math.random() * 1e9)}`,
        language: 'en',
        category: over.category ?? 'utility',
        status: over.status ?? 'approved',
        providerStatus: 'APPROVED',
        components: [{ type: 'BODY', text: 'Hi {{1}}, your order {{2}} is ready.' }],
        variables: ['1', '2'],
        lastSyncedAt: new Date(),
      },
    });
  }

  it('sends free text within 24 hours, shows it in the thread and reports delivery', async () => {
    const t = await tenant();
    const conv = await conversation(t, '+919876561001', [{ text: 'Do you deliver?', ago: 30 }]);
    webhookQueue.addBulk.mockClear();

    const res = await reply(t.member, conv.id, {
      type: 'text',
      text: '  Yes, within 5 km.  ',
    }).expect(201);
    expect(res.body).toMatchObject({
      direction: 'outbound',
      text: 'Yes, within 5 km.',
      status: 'submitted',
      campaign: null,
      sentBy: 'Member',
      error: null,
    });
    const stored = await prisma.message.findUniqueOrThrow({
      where: { id: res.body.id },
      include: { charge: true },
    });
    expect(stored).toMatchObject({ conversationId: conv.id, isSimulated: true, charge: null });
    // Demo number: sent and delivered (and sometimes read) are simulated like real webhooks.
    expect(
      webhookQueue.addBulk.mock.calls[0][0].map(
        (j: { data: { event: { status: string } } }) => j.data.event.status,
      ),
    ).toEqual(expect.arrayContaining(['sent', 'delivered']));

    const { body } = await t.owner.get(`/api/v1/inbox/conversations/${conv.id}`).expect(200);
    expect(body.messages.map((m: { text: string }) => m.text)).toEqual([
      'Do you deliver?',
      'Yes, within 5 km.',
    ]);
    expect(body).toMatchObject({ unreadCount: 0, optedOut: false, replyBlockedReason: null });
    expect(new Date(body.serviceWindowEndsAt).getTime()).toBe(
      conv.lastMessageAt.getTime() + 24 * 3_600_000,
    );
  });

  it('refuses free text after 24 hours and to numbers that opted out', async () => {
    const t = await tenant();
    const old = await conversation(t, '+919876561002', [{ text: 'Hi', ago: 25 * 60 }]);
    const res = await reply(t.owner, old.id, { type: 'text', text: 'Hello' }).expect(409);
    expect(res.body.message).toMatch(/24 hours/);

    const stopped = await conversation(t, '+919876561003', [{ text: 'STOP', ago: 1 }]);
    await prisma.suppressionEntry.create({
      data: { businessId: t.businessId, phoneE164: stopped.phoneE164, reason: 'opt_out_keyword' },
    });
    expect(
      (await reply(t.owner, stopped.id, { type: 'text', text: 'Sorry' }).expect(409)).body.message,
    ).toMatch(/reply START/);
    const detail = await t.owner.get(`/api/v1/inbox/conversations/${stopped.id}`).expect(200);
    expect(detail.body.optedOut).toBe(true);

    await reply(t.owner, stopped.id, { type: 'text', text: '' }).expect(400);
    expect(
      await prisma.message.count({ where: { conversationId: { in: [old.id, stopped.id] } } }),
    ).toBe(0);
  });

  it('sends a template outside the window to a consenting contact, charged like a campaign message', async () => {
    const t = await tenant();
    const contact = await prisma.contact.create({
      data: {
        businessId: t.businessId,
        phoneE164: '+919876561004',
        firstName: 'Asha',
        utilityConsent: 'opted_in',
      },
    });
    const conv = await conversation(t, contact.phoneE164, [
      { text: 'Is my order ready?', ago: 48 * 60 },
    ]);
    const tpl = await template(t);

    const missing = await reply(t.owner, conv.id, {
      type: 'template',
      templateId: tpl.id,
      values: { 'body.1': 'Asha' },
    }).expect(400);
    expect(missing.body.fieldErrors).toHaveProperty(['values.body.2']);

    const res = await reply(t.owner, conv.id, {
      type: 'template',
      templateId: tpl.id,
      values: { 'body.1': 'Asha', 'body.2': '#1042' },
    }).expect(201);
    expect(res.body.text).toBe('Hi Asha, your order #1042 is ready.');
    const charge = await prisma.messageCharge.findUniqueOrThrow({
      where: { messageId: res.body.id },
    });
    expect(charge).toMatchObject({
      campaignId: null,
      category: 'utility',
      market: 'IN',
      status: 'simulated',
    });
  });

  it('refuses templates without consent, unapproved, authentication or from another number', async () => {
    const t = await tenant();
    const other = await tenant();
    const conv = await conversation(t, '+919876561005', [{ text: 'Hi', ago: 1 }]);
    const values = { 'body.1': 'A', 'body.2': 'B' };
    const send = async (templateId: string, status: number) =>
      (await reply(t.owner, conv.id, { type: 'template', templateId, values }).expect(status)).body
        .message;

    expect(await send((await template(t)).id, 409)).toMatch(/opted in to utility/);
    await prisma.contact.create({
      data: {
        businessId: t.businessId,
        phoneE164: conv.phoneE164,
        utilityConsent: 'opted_in',
        marketingConsent: 'unknown',
      },
    });
    expect(await send((await template(t, { category: 'marketing' })).id, 409)).toMatch(
      /opted in to marketing/,
    );
    expect(await send((await template(t, { status: 'pending' })).id, 409)).toMatch(/approved/);
    expect(await send((await template(t, { category: 'authentication' })).id, 409)).toMatch(
      /Authentication/,
    );
    await send((await template(other)).id, 404);
  });

  it('explains when the number cannot send, and keeps other businesses out', async () => {
    const t = await tenant();
    const conv = await conversation(t, '+919876561006', [{ text: 'Hi', ago: 1 }]);
    const undeliverable = await conversation(t, '+919876500000', [{ text: 'Hi', ago: 1 }]);
    const res = await reply(t.owner, undeliverable.id, { type: 'text', text: 'Hello' }).expect(502);
    expect(res.body.message).toMatch(/WhatsApp did not accept the message/);

    const b = await tenant();
    await reply(b.owner, conv.id, { type: 'text', text: 'Hello' }).expect(404);

    await prisma.whatsAppAccount.update({
      where: { id: t.accountId },
      data: { status: 'disconnected', accessTokenEncrypted: null },
    });
    expect(
      (await reply(t.owner, conv.id, { type: 'text', text: 'Hello' }).expect(409)).body.message,
    ).toMatch(/disconnected/);
    const detail = await t.owner.get(`/api/v1/inbox/conversations/${conv.id}`).expect(200);
    expect(detail.body.replyBlockedReason).toMatch(/disconnected/);
  });
});
