import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@wa/db';
import {
  MockWhatsAppProvider,
  createTokenCipher,
  simulatedStatusEvents,
  webhookDedupeKey,
  type WebhookEvent,
  type WebhookMessageEvent,
} from '@wa/whatsapp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sendToRecipient } from '../campaigns/send.processor';
import {
  MISSING_MESSAGE_GRACE_MS,
  MessageNotFoundYetError,
  OPT_IN_KEYWORD_SOURCE,
  OPT_OUT_KEYWORD_SOURCE,
  processWebhookEvent,
  storeWebhookEvents,
  sweepWebhookEvents,
} from './process.processor';

config({ path: resolve(__dirname, '../../../../.env'), quiet: true });
const cipher = createTokenCipher(Buffer.alloc(32, 9).toString('base64'));
let prisma: PrismaClient;
let businessId: string;
let account: { id: string; businessId: string; provider: 'mock'; phoneNumberId: string };

const ts = (d = new Date()) => Math.floor(d.getTime() / 1000);

beforeAll(async () => {
  prisma = createPrismaClient(process.env.DATABASE_URL_TEST!);
  const biz = await prisma.business.create({
    data: { name: 'Webhook Test', slug: `webhook-test-${Date.now()}`, category: 'retail' },
  });
  businessId = biz.id;
});

afterAll(async () => {
  await prisma.business.deleteMany({ where: { slug: { startsWith: 'webhook-test' } } });
  await prisma.$disconnect();
});

let n = 0;
beforeEach(async () => {
  await prisma.campaign.deleteMany({ where: { businessId } });
  await prisma.contact.deleteMany({ where: { businessId } });
  await prisma.suppressionEntry.deleteMany({ where: { businessId } });
  await prisma.webhookEvent.deleteMany({ where: { businessId } });
  n += 1;
  const acc = await prisma.whatsAppAccount.create({
    data: {
      businessId,
      provider: 'mock',
      wabaId: `8${Date.now()}${n}`,
      phoneNumberId: `5${Date.now()}${n}`,
      displayPhoneNumber: '+91 90000 00002',
      accessTokenEncrypted: cipher.encrypt('EAA-valid-token'),
      isSimulated: true,
    },
  });
  account = { id: acc.id, businessId, provider: 'mock', phoneNumberId: acc.phoneNumberId };
});

async function campaign() {
  const tpl = await prisma.messageTemplate.create({
    data: {
      businessId,
      whatsappAccountId: account.id,
      providerTemplateId: `t${Math.random()}`,
      name: `hello_${Math.floor(Math.random() * 1e9)}`,
      language: 'en',
      category: 'marketing',
      status: 'approved',
      providerStatus: 'APPROVED',
      components: [{ type: 'BODY', text: 'Hello from the shop' }],
      variables: [],
      lastSyncedAt: new Date(),
    },
  });
  return prisma.campaign.create({
    data: {
      businessId,
      whatsappAccountId: account.id,
      templateId: tpl.id,
      name: 'Webhook campaign',
      status: 'sending',
      audience: { type: 'all' },
      recipientCount: 1,
      submittedCount: 1,
    },
  });
}

/** A contact who was sent a campaign message `ageMs` ago. */
async function sentMessage(phone = '+919876511112', ageMs = 60_000) {
  const c = await campaign();
  const contact = await prisma.contact.create({
    data: {
      businessId,
      phoneE164: phone,
      firstName: 'Asha',
      marketingConsent: 'opted_in',
      utilityConsent: 'opted_in',
    },
  });
  const submittedAt = new Date(Date.now() - ageMs);
  const r = await prisma.campaignRecipient.create({
    data: {
      businessId,
      campaignId: c.id,
      contactId: contact.id,
      phoneE164: phone,
      status: 'submitted',
      submittedAt,
    },
  });
  const m = await prisma.message.create({
    data: {
      businessId,
      whatsappAccountId: account.id,
      campaignRecipientId: r.id,
      providerMessageId: `wamid.${Math.random()}`,
      submittedAt,
    },
  });
  return { campaign: c, contact, recipient: r, message: m };
}

