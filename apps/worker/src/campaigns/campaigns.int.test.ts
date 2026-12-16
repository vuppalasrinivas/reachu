import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@wa/db';
import {
  MockWhatsAppProvider,
  WhatsAppApiError,
  createTokenCipher,
  type WhatsAppProvider,
} from '@wa/whatsapp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SendJobSpec } from './common';
import { dispatchCampaign, resumeCampaign, sweepCampaigns } from './dispatch.processor';
import type { Notify } from '../notify';
import { RetryLaterError, failStuckRecipient, sendToRecipient } from './send.processor';

config({ path: resolve(__dirname, '../../../../.env'), quiet: true });
const cipher = createTokenCipher(Buffer.alloc(32, 9).toString('base64'));
const mock = new MockWhatsAppProvider();
let prisma: PrismaClient;
let businessId: string;
let accountId: string;

const COMPONENTS = [
  { type: 'HEADER', format: 'TEXT', text: 'Offer for {{1}}' },
  { type: 'BODY', text: 'Hi {{1}}, {{2}} off this week' },
  { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'View', url: 'https://example.com/{{1}}' }] },
];
const MAPPING = {
  'header.1': { source: 'field', field: 'first_name', fallback: 'you' },
  'body.1': { source: 'field', field: 'first_name', fallback: 'there' },
  'body.2': { source: 'text', value: '20%' },
  'button.0.1': { source: 'text', value: 'diwali' },
};

beforeAll(async () => {
  prisma = createPrismaClient(process.env.DATABASE_URL_TEST!);
  const biz = await prisma.business.create({
    data: { name: 'Campaign Test', slug: `campaign-test-${Date.now()}`, category: 'retail' },
  });
  businessId = biz.id;
});

