import {
  consentColumns,
  consentFor,
  notOptedOut,
  rateFor,
  type ChargeStatus,
  type Prisma,
  type PrismaClient,
} from '@wa/db';
import {
  inboxPreview,
  isOptInKeyword,
  isOptOutKeyword,
  MESSAGE_STATUS_RANK,
  templateCategoryOf,
  templateDecisionNotice,
  templateStatusFromProvider,
  type MessageStatus,
  type Notice,
} from '@wa/shared';
import type {
  WebhookEvent,
  WebhookMessageEvent,
  WebhookStatusEvent,
  WebhookTemplateEvent,
} from '@wa/whatsapp';
import { noNotify, type Notify } from '../notify';

type Tx = Prisma.TransactionClient;

/** A status can arrive before the send transaction that stored the message has committed. */
export const MISSING_MESSAGE_GRACE_MS = 10 * 60_000;
/** Replies within this window of a campaign message count as replies to it. */
export const REPLY_WINDOW_MS = 7 * 24 * 3_600_000;
/** Reply text is personal data; it is shown on the campaign for this long, then cleared. */
export const REPLY_TEXT_RETENTION_MS = 90 * 24 * 3_600_000;
/** Consent source recorded when a contact opts out by replying STOP. */
export const OPT_OUT_KEYWORD_SOURCE = 'whatsapp_opt_out';
/** Consent source recorded when a contact undoes a STOP by replying START. */
export const OPT_IN_KEYWORD_SOURCE = 'whatsapp_opt_in';

/** Thrown so BullMQ retries: the message the status is about is not stored yet. */
export class MessageNotFoundYetError extends Error {
  constructor(messageId: string) {
    super(`Message ${messageId} not found yet`);
    this.name = 'MessageNotFoundYetError';
  }
}

export type ProcessOutcome =
  | 'applied'
  | 'stale'
  | 'unknown_message'
  | 'unknown_template'
  | 'reply'
  | 'opt_out'
  | 'opt_in'
  | 'ignored'
  | 'already_processed';

/**
 * Applies one stored webhook event exactly once. The event row is locked for the duration, and
 * `processedAt` is set in the same transaction as the changes it causes, so a crash or a
 * duplicate job never applies an event twice.
 */
export async function processWebhookEvent(
  prisma: PrismaClient,
  eventId: string,
  now = new Date(),
  notify: Notify = noNotify,
): Promise<ProcessOutcome> {
  let notice: { businessId: string; notice: Notice } | null = null;
  const result = await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<
      {
        business_id: string;
        whatsapp_account_id: string;
        payload: WebhookEvent;
        received_at: Date;
        processed_at: Date | null;
      }[]
    >`SELECT business_id, whatsapp_account_id, payload, received_at, processed_at
      FROM webhook_events WHERE id = ${eventId}::uuid FOR UPDATE`;
    if (!row || row.processed_at) return 'already_processed';

    let outcome: ProcessOutcome;
    let error: string | null = null;
    if (row.payload.type === 'template_status') {
      const applied = await applyTemplateStatus(tx, row.whatsapp_account_id, row.payload);
      outcome = applied.outcome;
      if (applied.notice) notice = { businessId: row.business_id, notice: applied.notice };
      if (outcome === 'unknown_template') {
        error = 'No template with this id; the next template sync picks it up.';
      }
    } else if (row.payload.type === 'status') {
      outcome = await applyStatus(tx, row.business_id, row.payload);
      if (outcome === 'unknown_message') {
        if (now.getTime() - row.received_at.getTime() < MISSING_MESSAGE_GRACE_MS) {
          throw new MessageNotFoundYetError(row.payload.messageId);
        }
        error = 'No message with this id was sent from this platform.';
      }
    } else {
      outcome = await applyInbound(tx, row.business_id, row.whatsapp_account_id, row.payload);
    }
    await tx.webhookEvent.update({
      where: { id: eventId },
      data: { processedAt: now, error },
    });
    return outcome;
  });
  // After commit, so a rolled-back event never emails.
  const n = notice as { businessId: string; notice: Notice } | null;
  if (n) await notify(n.businessId, n.notice);
  return result;
}