const status = (
  messageId: string,
  s: 'sent' | 'delivered' | 'read' | 'failed',
  at = new Date(),
  extra: object = {},
): WebhookEvent => ({
  type: 'status',
  phoneNumberId: account.phoneNumberId,
  messageId,
  status: s,
  timestamp: ts(at),
  ...extra,
});

const inbound = (from: string, text: string | null, at = new Date()): WebhookMessageEvent => ({
  type: 'message',
  phoneNumberId: account.phoneNumberId,
  messageId: `wamid.in.${Math.random()}`,
  from: from.replace('+', ''),
  timestamp: ts(at),
  kind: 'text',
  text,
});

/** Stores and processes events in order, like the API + worker do. */
async function deliver(...events: WebhookEvent[]) {
  const out = [];
  for (const event of events) {
    const [id] = await storeWebhookEvents(prisma, account, [
      { dedupeKey: webhookDedupeKey(event), event },
    ]);
    out.push(id ? await processWebhookEvent(prisma, id) : 'duplicate');
  }
  return out;
}

const counters = (id: string) =>
  prisma.campaign.findUniqueOrThrow({
    where: { id },
    select: {
      deliveredCount: true,
      readCount: true,
      undeliveredCount: true,
      repliedCount: true,
      optedOutCount: true,
    },
  });