afterAll(async () => {
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

let n = 0;
beforeEach(async () => {
  // Fresh account and contacts per test: the business is shared, so wipe its campaign data.
  await prisma.campaign.deleteMany({ where: { businessId } });
  await prisma.contact.deleteMany({ where: { businessId } });
  await prisma.suppressionEntry.deleteMany({ where: { businessId } });
  n += 1;
  const acc = await prisma.whatsAppAccount.create({
    data: {
      businessId,
      provider: 'mock',
      wabaId: `7${Date.now()}${n}`,
      phoneNumberId: `6${Date.now()}${n}`,
      displayPhoneNumber: '+91 90000 00001',
      accessTokenEncrypted: cipher.encrypt('EAA-valid-token'),
      isSimulated: true,
    },
  });
  accountId = acc.id;
});

/** `consent` is the marketing consent (the default template is marketing); utility stays unknown. */
async function contact(
  phone: string,
  consent: 'opted_in' | 'unknown' | 'opted_out',
  firstName?: string,
  utility: 'opted_in' | 'unknown' | 'opted_out' = 'unknown',
) {
  return prisma.contact.create({
    data: {
      businessId,
      phoneE164: phone,
      firstName: firstName ?? null,
      marketingConsent: consent,
      utilityConsent: utility,
    },
  });
}

async function campaign(
  status: 'queued' | 'scheduled' | 'sending' = 'queued',
  over: object = {},
  category: 'marketing' | 'utility' = 'marketing',
) {
  const tpl = await prisma.messageTemplate.create({
    data: {
      businessId,
      whatsappAccountId: accountId,
      providerTemplateId: `t${Math.random()}`,
      name: `festival_offer_${Math.floor(Math.random() * 1e9)}`,
      language: 'en',
      category,
      status: 'approved',
      providerStatus: 'APPROVED',
      components: COMPONENTS,
      headerFormat: 'TEXT',
      variables: [],
      lastSyncedAt: new Date(),
    },
  });
  return prisma.campaign.create({
    data: {
      businessId,
      whatsappAccountId: accountId,
      templateId: tpl.id,
      name: 'Diwali offer',
      status,
      audience: { type: 'all' },
      variableMapping: MAPPING,
      ...over,
    },
  });
}

function collector() {
  const jobs: SendJobSpec[] = [];
  return { jobs, enqueue: async (batch: SendJobSpec[]) => void jobs.push(...batch) };
}

const deps = (provider: WhatsAppProvider = mock, notify?: Notify) => ({
  prisma,
  providerFor: () => provider,
  cipher,
  notify,
});

/** Collects the subjects of notices sent to the business. */
function inbox() {
  const subjects: string[] = [];
  const notify: Notify = async (b, n) => {
    expect(b).toBe(businessId);
    subjects.push(n.subject);
  };
  return { subjects, notify };
}
const first = { made: 0, max: 5 };

/** A provider whose sends are scripted: an Error is thrown, anything else succeeds. */
function scripted(...results: Array<Error | 'ok'>): WhatsAppProvider {
  return Object.assign(Object.create(mock) as WhatsAppProvider, {
    sendTemplate: async () => {
      const next = results.shift() ?? 'ok';
      if (next instanceof Error) throw next;
      return { providerMessageId: `wamid.${Math.random()}` };
    },
  });
}

async function setup() {
  const asha = await contact('+919876500001', 'opted_in', 'Asha');
  const noName = await contact('+919876500002', 'opted_in');
  const unknown = await contact('+919876500003', 'unknown', 'Uploaded');
  const stopped = await contact('+919876500004', 'opted_in', 'Stopped');
  await prisma.suppressionEntry.create({
    data: { businessId, phoneE164: stopped.phoneE164, reason: 'manual' },
  });
  return { asha, noName, unknown, stopped };
}

describe('dispatchCampaign', () => {
  it('creates a recipient per contact with skip reasons and resolved values, then queues sends', async () => {
    const { asha, noName, unknown, stopped } = await setup();
    const c = await campaign();
    const q = collector();
    const result = await dispatchCampaign(prisma, q.enqueue, c.id, businessId);
    expect(result).toEqual({ outcome: 'dispatched', recipients: 4, queued: 2, skipped: 2 });

    const rows = await prisma.campaignRecipient.findMany({ where: { campaignId: c.id } });
    const by = (id: string) => rows.find((r) => r.contactId === id)!;
    expect(by(asha.id)).toMatchObject({
      status: 'queued',
      variables: { 'header.1': 'Asha', 'body.1': 'Asha', 'body.2': '20%', 'button.0.1': 'diwali' },
    });
    expect(by(noName.id).variables).toMatchObject({ 'header.1': 'you', 'body.1': 'there' });
    expect(by(unknown.id)).toMatchObject({
      status: 'skipped',
      skipReason: 'no_consent',
      variables: {},
    });
    expect(by(stopped.id)).toMatchObject({ status: 'skipped', skipReason: 'suppressed' });

    expect(q.jobs.map((j) => j.recipientId).sort()).toEqual(
      [by(asha.id).id, by(noName.id).id].sort(),
    );
    expect(q.jobs[0]!.jobId).toMatch(/^send-.+-d$/);
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      status: 'sending',
      recipientCount: 4,
      skippedCount: 2,
      startedAt: expect.any(Date),
    });
  });

  it('judges consent by the template category: utility needs utility opt-in', async () => {
    const marketingOnly = await contact('+919876500011', 'opted_in', 'Marketing only');
    const utilityOnly = await contact('+919876500012', 'unknown', 'Utility only', 'opted_in');
    const utilityOut = await contact('+919876500013', 'opted_in', 'Stopped utility', 'opted_out');
    const c = await campaign('queued', {}, 'utility');
    const result = await dispatchCampaign(prisma, collector().enqueue, c.id, businessId);
    expect(result).toEqual({ outcome: 'dispatched', recipients: 3, queued: 1, skipped: 2 });

    const rows = await prisma.campaignRecipient.findMany({ where: { campaignId: c.id } });
    const by = (id: string) => rows.find((r) => r.contactId === id)!;
    expect(by(utilityOnly.id).status).toBe('queued');
    expect(by(marketingOnly.id)).toMatchObject({ status: 'skipped', skipReason: 'no_consent' });
    expect(by(utilityOut.id)).toMatchObject({ status: 'skipped', skipReason: 'opted_out' });
  });

  it('is safe to run again after a crash: no duplicates, same counts', async () => {
    await setup();
    const c = await campaign();
    await dispatchCampaign(prisma, collector().enqueue, c.id, businessId);
    const again = collector();
    const result = await dispatchCampaign(prisma, again.enqueue, c.id, businessId);
    expect(result).toEqual({ outcome: 'dispatched', recipients: 4, queued: 2, skipped: 2 });
    expect(await prisma.campaignRecipient.count({ where: { campaignId: c.id } })).toBe(4);
    // Same job ids, so BullMQ ignores the repeats.
    expect(new Set(again.jobs.map((j) => j.jobId)).size).toBe(2);
  });

  it('ignores cancelled campaigns and fails ones whose template is no longer approved', async () => {
    await setup();
    const cancelled = await campaign();
    await prisma.campaign.update({ where: { id: cancelled.id }, data: { status: 'cancelled' } });
    expect(await dispatchCampaign(prisma, collector().enqueue, cancelled.id, businessId)).toEqual({
      outcome: 'ignored',
      status: 'cancelled',
    });

    const c = await campaign('scheduled');
    await prisma.messageTemplate.update({
      where: { id: c.templateId },
      data: { status: 'paused' },
    });
    const mail = inbox();
    const result = await dispatchCampaign(
      prisma,
      collector().enqueue,
      c.id,
      businessId,
      mail.notify,
    );
    expect(mail.subjects).toEqual([`Campaign could not start: ${c.name}`]);
    expect(result).toEqual({
      outcome: 'failed',
      reason: expect.stringContaining('no longer approved'),
    });
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      status: 'failed',
      failureReason: expect.stringContaining('no longer approved'),
    });
    expect(await prisma.campaignRecipient.count({ where: { campaignId: c.id } })).toBe(0);
  });

  it('completes at once when nobody is eligible', async () => {
    await contact('+919876500003', 'unknown');
    const c = await campaign();
    await dispatchCampaign(prisma, collector().enqueue, c.id, businessId);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'completed',
    );
  });
});

