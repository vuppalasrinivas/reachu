import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createPrismaClient } from '@wa/db';
import {
  QUEUE_NAMES,
  type BillingSyncJob,
  type CampaignDispatchJob,
  type ContactImportJob,
  type EmailJob,
  type MaintenanceJob,
  type MessageSendJob,
  type TemplateSyncJob,
  type WebhookProcessJob,
} from '@wa/shared';
import {
  createProviderForAccount,
  createTokenCipher,
  createWhatsAppProvider,
  simulatedStatusEvents,
  webhookDedupeKey,
} from '@wa/whatsapp';
import { Queue, Worker, type DefaultJobOptions } from 'bullmq';
import { billingSyncAccounts, syncBillingActuals } from './billing/sync.processor';
import type { EnqueueSends } from './campaigns/common';
import { dispatchCampaign, resumeCampaign, sweepCampaigns } from './campaigns/dispatch.processor';
import {
  SEND_RATE_PER_SECOND,
  failStuckRecipient,
  sendToRecipient,
} from './campaigns/send.processor';
import { createEmailProcessor } from './email.processor';
import { loadWorkerEnv } from './env';
import { markImportFailed, processContactImport } from './imports/import.processor';
import { pruneAuditLogs, pruneNotifications } from './maintenance/audit-prune';
import { createMailer } from './mailer';
import { createNotifier } from './notify';
import { syncTemplates } from './templates/sync.processor';
import {
  giveUpWebhookEvent,
  processWebhookEvent,
  storeWebhookEvents,
  sweepWebhookEvents,
} from './webhooks/process.processor';

// Local development keeps a single .env at the repo root; real env vars always win.
config({ path: resolve(process.cwd(), '../../.env'), quiet: true });

const env = loadWorkerEnv();
const connection = { url: env.REDIS_URL };
const prisma = createPrismaClient(env.DATABASE_URL);

const retention: DefaultJobOptions = {
  removeOnComplete: { age: 24 * 3600, count: 10_000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};
const emailQueue = new Queue<EmailJob>(QUEUE_NAMES.email, {
  connection,
  defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 5_000 }, ...retention },
});
/** Emails owners and admins about campaigns and templates. */
const notify = createNotifier(prisma, emailQueue, env.WEB_APP_URL);

const emailWorker = new Worker<EmailJob>(
  QUEUE_NAMES.email,
  createEmailProcessor(createMailer(env)),
  {
    connection,
    concurrency: 5,
  },
);

const importWorker = new Worker<ContactImportJob>(
  QUEUE_NAMES.contactImport,
  (job) => processContactImport(prisma, job.data.importId, job.data.businessId),
  { connection, concurrency: 2 },
);
importWorker.on('failed', (job) => {
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
    void markImportFailed(prisma, job.data.importId).catch((err: Error) =>
      console.error(`Could not mark import ${job.data.importId} failed: ${err.message}`),
    );
  }
});

const whatsapp = createWhatsAppProvider(env);
const cipher = createTokenCipher(env.ENCRYPTION_KEY);
// Each account keeps the provider it was connected with (Meta, mock or Wati).
const providerFor = (account: { provider: 'meta' | 'mock' | 'wati'; apiBaseUrl: string | null }) =>
  account.provider === whatsapp.kind ? whatsapp : createProviderForAccount(account, env);

const templateSyncWorker = new Worker<TemplateSyncJob>(
  QUEUE_NAMES.templateSync,
  async (job) => {
    const result = await syncTemplates(
      prisma,
      providerFor,
      cipher,
      job.data.accountId,
      job.data.businessId,
      notify,
    );
    console.log(`[template-sync] account ${job.data.accountId}: ${JSON.stringify(result)}`);
    return result;
  },
  { connection, concurrency: 2 },
);

// ─── Campaigns ───────────────────────────────────────────────────────────────

const sendQueue = new Queue<MessageSendJob>(QUEUE_NAMES.messageSend, {
  connection,
  defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 15_000 }, ...retention },
});
const dispatchQueue = new Queue<CampaignDispatchJob>(QUEUE_NAMES.campaignDispatch, {
  connection,
  defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 10_000 }, ...retention },
});
const enqueueSends: EnqueueSends = async (jobs) => {
  await sendQueue.addBulk(
    jobs.map(({ jobId, ...data }) => ({ name: 'send', data, opts: { jobId } })),
  );
};