describe('delivery statuses', () => {
  it('only moves forward, fills timestamps from late events and keeps counters right', async () => {
    const { campaign: c, message } = await sentMessage();
    const t0 = new Date(Date.now() - 30_000);
    const t1 = new Date(Date.now() - 20_000);
    const t2 = new Date(Date.now() - 10_000);
    // Read arrives first, then the earlier delivered and sent (Meta does not guarantee order).
    expect(
      await deliver(
        status(message.providerMessageId, 'read', t2, { pricingCategory: 'marketing' }),
        status(message.providerMessageId, 'delivered', t1),
        status(message.providerMessageId, 'sent', t0),
        status(message.providerMessageId, 'read', t2),
      ),
    ).toEqual(['applied', 'stale', 'stale', 'duplicate']);

    const m = await prisma.message.findUniqueOrThrow({ where: { id: message.id } });
    expect(m).toMatchObject({ status: 'read', statusRank: 5, pricingCategory: 'marketing' });
    expect(m.sentAt?.getTime()).toBe(ts(t0) * 1000);
    expect(m.readAt?.getTime()).toBe(ts(t2) * 1000);
    // The read event implied delivery at t2; the late delivered event moved it to t1.
    expect(m.deliveredAt?.getTime()).toBe(ts(t1) * 1000);
    expect(await counters(c.id)).toMatchObject({ deliveredCount: 1, readCount: 1 });
  });

  it('counts a failure as undelivered until a later delivery report overrides it', async () => {
    const { campaign: c, message } = await sentMessage();
    await deliver(
      status(message.providerMessageId, 'sent'),
      status(message.providerMessageId, 'failed', new Date(), {
        errorCode: 131049,
        errorTitle: 'Healthy ecosystem',
      }),
    );
    expect(await counters(c.id)).toMatchObject({ deliveredCount: 0, undeliveredCount: 1 });
    expect(await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({
      status: 'failed',
      errorCode: '131049',
      errorTitle: 'Healthy ecosystem',
    });

    await deliver(status(message.providerMessageId, 'delivered'));
    expect(await counters(c.id)).toMatchObject({ deliveredCount: 1, undeliveredCount: 0 });
  });

  it('retries a status for a message not stored yet, then gives up after the grace period', async () => {
    const event = status('wamid.not-yet', 'delivered');
    const [id] = await storeWebhookEvents(prisma, account, [
      { dedupeKey: webhookDedupeKey(event), event },
    ]);
    await expect(processWebhookEvent(prisma, id!)).rejects.toBeInstanceOf(MessageNotFoundYetError);
    const later = new Date(Date.now() + MISSING_MESSAGE_GRACE_MS + 1000);
    expect(await processWebhookEvent(prisma, id!, later)).toBe('unknown_message');
    const row = await prisma.webhookEvent.findUniqueOrThrow({ where: { id: id! } });
    expect(row.processedAt).not.toBeNull();
    expect(row.error).toMatch(/No message/);
    expect(await processWebhookEvent(prisma, id!)).toBe('already_processed');
  });

  it("never touches another business's message", async () => {
    const { message } = await sentMessage();
    const other = await prisma.business.create({
      data: { name: 'Other', slug: `webhook-test-other-${Date.now()}`, category: 'retail' },
    });
    const otherAcc = await prisma.whatsAppAccount.create({
      data: {
        businessId: other.id,
        provider: 'mock',
        wabaId: `9${Date.now()}`,
        phoneNumberId: `4${Date.now()}`,
        displayPhoneNumber: '+91 90000 00003',
        isSimulated: true,
      },
    });
    const event = status(message.providerMessageId, 'delivered');
    const [id] = await storeWebhookEvents(
      prisma,
      { id: otherAcc.id, businessId: other.id, provider: 'mock' },
      [{ dedupeKey: `x:${Math.random()}`, event }],
    );
    const later = new Date(Date.now() + MISSING_MESSAGE_GRACE_MS + 1000);
    expect(await processWebhookEvent(prisma, id!, later)).toBe('unknown_message');
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe(
      'submitted',
    );
    await prisma.business.delete({ where: { id: other.id } });
  });
});

describe('inbound messages', () => {
  it('counts the first reply within 7 days once', async () => {
    const { campaign: c, contact, recipient } = await sentMessage();
    expect(await deliver(inbound(contact.phoneE164, 'Is the offer valid on Sunday?'))).toEqual([
      'reply',
    ]);
    await deliver(inbound(contact.phoneE164, 'Thanks'));
    expect(await counters(c.id)).toMatchObject({ repliedCount: 1, optedOutCount: 0 });
    const r = await prisma.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } });
    expect(r.repliedAt).not.toBeNull();
    expect(r.lastReplyText).toBe('Thanks');
  });

  it('keeps the latest reply text, even when webhooks arrive out of order', async () => {
    const { contact, recipient } = await sentMessage('+919876511114');
    const reply = () => prisma.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } });
    await deliver(inbound(contact.phoneE164, 'Second'));
    await deliver(inbound(contact.phoneE164, 'First', new Date(Date.now() - 30_000)));
    expect((await reply()).lastReplyText).toBe('Second');
    // Media has no text: show what kind it was.
    await deliver({ ...inbound(contact.phoneE164, null), kind: 'image' });
    expect((await reply()).lastReplyText).toBe('[image]');
  });

  it('does not count a reply to a message older than 7 days', async () => {
    const { campaign: c, contact } = await sentMessage('+919876511113', 8 * 24 * 3_600_000);
    expect(await deliver(inbound(contact.phoneE164, 'hello'))).toEqual(['ignored']);
    expect((await counters(c.id)).repliedCount).toBe(0);
  });

  it('STOP opts the contact out, records evidence and blocks later sends', async () => {
    const { campaign: c, contact } = await sentMessage();
    expect(await deliver(inbound(contact.phoneE164, 'Stop'))).toEqual(['opt_out']);
    await deliver(inbound(contact.phoneE164, 'STOP'));

    expect(await counters(c.id)).toMatchObject({ repliedCount: 1, optedOutCount: 1 });
    expect(
      await prisma.suppressionEntry.findUnique({
        where: { businessId_phoneE164: { businessId, phoneE164: contact.phoneE164 } },
      }),
    ).toMatchObject({ reason: 'opt_out_keyword' });
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      marketingConsent: 'opted_out',
      utilityConsent: 'opted_out',
    });
    const consents = await prisma.contactConsent.findMany({ where: { contactId: contact.id } });
    expect(consents).toHaveLength(1);
    expect(consents[0]).toMatchObject({
      status: 'opted_out',
      categories: ['marketing', 'utility'],
      source: OPT_OUT_KEYWORD_SOURCE,
    });
    expect(
      await prisma.auditLog.count({ where: { businessId, action: 'contact.opt_out_keyword' } }),
    ).toBeGreaterThanOrEqual(1);

    // A later campaign that still has them queued skips them at send time.
    const next = await campaign();
    const r = await prisma.campaignRecipient.create({
      data: {
        businessId,
        campaignId: next.id,
        contactId: contact.id,
        phoneE164: contact.phoneE164,
        status: 'queued',
      },
    });
    const outcome = await sendToRecipient(
      { prisma, providerFor: () => new MockWhatsAppProvider(), cipher },
      { recipientId: r.id, campaignId: next.id, businessId },
      { made: 0, max: 5 },
    );
    expect(outcome).toBe('skipped');
  });

  it('adds an unknown number that sends STOP to the opt-out list', async () => {
    expect(await deliver(inbound('+919876599999', 'unsubscribe'))).toEqual(['opt_out']);
    expect(
      await prisma.suppressionEntry.count({ where: { businessId, phoneE164: '+919876599999' } }),
    ).toBe(1);
  });
});