describe('sendToRecipient', () => {
  async function dispatched() {
    const s = await setup();
    const c = await campaign();
    const q = collector();
    await dispatchCampaign(prisma, q.enqueue, c.id, businessId);
    return { ...s, c, jobs: q.jobs };
  }

  it('sends, records the message and completes the campaign after the last one', async () => {
    const { c, jobs } = await dispatched();
    const mail = inbox();
    expect(await sendToRecipient(deps(mock, mail.notify), jobs[0]!, first)).toBe('submitted');
    let camp = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(camp).toMatchObject({ status: 'sending', submittedCount: 1 });
    expect(mail.subjects).toEqual([]);

    expect(await sendToRecipient(deps(mock, mail.notify), jobs[1]!, first)).toBe('submitted');
    expect(mail.subjects).toEqual([`Campaign finished: ${c.name}`]);
    camp = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(camp).toMatchObject({
      status: 'completed',
      submittedCount: 2,
      completedAt: expect.any(Date),
    });

    const messages = await prisma.message.findMany({ where: { recipient: { campaignId: c.id } } });
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      providerMessageId: expect.stringMatching(/^mock_/),
      isSimulated: true,
      status: 'submitted',
      whatsappAccountId: accountId,
    });
    expect(messages.map((m) => m.bodyPreview).sort()).toEqual([
      'Hi Asha, 20% off this week',
      'Hi there, 20% off this week',
    ]);

    // Each message gets a charge priced on the rate card in effect, never billed when simulated.
    const charges = await prisma.messageCharge.findMany({
      where: { campaignId: c.id },
      include: { rateCard: true },
    });
    expect(charges).toHaveLength(2);
    for (const ch of charges) {
      expect(ch).toMatchObject({
        businessId,
        whatsappAccountId: accountId,
        category: 'marketing',
        market: 'IN',
        currency: 'INR',
        status: 'simulated',
        chargedAt: null,
      });
      expect(ch.messageId && messages.some((m) => m.id === ch.messageId)).toBe(true);
      expect(ch.rateCard?.version).toBe('meta-IN-INR-2026-10-01');
      expect(ch.rate?.toString()).toBe('0.8631');
      expect(ch.estimatedCost.toNumber()).toBe(0);
    }

    // A duplicate job for an already-sent recipient does nothing.
    expect(await sendToRecipient(deps(), jobs[0]!, first)).toBe('noop');
    expect(await prisma.message.count({ where: { recipient: { campaignId: c.id } } })).toBe(2);
    expect(await prisma.messageCharge.count({ where: { campaignId: c.id } })).toBe(2);
  });

  it('re-checks consent and suppression right before sending', async () => {
    const { asha, noName, c, jobs } = await dispatched();
    await prisma.contact.update({
      where: { id: asha.id },
      data: { marketingConsent: 'opted_out' },
    });
    await prisma.suppressionEntry.create({
      data: { businessId, phoneE164: noName.phoneE164, reason: 'opt_out_keyword' },
    });
    const outcomes = await Promise.all(jobs.map((j) => sendToRecipient(deps(), j, first)));
    expect(outcomes).toEqual(['skipped', 'skipped']);
    const rows = await prisma.campaignRecipient.findMany({
      where: { campaignId: c.id, status: 'skipped' },
      select: { contactId: true, skipReason: true },
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        { contactId: asha.id, skipReason: 'opted_out' },
        { contactId: noName.id, skipReason: 'suppressed' },
      ]),
    );
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      status: 'completed',
      skippedCount: 4,
      submittedCount: 0,
    });
    expect(await prisma.message.count({ where: { recipient: { campaignId: c.id } } })).toBe(0);
  });

  it('fails the recipient on a permanent error and keeps going', async () => {
    const { c, jobs } = await dispatched();
    const undeliverable = new WhatsAppApiError('Message undeliverable', {
      httpStatus: 400,
      code: 131026,
    });
    const p = scripted(undeliverable, 'ok');
    expect(await sendToRecipient(deps(p), jobs[0]!, first)).toBe('failed');
    expect(await sendToRecipient(deps(p), jobs[1]!, first)).toBe('submitted');
    const failed = await prisma.campaignRecipient.findFirstOrThrow({
      where: { campaignId: c.id, status: 'failed' },
    });
    expect(failed).toMatchObject({
      lastErrorCode: '131026',
      lastErrorMessage: 'Message undeliverable',
      attempts: 1,
    });
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      status: 'completed',
      failedCount: 1,
      submittedCount: 1,
    });
  });

  it('retries temporary errors with backoff, and fails on the last attempt', async () => {
    const { c, jobs } = await dispatched();
    const throttled = () => new WhatsAppApiError('Rate limit hit', { code: 130429 });
    const p = scripted(throttled(), throttled());
    await expect(sendToRecipient(deps(p), jobs[0]!, { made: 0, max: 2 })).rejects.toBeInstanceOf(
      RetryLaterError,
    );
    const r = await prisma.campaignRecipient.findUniqueOrThrow({
      where: { id: jobs[0]!.recipientId },
    });
    expect(r).toMatchObject({ status: 'queued', attempts: 1, lastErrorCode: '130429' });

    expect(await sendToRecipient(deps(p), jobs[0]!, { made: 1, max: 2 })).toBe('failed');
    expect(
      await prisma.campaignRecipient.findUniqueOrThrow({ where: { id: jobs[0]!.recipientId } }),
    ).toMatchObject({ status: 'failed', attempts: 2 });
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'sending',
    );
  });

  it('pauses the campaign and flags the number when the token expires; resume re-queues', async () => {
    const { c, jobs } = await dispatched();
    const expired = new WhatsAppApiError('Session has expired', { httpStatus: 401, code: 190 });
    const mail = inbox();
    expect(await sendToRecipient(deps(scripted(expired), mail.notify), jobs[0]!, first)).toBe(
      'paused',
    );
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      status: 'paused',
      failureReason: 'Paused by WhatsApp: Session has expired',
    });
    expect(
      (await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: accountId } })).status,
    ).toBe('token_expired');
    // The other job sees the pause and leaves its recipient waiting; one email only.
    expect(await sendToRecipient(deps(mock, mail.notify), jobs[1]!, first)).toBe('paused');
    expect(mail.subjects).toEqual([`Campaign paused: ${c.name}`]);
    expect(
      await prisma.campaignRecipient.count({ where: { campaignId: c.id, status: 'queued' } }),
    ).toBe(2);

    // The business reconnects and an admin resumes.
    await prisma.whatsAppAccount.update({
      where: { id: accountId },
      data: { status: 'connected' },
    });
    await prisma.campaign.update({
      where: { id: c.id },
      data: { status: 'sending', failureReason: null },
    });
    const q = collector();
    expect(await resumeCampaign(prisma, q.enqueue, c.id, businessId)).toEqual({ queued: 2 });
    expect(q.jobs.every((j) => /^send-.+-r\d+$/.test(j.jobId))).toBe(true);
    for (const j of q.jobs) await sendToRecipient(deps(), j, first);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'completed',
    );
  });

  it('never re-sends a recipient left mid-send by a crash', async () => {
    const { c, jobs } = await dispatched();
    await prisma.campaignRecipient.update({
      where: { id: jobs[0]!.recipientId },
      data: { status: 'submitting' },
    });
    expect(await sendToRecipient(deps(), jobs[0]!, { made: 1, max: 5 })).toBe('failed');
    expect(
      await prisma.campaignRecipient.findUniqueOrThrow({ where: { id: jobs[0]!.recipientId } }),
    ).toMatchObject({ status: 'failed', lastErrorCode: 'interrupted' });
    expect(await prisma.message.count({ where: { recipient: { campaignId: c.id } } })).toBe(0);
  });

  it('does nothing for a cancelled campaign, and fails stuck recipients after the last attempt', async () => {
    const { c, jobs } = await dispatched();
    await prisma.campaign.update({ where: { id: c.id }, data: { status: 'cancelled' } });
    expect(await sendToRecipient(deps(), jobs[0]!, first)).toBe('noop');

    await prisma.campaign.update({ where: { id: c.id }, data: { status: 'sending' } });
    await failStuckRecipient(prisma, jobs[0]!.recipientId, c.id, 'database unavailable');
    expect(
      await prisma.campaignRecipient.findUniqueOrThrow({ where: { id: jobs[0]!.recipientId } }),
    ).toMatchObject({
      status: 'failed',
      lastErrorCode: 'error',
      lastErrorMessage: 'database unavailable',
    });
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).failedCount).toBe(1);
  });
});

describe('sweepCampaigns', () => {
  it('queues due scheduled campaigns and stuck queued ones, not future ones', async () => {
    const now = new Date();
    const due = await campaign('scheduled', { scheduledAt: new Date(now.getTime() - 1000) });
    await campaign('scheduled', { scheduledAt: new Date(now.getTime() + 3_600_000) });
    const fresh = await campaign('queued');
    const queued: string[] = [];
    await sweepCampaigns(prisma, async (c) => void queued.push(c.id), now);
    expect(queued).toEqual([due.id]);

    // Five minutes later, the queued campaign that never dispatched is picked up too.
    const later = new Date(now.getTime() + 5 * 60_000);
    const again: string[] = [];
    await sweepCampaigns(prisma, async (c) => void again.push(c.id), later);
    expect(again.sort()).toEqual([due.id, fresh.id].sort());
  });
});