/**
 * Meta's review decision for a template. A change older than the template's last sync is
 * ignored: the sync already saw a newer state. Approval and rejection are emailed.
 */
async function applyTemplateStatus(
  tx: Tx,
  accountId: string,
  e: WebhookTemplateEvent,
): Promise<{ outcome: ProcessOutcome; notice?: Notice }> {
  const t = await tx.messageTemplate.findFirst({
    where: { whatsappAccountId: accountId, providerTemplateId: e.templateId },
  });
  if (!t) return { outcome: 'unknown_template' };
  const at = new Date(e.timestamp * 1000);
  if (at < t.lastSyncedAt) return { outcome: 'stale' };

  const status = templateStatusFromProvider(e.status);
  await tx.messageTemplate.update({
    where: { id: t.id },
    data: {
      status,
      providerStatus: e.status,
      rejectedReason: status === 'rejected' ? e.reason : null,
      lastSyncedAt: at,
    },
  });
  const decided = status !== t.status && (status === 'approved' || status === 'rejected');
  return {
    outcome: 'applied',
    ...(decided && {
      notice: templateDecisionNotice({
        name: t.name,
        language: t.language,
        approved: status === 'approved',
        reason: e.reason,
      }),
    }),
  };
}

/** Marks an event that kept failing as processed, so the sweep stops retrying it. */
export async function giveUpWebhookEvent(
  prisma: PrismaClient,
  eventId: string,
  message: string,
): Promise<void> {
  await prisma.webhookEvent.updateMany({
    where: { id: eventId, processedAt: null },
    data: { processedAt: new Date(), error: message.slice(0, 300) },
  });
}

const isDelivered = (s: MessageStatus) => (s === 'delivered' || s === 'read' ? 1 : 0);
const isRead = (s: MessageStatus) => (s === 'read' ? 1 : 0);
const isUndelivered = (s: MessageStatus) => (s === 'failed' ? 1 : 0);

/**
 * Moves the message to the reported status only if it ranks higher than the current one, so
 * late, out-of-order and repeated webhooks are harmless. Timestamps keep the earliest time
 * reported for each stage; a later stage implies the earlier ones (read ⇒ delivered ⇒ sent), so a
 * late `delivered` only moves delivered_at earlier. Campaign counters follow the
 * message's current status and change in the same transaction.
 */
async function applyStatus(
  tx: Tx,
  businessId: string,
  e: WebhookStatusEvent,
): Promise<ProcessOutcome> {
  const [m] = await tx.$queryRaw<
    { id: string; status: MessageStatus; status_rank: number; campaign_id: string | null }[]
  >`SELECT m.id, m.status::text AS status, m.status_rank, r.campaign_id
    FROM messages m LEFT JOIN campaign_recipients r ON r.id = m.campaign_recipient_id
    WHERE m.provider_message_id = ${e.messageId} AND m.business_id = ${businessId}::uuid
    FOR UPDATE OF m`;
  if (!m) return 'unknown_message';

  const at = new Date(e.timestamp * 1000);
  const rank = MESSAGE_STATUS_RANK[e.status];
  const advances = rank > m.status_rank;
  await tx.$executeRaw`
    UPDATE messages SET
      sent_at = CASE WHEN ${e.status} IN ('sent', 'delivered', 'read') THEN LEAST(sent_at, ${at}) ELSE sent_at END,
      delivered_at = CASE WHEN ${e.status} IN ('delivered', 'read') THEN LEAST(delivered_at, ${at}) ELSE delivered_at END,
      read_at = CASE WHEN ${e.status} = 'read' THEN LEAST(read_at, ${at}) ELSE read_at END,
      failed_at = CASE WHEN ${e.status} = 'failed' THEN LEAST(failed_at, ${at}) ELSE failed_at END,
      pricing_category = COALESCE(pricing_category, ${e.pricingCategory ?? null}),
      status = CASE WHEN ${advances} THEN ${e.status}::message_status ELSE status END,
      status_rank = GREATEST(status_rank, ${rank}),
      error_code = CASE WHEN ${advances} AND ${e.status} = 'failed' THEN ${e.errorCode !== undefined ? String(e.errorCode) : null} ELSE error_code END,
      error_title = CASE WHEN ${advances} AND ${e.status} = 'failed' THEN ${e.errorTitle ?? null} ELSE error_title END
    WHERE id = ${m.id}::uuid`;
  if (!advances) return 'stale';
  await applyCharge(tx, m.id, e, at);

  if (m.campaign_id) {
    const delta = {
      deliveredCount: isDelivered(e.status) - isDelivered(m.status),
      readCount: isRead(e.status) - isRead(m.status),
      undeliveredCount: isUndelivered(e.status) - isUndelivered(m.status),
    };
    const data = Object.fromEntries(
      Object.entries(delta)
        .filter(([, d]) => d !== 0)
        .map(([k, d]) => [k, { increment: d }]),
    );
    if (Object.keys(data).length) {
      await tx.campaign.update({ where: { id: m.campaign_id }, data });
    }
  }
  return 'applied';
}