const dispatchWorker = new Worker<CampaignDispatchJob>(
  QUEUE_NAMES.campaignDispatch,
  async (job) => {
    const d = job.data;
    if (d.kind === 'sweep') {
      return sweepCampaigns(prisma, async (c) => {
        await dispatchQueue.add(
          'dispatch',
          { kind: 'dispatch', campaignId: c.id, businessId: c.businessId },
          { jobId: `dispatch-${c.id}` },
        );
      });
    }
    const result =
      d.kind === 'dispatch'
        ? await dispatchCampaign(prisma, enqueueSends, d.campaignId, d.businessId, notify)
        : await resumeCampaign(prisma, enqueueSends, d.campaignId, d.businessId, notify);
    console.log(`[campaign-${d.kind}] ${d.campaignId}: ${JSON.stringify(result)}`);
    return result;
  },
  { connection, concurrency: 2 },
);
// Starts scheduled campaigns when due (and recovers dispatches that never ran).
void dispatchQueue
  .upsertJobScheduler(
    'campaign-sweep',
    { every: 30_000 },
    { name: 'sweep', data: { kind: 'sweep' }, opts: { removeOnComplete: true, removeOnFail: 100 } },
  )
  .catch((err: Error) => console.error(`Could not schedule the campaign sweep: ${err.message}`));

// ─── Webhooks ────────────────────────────────────────────────────────────────

const webhookQueue = new Queue<WebhookProcessJob>(QUEUE_NAMES.webhookProcess, {
  connection,
  defaultJobOptions: { attempts: 8, backoff: { type: 'exponential', delay: 5_000 }, ...retention },
});
const webhookWorker = new Worker<WebhookProcessJob>(
  QUEUE_NAMES.webhookProcess,
  async (job) => {
    const d = job.data;
    if (d.kind === 'sweep') {
      const { retry, pruned, repliesCleared } = await sweepWebhookEvents(prisma);
      // A fresh job id per retry: the original job may still be kept as failed.
      await webhookQueue.addBulk(
        retry.map((eventId) => ({
          name: 'process',
          data: { kind: 'process' as const, eventId },
          opts: { jobId: `wh-${eventId}-s${Date.now()}` },
        })),
      );
      return { retried: retry.length, pruned, repliesCleared };
    }
    if (d.kind === 'simulate') {
      // The simulator stands in for Meta: store the event, then process it like a real one.
      const account = await prisma.whatsAppAccount.findUnique({
        where: { phoneNumberId: d.event.phoneNumberId },
        select: { id: true, businessId: true, provider: true, isSimulated: true },
      });
      if (!account?.isSimulated) return 'ignored';
      const [eventId] = await storeWebhookEvents(prisma, account, [
        { dedupeKey: webhookDedupeKey(d.event), event: d.event },
      ]);
      return eventId ? processWebhookEvent(prisma, eventId, new Date(), notify) : 'duplicate';
    }
    return processWebhookEvent(prisma, d.eventId, new Date(), notify);
  },
  { connection, concurrency: 10 },
);
webhookWorker.on('failed', (job, err) => {
  const d = job?.data;
  if (d?.kind === 'process' && job!.attemptsMade >= (job!.opts.attempts ?? 1)) {
    void giveUpWebhookEvent(prisma, d.eventId, err.message).catch((e: Error) =>
      console.error(`Could not close webhook event ${d.eventId}: ${e.message}`),
    );
  }
});
void webhookQueue
  .upsertJobScheduler(
    'webhook-sweep',
    { every: 60_000 },
    { name: 'sweep', data: { kind: 'sweep' }, opts: { removeOnComplete: true, removeOnFail: 100 } },
  )
  .catch((err: Error) => console.error(`Could not schedule the webhook sweep: ${err.message}`));