describe('shared inbox', () => {
  const conversation = (phoneE164: string) =>
    prisma.conversation.findUniqueOrThrow({
      where: { whatsappAccountId_phoneE164: { whatsappAccountId: account.id, phoneE164 } },
      include: { messages: { orderBy: { sentAt: 'asc' } } },
    });

  it('files every customer message, contact or not, in one conversation per number', async () => {
    const first = { ...inbound('+919876555501', 'Hi, is the shop open?'), profileName: 'Ravi' };
    expect(await deliver(first)).toEqual(['ignored']);
    await deliver({ ...inbound('+919876555501', null), kind: 'image' });

    const c = await conversation('+919876555501');
    expect(c).toMatchObject({
      businessId,
      profileName: 'Ravi',
      unreadCount: 2,
      lastMessagePreview: '[image]',
    });
    expect(c.messages.map((m) => [m.kind, m.text])).toEqual([
      ['text', 'Hi, is the shop open?'],
      ['image', null],
    ]);
    expect(c.messages[0]!.providerMessageId).toBe(first.messageId);
  });

  it('keeps the newest message as the preview when webhooks arrive out of order', async () => {
    const now = Date.now();
    await deliver(inbound('+919876555502', 'Newer', new Date(now - 10_000)));
    await deliver(inbound('+919876555502', 'Older', new Date(now - 60_000)));

    const c = await conversation('+919876555502');
    expect(c.lastMessagePreview).toBe('Newer');
    expect(c.lastMessageAt).toEqual(new Date(Math.floor((now - 10_000) / 1000) * 1000));
    expect(c.unreadCount).toBe(2);
    expect(c.messages.map((m) => m.text)).toEqual(['Older', 'Newer']);
  });

  it('applies delivery reports to inbox replies, which have no campaign', async () => {
    await deliver(inbound('+919876555504', 'Do you deliver?'));
    const conv = await conversation('+919876555504');
    const m = await prisma.message.create({
      data: {
        businessId,
        whatsappAccountId: account.id,
        conversationId: conv.id,
        providerMessageId: `wamid.reply.${Math.random()}`,
        bodyPreview: 'Yes, within 5 km.',
      },
    });
    expect(
      await deliver(status(m.providerMessageId, 'delivered'), status(m.providerMessageId, 'read')),
    ).toEqual(['applied', 'applied']);
    expect(await prisma.message.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({
      status: 'read',
    });
  });

  it('files STOP replies too, next to the opt-out', async () => {
    await deliver(inbound('+919876555503', 'STOP'));
    expect((await conversation('+919876555503')).lastMessagePreview).toBe('STOP');
  });
});

describe('START after STOP', () => {
  const t = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000);
  const suppressed = (phoneE164: string) =>
    prisma.suppressionEntry.findUnique({
      where: { businessId_phoneE164: { businessId, phoneE164 } },
    });

  it('lifts the opt-out, restores consent with evidence, and sends go through again', async () => {
    const { campaign: c, contact } = await sentMessage('+919876544401');
    expect(await deliver(inbound(contact.phoneE164, 'STOP', t(20)))).toEqual(['opt_out']);
    expect(await deliver(inbound(contact.phoneE164, 'Start!', t(10)))).toEqual(['opt_in']);

    expect(await suppressed(contact.phoneE164)).toBeNull();
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      marketingConsent: 'opted_in',
      utilityConsent: 'opted_in',
    });
    const latest = await prisma.contactConsent.findFirstOrThrow({
      where: { contactId: contact.id },
      orderBy: { recordedAt: 'desc' },
    });
    expect(latest).toMatchObject({
      status: 'opted_in',
      categories: ['marketing', 'utility'],
      source: OPT_IN_KEYWORD_SOURCE,
    });
    expect(latest.proof).toContain('Replied "Start!" on WhatsApp after replying STOP');
    expect(
      await prisma.auditLog.count({ where: { businessId, action: 'contact.opt_in_keyword' } }),
    ).toBe(1);
    // The campaign's opt-out count is history: START does not take it back.
    expect((await counters(c.id)).optedOutCount).toBe(1);

    const next = await campaign();
    const r = await prisma.campaignRecipient.create({
      data: {
        businessId,
        campaignId: next.id,
        contactId: contact.id,
        phoneE164: contact.phoneE164,
        status: 'queued',
      },
    });
    const outcome = await sendToRecipient(
      { prisma, providerFor: () => new MockWhatsAppProvider(), cipher },
      { recipientId: r.id, campaignId: next.id, businessId },
      { made: 0, max: 5 },
    );
    expect(outcome).not.toBe('skipped');
  });

  it('restores only the categories STOP withdrew', async () => {
    const contact = await prisma.contact.create({
      data: {
        businessId,
        phoneE164: '+919876544402',
        marketingConsent: 'opted_out',
        utilityConsent: 'opted_in',
      },
    });
    await deliver(inbound(contact.phoneE164, 'STOP', t(20)));
    expect(await deliver(inbound(contact.phoneE164, 'START', t(10)))).toEqual(['opt_in']);
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      marketingConsent: 'opted_out',
      utilityConsent: 'opted_in',
    });
  });

  it('changes nothing without an earlier STOP, and never lifts an opt-out the business added', async () => {
    const contact = await prisma.contact.create({
      data: { businessId, phoneE164: '+919876544403', marketingConsent: 'unknown' },
    });
    expect(await deliver(inbound(contact.phoneE164, 'start'))).toEqual(['ignored']);
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      marketingConsent: 'unknown',
    });

    await prisma.suppressionEntry.create({
      data: { businessId, phoneE164: '+919876544404', reason: 'complaint' },
    });
    expect(await deliver(inbound('+919876544404', 'START'))).toEqual(['ignored']);
    expect(await suppressed('+919876544404')).toMatchObject({ reason: 'complaint' });
    expect(
      await prisma.auditLog.count({
        where: { businessId, action: 'contact.opt_in_keyword', entityId: contact.id },
      }),
    ).toBe(0);
  });

  it('keeps an opt-out the business recorded after the STOP', async () => {
    const contact = await prisma.contact.create({
      data: { businessId, phoneE164: '+919876544405', marketingConsent: 'opted_in' },
    });
    await deliver(inbound(contact.phoneE164, 'STOP', t(30)));
    await prisma.contactConsent.create({
      data: {
        businessId,
        contactId: contact.id,
        status: 'opted_out',
        categories: ['marketing'],
        source: 'customer_request',
        recordedAt: t(20),
      },
    });
    expect(await deliver(inbound(contact.phoneE164, 'START', t(10)))).toEqual(['opt_in']);
    expect(await suppressed(contact.phoneE164)).toBeNull();
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      marketingConsent: 'opted_out',
    });
  });

  it('lifts the opt-out for an unknown number', async () => {
    await deliver(inbound('+919876544406', 'STOP', t(20)));
    expect(await deliver(inbound('+919876544406', 'unstop', t(10)))).toEqual(['opt_in']);
    expect(await suppressed('+919876544406')).toBeNull();
  });

  it('ignores START and STOP that arrive after a newer opposite reply', async () => {
    const contact = await prisma.contact.create({
      data: { businessId, phoneE164: '+919876544407', marketingConsent: 'opted_in' },
    });
    // START sent before STOP but delivered after it: they stay opted out.
    await deliver(inbound(contact.phoneE164, 'STOP', t(20)));
    expect(await deliver(inbound(contact.phoneE164, 'START', t(30)))).toEqual(['ignored']);
    expect(await suppressed(contact.phoneE164)).not.toBeNull();

    // STOP sent before a START that is already applied: they stay opted in.
    expect(await deliver(inbound(contact.phoneE164, 'START', t(10)))).toEqual(['opt_in']);
    expect(await deliver(inbound(contact.phoneE164, 'STOP', t(15)))).toEqual(['stale']);
    expect(await suppressed(contact.phoneE164)).toBeNull();
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      marketingConsent: 'opted_in',
    });
  });
});