/**
 * Meta charges a template message when it is delivered, unless its status webhook says
 * `billable: false`; undelivered messages are not charged. Meta's pricing category, when it is
 * a template category, replaces the template's (and with it the rate). Runs only when the
 * message's status advances, so each transition is applied once.
 */
async function applyCharge(
  tx: Tx,
  messageId: string,
  e: WebhookStatusEvent,
  at: Date,
): Promise<void> {
  const charge = await tx.messageCharge.findUnique({
    where: { messageId },
    include: { rateCard: true },
  });
  if (!charge) return;

  const category = templateCategoryOf(e.pricingCategory) ?? charge.category;
  const rate = charge.rateCard ? rateFor(charge.rateCard, category) : null;
  const delivered = e.status === 'delivered' || e.status === 'read';
  let status: ChargeStatus = charge.status;
  if (charge.status !== 'simulated') {
    if (delivered) {
      // A later `read` without pricing keeps what the `delivered` webhook said.
      const free = e.billable === false || (e.billable === undefined && charge.status === 'free');
      status = free ? 'free' : 'charged';
    } else if (e.status === 'failed') {
      status = 'not_charged';
    }
  }
  await tx.messageCharge.update({
    where: { id: charge.id },
    data: {
      category,
      rate,
      status,
      estimatedCost: status === 'charged' && rate ? rate : 0,
      chargedAt: delivered ? (charge.chargedAt ?? at) : charge.chargedAt,
    },
  });
}

/**
 * A message from a contact. It counts as a reply to the latest campaign message they received
 * within 7 days; the latest reply's text is kept on that recipient for 90 days. An opt-out
 * keyword adds the number to the opt-out list and withdraws the contact's consent, with a
 * consent record as evidence. An opt-in keyword undoes an earlier opt-out keyword. Every
 * message is filed in the shared inbox.
 */