const sendWorker = new Worker<MessageSendJob>(
  QUEUE_NAMES.messageSend,
  (job) =>
    sendToRecipient(
      {
        prisma,
        providerFor,
        cipher,
        notify,
        // Demo numbers get simulated delivery reports through the webhook pipeline.
        onSubmitted: async ({ account, providerMessageId, to }) => {
          if (!account.isSimulated) return;
          await webhookQueue.addBulk(
            simulatedStatusEvents(account.phoneNumberId, providerMessageId, to).map(
              ({ delayMs, event }) => ({
                name: 'simulate',
                data: { kind: 'simulate' as const, event },
                opts: { delay: delayMs, jobId: `sim-${providerMessageId}-${event.status}` },
              }),
            ),
          );
        },
      },
      job.data,
      {
        made: job.attemptsMade,
        max: job.opts.attempts ?? 1,
      },
    ),
  { connection, concurrency: 10, limiter: { max: SEND_RATE_PER_SECOND, duration: 1000 } },
);
sendWorker.on('failed', (job, err) => {
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
    void failStuckRecipient(
      prisma,
      job.data.recipientId,
      job.data.campaignId,
      err.message,
      notify,
    ).catch((e: Error) =>
      console.error(`Could not mark recipient ${job.data.recipientId} failed: ${e.message}`),
    );
  }
});

// ─── Billing ─────────────────────────────────────────────────────────────────

const billingQueue = new Queue<BillingSyncJob>(QUEUE_NAMES.billingSync, {
  connection,
  defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, ...retention },
});
const billingWorker = new Worker<BillingSyncJob>(
  QUEUE_NAMES.billingSync,
  async (job) => {
    const d = job.data;
    if (d.kind === 'sweep') {
      const accounts = await billingSyncAccounts(prisma);
      const hour = Math.floor(Date.now() / 3_600_000);
      await billingQueue.addBulk(
        accounts.map((a) => ({
          name: 'account',
          data: { kind: 'account' as const, accountId: a.id, businessId: a.businessId },
          opts: { jobId: `billing-${a.id}-h${hour}` },
        })),
      );
      return { queued: accounts.length };
    }
    const result = await syncBillingActuals(prisma, providerFor, cipher, d.accountId, d.businessId);
    console.log(`[billing-sync] account ${d.accountId}: ${JSON.stringify(result)}`);
    return result;
  },
  { connection, concurrency: 2 },
);
// Meta's figures are approximate and revised for a few days, so a few fetches a day is plenty.
void billingQueue
  .upsertJobScheduler(
    'billing-sweep',
    { every: 6 * 3_600_000 },
    { name: 'sweep', data: { kind: 'sweep' }, opts: { removeOnComplete: true, removeOnFail: 100 } },
  )
  .catch((err: Error) => console.error(`Could not schedule the billing sweep: ${err.message}`));

// ─── Maintenance ─────────────────────────────────────────────────────────────

const maintenanceQueue = new Queue<MaintenanceJob>(QUEUE_NAMES.maintenance, {
  connection,
  defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, ...retention },
});
const maintenanceWorker = new Worker<MaintenanceJob>(
  QUEUE_NAMES.maintenance,
  async () => {
    const removed = await pruneAuditLogs(prisma);
    const notifications = await pruneNotifications(prisma);
    console.log(
      `[audit-prune] removed ${removed} audit log entries and ${notifications} notifications past retention`,
    );
    return { removed, notifications };
  },
  { connection, concurrency: 1 },
);
void maintenanceQueue
  .upsertJobScheduler(
    'audit-prune',
    { every: 24 * 3_600_000 },
    {
      name: 'audit-prune',
      data: { kind: 'audit-prune' },
      opts: { removeOnComplete: true, removeOnFail: 100 },
    },
  )
  .catch((err: Error) => console.error(`Could not schedule the audit prune: ${err.message}`));

const workers = [
  emailWorker,
  importWorker,
  templateSyncWorker,
  dispatchWorker,
  sendWorker,
  webhookWorker,
  billingWorker,
  maintenanceWorker,
];
for (const w of workers) {
  w.on('failed', (job, err) => {
    console.error(
      `[${w.name}] job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`,
    );
  });
  w.on('error', (err) => console.error(`[${w.name}] worker error: ${err.message}`));
}
console.log(
  `Worker started (${env.NODE_ENV}); queues: ${workers.map((w) => w.name).join(', ')}; mail=${env.MAIL_TRANSPORT}; whatsapp=${whatsapp.kind}`,
);

async function shutdown(signal: string): Promise<void> {
  console.log(`${signal} received, draining workers…`);
  await Promise.all(workers.map((w) => w.close()));
  await Promise.all([
    emailQueue.close(),
    sendQueue.close(),
    dispatchQueue.close(),
    webhookQueue.close(),
    billingQueue.close(),
    maintenanceQueue.close(),
  ]);
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