describe('simulator', () => {
  it('reports delivery for demo sends through the same pipeline', async () => {
    const c = await campaign();
    const contact = await prisma.contact.create({
      data: { businessId, phoneE164: '+919876522220', marketingConsent: 'opted_in' },
    });
    const r = await prisma.campaignRecipient.create({
      data: {
        businessId,
        campaignId: c.id,
        contactId: contact.id,
        phoneE164: contact.phoneE164,
        status: 'queued',
      },
    });
    await prisma.campaign.update({ where: { id: c.id }, data: { submittedCount: 0 } });
    const reported: WebhookEvent[] = [];
    await sendToRecipient(
      {
        prisma,
        providerFor: () => new MockWhatsAppProvider(),
        cipher,
        onSubmitted: async ({ account: a, providerMessageId, to }) => {
          for (const { event } of simulatedStatusEvents(a.phoneNumberId, providerMessageId, to))
            reported.push(event);
        },
      },
      { recipientId: r.id, campaignId: c.id, businessId },
      { made: 0, max: 5 },
    );
    expect(reported.map((e) => (e.type === 'status' ? e.status : e.type))).toEqual([
      'sent',
      'delivered',
      'read',
    ]);
    expect(await deliver(...reported)).toEqual(['applied', 'applied', 'applied']);
    expect(await counters(c.id)).toMatchObject({ deliveredCount: 1, readCount: 1 });
  });
});