async function applyInbound(
  tx: Tx,
  businessId: string,
  whatsappAccountId: string,
  e: WebhookMessageEvent,
): Promise<ProcessOutcome> {
  const phoneE164 = `+${e.from}`;
  const at = new Date(e.timestamp * 1000);
  await addToConversation(tx, businessId, whatsappAccountId, phoneE164, e, at);
  const contact = await tx.contact.findUnique({
    where: { businessId_phoneE164: { businessId, phoneE164 } },
    select: { id: true, marketingConsent: true, utilityConsent: true },
  });

  const recipient = contact
    ? await tx.campaignRecipient.findFirst({
        where: {
          businessId,
          contactId: contact.id,
          phoneE164,
          status: 'submitted',
          submittedAt: { gte: new Date(at.getTime() - REPLY_WINDOW_MS), lte: at },
        },
        orderBy: { submittedAt: 'desc' },
        select: { id: true, campaignId: true },
      })
    : null;
  if (recipient) {
    const { count } = await tx.campaignRecipient.updateMany({
      where: { id: recipient.id, repliedAt: null },
      data: { repliedAt: at },
    });
    if (count > 0) {
      await tx.campaign.update({
        where: { id: recipient.campaignId },
        data: { repliedCount: { increment: 1 } },
      });
    }
    // Webhooks can arrive out of order: only a newer reply replaces the shown one.
    await tx.campaignRecipient.updateMany({
      where: { id: recipient.id, OR: [{ lastReplyAt: null }, { lastReplyAt: { lte: at } }] },
      data: { lastReplyText: e.text ?? `[${e.kind}]`, lastReplyAt: at },
    });
  }

  if (isOptInKeyword(e.text)) {
    return (await applyOptInKeyword(tx, businessId, phoneE164, contact, e, at))
      ? 'opt_in'
      : recipient
        ? 'reply'
        : 'ignored';
  }
  if (!isOptOutKeyword(e.text)) return recipient ? 'reply' : 'ignored';

  // Webhooks can arrive out of order: a STOP sent before a START that is already applied
  // must not opt the contact out again.
  if (
    contact &&
    (await tx.contactConsent.count({
      where: { contactId: contact.id, source: OPT_IN_KEYWORD_SOURCE, recordedAt: { gt: at } },
    }))
  ) {
    return 'stale';
  }

  const { count: added } = await tx.suppressionEntry.createMany({
    data: [
      {
        businessId,
        phoneE164,
        reason: 'opt_out_keyword',
        note: `Replied "${(e.text ?? '').trim().slice(0, 40)}" on WhatsApp`,
      },
    ],
    skipDuplicates: true,
  });
  // Any opt-out keyword withdraws every category (the number is suppressed anyway).
  const withdrawn = contact ? notOptedOut(contact) : [];
  if (contact && withdrawn.length) {
    await tx.contact.update({
      where: { id: contact.id },
      data: consentColumns(withdrawn, 'opted_out', at),
    });
    await tx.contactConsent.create({
      data: {
        businessId,
        contactId: contact.id,
        status: 'opted_out',
        categories: withdrawn,
        source: OPT_OUT_KEYWORD_SOURCE,
        proof: `Replied "${(e.text ?? '').trim().slice(0, 40)}" on WhatsApp (message ${e.messageId})`,
        recordedAt: at,
      },
    });
  }
  if (added > 0) {
    if (recipient) {
      await tx.campaign.update({
        where: { id: recipient.campaignId },
        data: { optedOutCount: { increment: 1 } },
      });
    }
    await tx.auditLog.create({
      data: {
        businessId,
        action: 'contact.opt_out_keyword',
        entityType: contact ? 'contact' : 'suppression',
        entityId: contact?.id ?? null,
        metadata: { messageId: e.messageId, campaignId: recipient?.campaignId ?? null },
      },
    });
  }
  return 'opt_out';
}

/**
 * Files a customer's message in the conversation for this number and phone, created on the
 * first message. Webhooks can repeat or arrive out of order: the message id is stored once, and
 * only a newer message replaces the list's time and preview.
 */
async function addToConversation(
  tx: Tx,
  businessId: string,
  whatsappAccountId: string,
  phoneE164: string,
  e: WebhookMessageEvent,
  at: Date,
): Promise<void> {
  const preview = inboxPreview(e.kind, e.text);
  const profileName = e.profileName ?? null;
  const { id } = await tx.conversation.upsert({
    where: { whatsappAccountId_phoneE164: { whatsappAccountId, phoneE164 } },
    create: {
      businessId,
      whatsappAccountId,
      phoneE164,
      profileName,
      lastMessageAt: at,
      lastMessagePreview: preview,
    },
    update: {},
    select: { id: true },
  });
  const { count } = await tx.inboundMessage.createMany({
    data: [
      {
        businessId,
        conversationId: id,
        providerMessageId: e.messageId,
        kind: e.kind,
        text: e.text,
        sentAt: at,
      },
    ],
    skipDuplicates: true,
  });
  if (!count) return;
  await tx.conversation.update({
    where: { id },
    data: { unreadCount: { increment: 1 }, ...(profileName ? { profileName } : {}) },
  });
  await tx.conversation.updateMany({
    where: { id, lastMessageAt: { lte: at } },
    data: { lastMessageAt: at, lastMessagePreview: preview },
  });
}

