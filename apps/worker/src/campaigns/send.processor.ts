import {
  BILLING_CURRENCY,
  consentFor,
  findRateCard,
  rateFor,
  type PrismaClient,
  type WhatsAppAccount,
} from '@wa/db';
import {
  campaignPausedNotice,
  consentCategoryFor,
  phoneCountry,
  renderTemplate,
  type SkipReason,
  type TemplateComponent,
} from '@wa/shared';
import { WhatsAppApiError, type TokenCipher, type WhatsAppProvider } from '@wa/whatsapp';
import { noNotify, type Notify } from '../notify';
import { completeIfDone } from './common';

/** Global ceiling across all workers (BullMQ limiter). Meta allows 80/s per number by default. */
export const SEND_RATE_PER_SECOND = 20;

export type SendOutcome = 'submitted' | 'failed' | 'skipped' | 'paused' | 'noop';

/** Thrown for temporary errors so BullMQ retries the job with backoff. */
export class RetryLaterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryLaterError';
  }
}

export interface SendDeps {
  prisma: PrismaClient;
  providerFor: (account: WhatsAppAccount) => WhatsAppProvider;
  cipher: TokenCipher;
  /** Emails the business when its campaign finishes or is paused. */
  notify?: Notify;
  /** Called after a message is stored as submitted; the simulator uses it to report delivery. */
  onSubmitted?: (sent: {
    account: WhatsAppAccount;
    providerMessageId: string;
    to: string;
  }) => Promise<void>;
}

/**
 * Sends one campaign message.
 *
 * - Consent and suppression are checked again right before sending: an opt-out recorded after
 *   the campaign started still wins.
 * - The recipient moves `queued → submitting` atomically before WhatsApp is called, so two
 *   jobs for the same recipient cannot both send. A job that finds a recipient already in
 *   `submitting` is the retry of an attempt that crashed mid-send; it marks the recipient
 *   failed rather than risk a duplicate message.
 * - Temporary errors put the recipient back to `queued` and retry with backoff; errors about
 *   the token, account or template pause the whole campaign; anything else fails the recipient.
 */
export async function sendToRecipient(
  deps: SendDeps,
  job: { recipientId: string; campaignId: string; businessId: string },
  attempt: { made: number; max: number },
): Promise<SendOutcome> {
  const { prisma } = deps;
  const notify = deps.notify ?? noNotify;
  const r = await prisma.campaignRecipient.findFirst({
    where: { id: job.recipientId, campaignId: job.campaignId, businessId: job.businessId },
    include: {
      campaign: { include: { template: true, account: true } },
      contact: { select: { marketingConsent: true, utilityConsent: true, phoneE164: true } },
    },
  });
  if (!r) return 'noop'; // contact erased since dispatch
  const c = r.campaign;
  if (c.status === 'paused') return 'paused'; // stays queued; resume re-queues it
  if (c.status !== 'sending') return 'noop';

  if (r.status === 'submitting') {
    await finish(prisma, notify, r.id, c.id, 'submitting', 'failed', {
      lastErrorCode: 'interrupted',
      lastErrorMessage:
        'Sending was interrupted. It was not retried, to avoid a duplicate message.',
    });
    return 'failed';
  }
  if (r.status !== 'queued') return 'noop';

  const suppressed = await prisma.suppressionEntry.findUnique({
    where: { businessId_phoneE164: { businessId: job.businessId, phoneE164: r.phoneE164 } },
    select: { id: true },
  });
  const consent = consentFor(r.contact, consentCategoryFor(c.template.category));
  const skip: SkipReason | null = suppressed
    ? 'suppressed'
    : consent === 'opted_out'
      ? 'opted_out'
      : // Consent belongs to a number: a changed number has no opt-in yet.
        consent !== 'opted_in' || r.contact.phoneE164 !== r.phoneE164
        ? 'no_consent'
        : null;
  if (skip) {
    await finish(prisma, notify, r.id, c.id, 'queued', 'skipped', { skipReason: skip });
    return 'skipped';
  }

  const claim = await prisma.campaignRecipient.updateMany({
    where: { id: r.id, status: 'queued' },
    data: { status: 'submitting', attempts: { increment: 1 } },
  });
  if (claim.count === 0) return 'noop';

  const account = c.account;
  if (account.status !== 'connected' || !account.accessTokenEncrypted) {
    await pauseCampaign(prisma, notify, c, r.id, 'The WhatsApp number is no longer connected.');
    return 'paused';
  }
  const components = c.template.components as unknown as TemplateComponent[];
  const values = r.variables as Record<string, string>;

  let providerMessageId: string;
  try {
    ({ providerMessageId } = await deps
      .providerFor(account)
      .sendTemplate(deps.cipher.decrypt(account.accessTokenEncrypted), {
        phoneNumberId: account.phoneNumberId,
        to: r.phoneE164,
        template: {
          name: c.template.name,
          language: c.template.language,
          parameterFormat: c.template.parameterFormat === 'named' ? 'named' : 'positional',
          components,
        },
        values,
        headerMediaUrl: c.headerMediaUrl,
        reference: r.id,
        broadcastName: c.name,
      }));
  } catch (err) {
    // Unknown errors leave the recipient in `submitting`: whether WhatsApp got the message is
    // unknown, so the retry marks it failed instead of sending again.
    if (!(err instanceof WhatsAppApiError)) throw err;
    const errorFields = {
      lastErrorCode: err.details.code !== undefined ? String(err.details.code) : null,
      lastErrorMessage: err.message,
    };
    if (err.stopsCampaign) {
      if (err.isTokenError) {
        await prisma.whatsAppAccount.update({
          where: { id: account.id },
          data: { status: 'token_expired', lastError: err.message },
        });
      }
      await pauseCampaign(
        prisma,
        notify,
        c,
        r.id,
        `Paused by WhatsApp: ${err.message}`,
        errorFields,
      );
      return 'paused';
    }
    if (err.isRetryable && attempt.made + 1 < attempt.max) {
      await prisma.campaignRecipient.updateMany({
        where: { id: r.id, status: 'submitting' },
        data: { status: 'queued', ...errorFields },
      });
      throw new RetryLaterError(err.message);
    }
    await finish(prisma, notify, r.id, c.id, 'submitting', 'failed', errorFields);
    return 'failed';
  }

  // The charge is estimated from the rate card in effect at send time for the recipient's
  // country; it stays `pending` until delivery is reported (Meta charges only on delivery).
  const sentAt = new Date();
  const market = phoneCountry(r.phoneE164);
  const card = market ? await findRateCard(prisma, market, sentAt) : null;
  await prisma.$transaction([
    prisma.campaignRecipient.update({
      where: { id: r.id },
      data: {
        status: 'submitted',
        submittedAt: sentAt,
        lastErrorCode: null,
        lastErrorMessage: null,
      },
    }),
    prisma.message.create({
      data: {
        businessId: job.businessId,
        whatsappAccountId: account.id,
        campaignRecipientId: r.id,
        providerMessageId,
        isSimulated: account.isSimulated,
        bodyPreview: renderTemplate(components, values).body.slice(0, 1000),
        submittedAt: sentAt,
        charge: {
          create: {
            businessId: job.businessId,
            whatsappAccountId: account.id,
            campaignId: c.id,
            campaignRecipientId: r.id,
            category: c.template.category,
            market,
            rateCardId: card?.id ?? null,
            currency: BILLING_CURRENCY,
            rate: card ? rateFor(card, c.template.category) : null,
            status: account.isSimulated ? 'simulated' : 'pending',
            sentAt,
          },
        },
      },
    }),
    prisma.campaign.update({ where: { id: c.id }, data: { submittedCount: { increment: 1 } } }),
  ]);
  await completeIfDone(prisma, c.id, notify);
  await deps.onSubmitted?.({ account, providerMessageId, to: r.phoneE164 });
  return 'submitted';
}