describe('sweep', () => {
  it('returns events whose job was lost and prunes processed events after 30 days', async () => {
    const event = inbound('+919876533333', 'hi');
    const [lost] = await storeWebhookEvents(prisma, account, [
      { dedupeKey: webhookDedupeKey(event), event },
    ]);
    const old = inbound('+919876533334', 'hi');
    const [done] = await storeWebhookEvents(prisma, account, [
      { dedupeKey: webhookDedupeKey(old), event: old },
    ]);
    await prisma.webhookEvent.update({
      where: { id: done! },
      data: { processedAt: new Date(Date.now() - 31 * 24 * 3_600_000) },
    });
    const { retry, pruned } = await sweepWebhookEvents(prisma, new Date(Date.now() + 3 * 60_000));
    expect(retry).toContain(lost);
    expect(pruned).toBeGreaterThanOrEqual(1);
    expect(await prisma.webhookEvent.findUnique({ where: { id: done! } })).toBeNull();
  });

  it('clears reply text 90 days after the reply', async () => {
    const { recipient: oldOne } = await sentMessage('+919876511115');
    const { recipient: recent } = await sentMessage('+919876511116');
    await prisma.campaignRecipient.update({
      where: { id: oldOne.id },
      data: { lastReplyText: 'old', lastReplyAt: new Date(Date.now() - 91 * 24 * 3_600_000) },
    });
    await prisma.campaignRecipient.update({
      where: { id: recent.id },
      data: { lastReplyText: 'recent', lastReplyAt: new Date(Date.now() - 89 * 24 * 3_600_000) },
    });
    const { repliesCleared } = await sweepWebhookEvents(prisma);
    expect(repliesCleared).toBeGreaterThanOrEqual(1);
    const find = (id: string) => prisma.campaignRecipient.findUniqueOrThrow({ where: { id } });
    expect(await find(oldOne.id)).toMatchObject({ lastReplyText: null, lastReplyAt: null });
    expect((await find(recent.id)).lastReplyText).toBe('recent');
  });
});