/**
 * START after STOP: lifts the opt-out list entry that STOP added (never one the business added
 * itself) and restores the consent that STOP withdrew, with a consent record as evidence. It
 * restores consent only while the contact's latest consent record is that STOP, so an opt-out
 * the business recorded later stands. Returns false when there was no STOP to undo.
 */
async function applyOptInKeyword(
  tx: Tx,
  businessId: string,
  phoneE164: string,
  contact: (Parameters<typeof consentFor>[0] & { id: string }) | null,
  e: WebhookMessageEvent,
  at: Date,
): Promise<boolean> {
  const latest = contact
    ? await tx.contactConsent.findFirst({
        where: { contactId: contact.id },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        select: { source: true, status: true, categories: true, recordedAt: true },
      })
    : null;
  const stop = latest?.source === OPT_OUT_KEYWORD_SOURCE ? latest : null;
  // A START sent before the STOP (webhooks can arrive out of order) changes nothing.
  if (stop && stop.recordedAt > at) return false;

  const { count: lifted } = await tx.suppressionEntry.deleteMany({
    where: { businessId, phoneE164, reason: 'opt_out_keyword' },
  });
  const restored =
    contact && stop ? stop.categories.filter((c) => consentFor(contact, c) === 'opted_out') : [];
  if (!lifted && !restored.length) return false;

  const reply = `Replied "${(e.text ?? '').trim().slice(0, 40)}" on WhatsApp`;
  if (contact && restored.length) {
    await tx.contact.update({
      where: { id: contact.id },
      data: consentColumns(restored, 'opted_in', at),
    });
    await tx.contactConsent.create({
      data: {
        businessId,
        contactId: contact.id,
        status: 'opted_in',
        categories: restored,
        source: OPT_IN_KEYWORD_SOURCE,
        proof: `${reply} after replying STOP (message ${e.messageId})`,
        recordedAt: at,
      },
    });
  }
  await tx.auditLog.create({
    data: {
      businessId,
      action: 'contact.opt_in_keyword',
      entityType: contact ? 'contact' : 'suppression',
      entityId: contact?.id ?? null,
      metadata: { messageId: e.messageId, liftedOptOut: lifted > 0, restored },
    },
  });
  return true;
}

/**
 * Stores events (duplicates dropped by dedupe key) and returns the ids of the new ones.
 * Used by the simulator; the API has its own copy of this insert for real webhooks.
 */
export async function storeWebhookEvents(
  prisma: PrismaClient,
  account: { id: string; businessId: string; provider: 'meta' | 'mock' | 'wati' },
  events: { dedupeKey: string; event: WebhookEvent }[],
): Promise<string[]> {
  if (!events.length) return [];
  const rows = await prisma.webhookEvent.createManyAndReturn({
    data: events.map(({ dedupeKey, event }) => ({
      businessId: account.businessId,
      whatsappAccountId: account.id,
      provider: account.provider,
      dedupeKey,
      eventType: event.type,
      payload: event as unknown as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Unprocessed events older than the cutoff (their job was lost), pruning of old ones, and
 * clearing reply text past its retention.
 */
export async function sweepWebhookEvents(
  prisma: PrismaClient,
  now = new Date(),
): Promise<{ retry: string[]; pruned: number; repliesCleared: number }> {
  const stale = await prisma.webhookEvent.findMany({
    where: { processedAt: null, receivedAt: { lt: new Date(now.getTime() - 2 * 60_000) } },
    select: { id: true },
    orderBy: { receivedAt: 'asc' },
    take: 1000,
  });
  const { count } = await prisma.webhookEvent.deleteMany({
    where: { processedAt: { lt: new Date(now.getTime() - 30 * 24 * 3_600_000) } },
  });
  const { count: repliesCleared } = await prisma.campaignRecipient.updateMany({
    where: { lastReplyAt: { lt: new Date(now.getTime() - REPLY_TEXT_RETENTION_MS) } },
    data: { lastReplyText: null, lastReplyAt: null },
  });
  return { retry: stale.map((r) => r.id), pruned: count, repliesCleared };
}