/** After the last attempt of a job that kept failing unexpectedly (e.g. database outage). */
export async function failStuckRecipient(
  prisma: PrismaClient,
  recipientId: string,
  campaignId: string,
  message: string,
  notify: Notify = noNotify,
): Promise<void> {
  const { count } = await prisma.campaignRecipient.updateMany({
    where: { id: recipientId, status: { in: ['queued', 'submitting'] } },
    data: { status: 'failed', lastErrorCode: 'error', lastErrorMessage: message.slice(0, 300) },
  });
  if (count > 0) {
    await prisma.campaign.update({
      where: { id: campaignId },
      data: { failedCount: { increment: 1 } },
    });
    await completeIfDone(prisma, campaignId, notify);
  }
}

const COUNTER = { failed: 'failedCount', skipped: 'skippedCount' } as const;

async function finish(
  prisma: PrismaClient,
  notify: Notify,
  recipientId: string,
  campaignId: string,
  from: 'queued' | 'submitting',
  to: 'failed' | 'skipped',
  data: { skipReason?: string; lastErrorCode?: string | null; lastErrorMessage?: string },
): Promise<void> {
  const done = await prisma.$transaction(async (tx) => {
    const { count } = await tx.campaignRecipient.updateMany({
      where: { id: recipientId, status: from },
      data: { status: to, ...data },
    });
    if (count > 0) {
      await tx.campaign.update({
        where: { id: campaignId },
        data: { [COUNTER[to]]: { increment: 1 } },
      });
    }
    return count > 0;
  });
  if (done) await completeIfDone(prisma, campaignId, notify);
}

async function pauseCampaign(
  prisma: PrismaClient,
  notify: Notify,
  campaign: { id: string; businessId: string; name: string },
  recipientId: string,
  reason: string,
  errorFields: { lastErrorCode?: string | null; lastErrorMessage?: string } = {},
): Promise<void> {
  const [, paused] = await prisma.$transaction([
    prisma.campaignRecipient.updateMany({
      where: { id: recipientId, status: 'submitting' },
      data: { status: 'queued', ...errorFields },
    }),
    prisma.campaign.updateMany({
      where: { id: campaign.id, status: 'sending' },
      data: { status: 'paused', failureReason: reason.slice(0, 300) },
    }),
  ]);
  // Many sends can hit the same error at once; only the one that paused it emails.
  if (paused.count) {
    await notify(campaign.businessId, campaignPausedNotice({ ...campaign, reason }));
  }
}