describe('message charges', () => {
  /** A sent campaign message with a pending charge on the seeded India rate card. */
  async function charged(phone = '+919876511112') {
    const sent = await sentMessage(phone);
    const card = await prisma.rateCard.findFirstOrThrow({
      where: { market: 'IN', currency: 'INR' },
      orderBy: { effectiveFrom: 'desc' },
    });
    const charge = await prisma.messageCharge.create({
      data: {
        businessId,
        whatsappAccountId: account.id,
        campaignId: sent.campaign.id,
        messageId: sent.message.id,
        campaignRecipientId: sent.recipient.id,
        category: 'marketing',
        market: 'IN',
        rateCardId: card.id,
        rate: card.marketingRate,
        sentAt: sent.message.submittedAt,
      },
    });
    return { ...sent, card, charge };
  }
  const chargeOf = (id: string) => prisma.messageCharge.findUniqueOrThrow({ where: { id } });

  it('charges a delivered message at the rate card price, once', async () => {
    const { message, charge, card } = await charged();
    const t1 = new Date(Date.now() - 5_000);
    await deliver(
      status(message.providerMessageId, 'sent'),
      status(message.providerMessageId, 'delivered', t1, {
        pricingCategory: 'marketing',
        billable: true,
      }),
      status(message.providerMessageId, 'read'),
    );
    const c = await chargeOf(charge.id);
    expect(c.status).toBe('charged');
    expect(c.estimatedCost.toString()).toBe(card.marketingRate.toString());
    expect(c.chargedAt?.getTime()).toBe(ts(t1) * 1000);
    expect(c.actualCost).toBeNull();
  });

  it('keeps a message pending until delivery, and never charges a failed one', async () => {
    const { message, charge } = await charged();
    await deliver(status(message.providerMessageId, 'sent'));
    expect(await chargeOf(charge.id)).toMatchObject({ status: 'pending', chargedAt: null });

    await deliver(status(message.providerMessageId, 'failed', new Date(), { errorCode: 131049 }));
    const c = await chargeOf(charge.id);
    expect(c.status).toBe('not_charged');
    expect(c.estimatedCost.toNumber()).toBe(0);
  });

  it('records Meta’s free messages as free, even when a later read has no pricing', async () => {
    const { message, charge } = await charged();
    await deliver(
      status(message.providerMessageId, 'delivered', new Date(), { billable: false }),
      status(message.providerMessageId, 'read'),
    );
    const c = await chargeOf(charge.id);
    expect(c.status).toBe('free');
    expect(c.estimatedCost.toNumber()).toBe(0);
  });

  it('uses Meta’s pricing category and its rate when it differs from the template’s', async () => {
    const { message, charge, card } = await charged();
    await deliver(
      status(message.providerMessageId, 'delivered', new Date(), {
        pricingCategory: 'utility',
        billable: true,
      }),
    );
    const c = await chargeOf(charge.id);
    expect(c.category).toBe('utility');
    expect(c.rate?.toString()).toBe(card.utilityRate.toString());
    expect(c.estimatedCost.toString()).toBe(card.utilityRate.toString());
  });

  it('never charges messages from a simulated number', async () => {
    const { message, charge } = await charged();
    await prisma.messageCharge.update({ where: { id: charge.id }, data: { status: 'simulated' } });
    await deliver(status(message.providerMessageId, 'delivered', new Date(), { billable: true }));
    const c = await chargeOf(charge.id);
    expect(c.status).toBe('simulated');
    expect(c.estimatedCost.toNumber()).toBe(0);
  });

  it('keeps the charge, without personal links, when the contact is erased', async () => {
    const { message, charge, contact } = await charged();
    await deliver(status(message.providerMessageId, 'delivered', new Date(), { billable: true }));
    await prisma.contact.delete({ where: { id: contact.id } });
    const c = await chargeOf(charge.id);
    expect(c).toMatchObject({ status: 'charged', messageId: null, campaignRecipientId: null });
  });
});

describe('template status webhooks', () => {
  async function template(status: 'pending' | 'approved' = 'pending', lastSyncedAt = new Date(0)) {
    return prisma.messageTemplate.create({
      data: {
        businessId,
        whatsappAccountId: account.id,
        providerTemplateId: `${Math.floor(Math.random() * 1e12)}`,
        name: `offer_${Math.floor(Math.random() * 1e9)}`,
        language: 'en',
        category: 'marketing',
        status,
        providerStatus: status.toUpperCase(),
        components: [{ type: 'BODY', text: 'Hi' }],
        variables: [],
        lastSyncedAt,
        submittedAt: new Date(),
      },
    });
  }

  function event(
    providerTemplateId: string,
    status: string,
    at = new Date(),
    reason: string | null = null,
  ): WebhookEvent {
    return {
      type: 'template_status',
      wabaId: 'waba',
      templateId: providerTemplateId,
      name: 'x',
      language: 'en',
      status,
      reason,
      timestamp: ts(at),
    };
  }

  async function apply(e: WebhookEvent) {
    const sent: { businessId: string; subject: string }[] = [];
    const [id] = await storeWebhookEvents(prisma, account, [
      { dedupeKey: `${webhookDedupeKey(e)}:${account.id}`, event: e },
    ]);
    const outcome = await processWebhookEvent(prisma, id!, new Date(), async (b, n) => {
      sent.push({ businessId: b, subject: n.subject });
    });
    return { outcome, sent, id: id! };
  }

  it('records the rejection with its reason and emails the decision once', async () => {
    const t = await template();
    const { outcome, sent } = await apply(
      event(t.providerTemplateId, 'REJECTED', new Date(), 'INVALID_FORMAT'),
    );
    expect(outcome).toBe('applied');
    const row = await prisma.messageTemplate.findUniqueOrThrow({ where: { id: t.id } });
    expect(row).toMatchObject({
      status: 'rejected',
      providerStatus: 'REJECTED',
      rejectedReason: 'INVALID_FORMAT',
    });
    expect(sent).toEqual([{ businessId, subject: `Template rejected: ${t.name}` }]);
  });

  it('approves without a second email when the status did not change', async () => {
    const t = await template();
    expect((await apply(event(t.providerTemplateId, 'APPROVED'))).sent).toHaveLength(1);
    const again = await apply(event(t.providerTemplateId, 'APPROVED', new Date(Date.now() + 1000)));
    expect(again.outcome).toBe('applied');
    expect(again.sent).toEqual([]);
  });

  it('ignores a change older than the last sync, and unknown templates', async () => {
    const t = await template('approved', new Date());
    const stale = await apply(event(t.providerTemplateId, 'PAUSED', new Date(Date.now() - 60_000)));
    expect(stale.outcome).toBe('stale');
    expect((await prisma.messageTemplate.findUniqueOrThrow({ where: { id: t.id } })).status).toBe(
      'approved',
    );

    const unknown = await apply(event('999', 'APPROVED'));
    expect(unknown.outcome).toBe('unknown_template');
    const stored = await prisma.webhookEvent.findUniqueOrThrow({ where: { id: unknown.id } });
    expect(stored.processedAt).not.toBeNull();
  });
});
