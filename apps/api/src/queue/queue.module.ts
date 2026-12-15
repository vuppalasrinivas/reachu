import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import {
  QUEUE_NAMES,
  type BillingSyncJob,
  type CampaignDispatchJob,
  type ContactImportJob,
  type EmailJob,
  type TemplateSyncJob,
  type WebhookProcessJob,
} from '@wa/shared';
import { Queue, type DefaultJobOptions } from 'bullmq';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';

export const EMAIL_QUEUE = Symbol('EMAIL_QUEUE');
export const CONTACT_IMPORT_QUEUE = Symbol('CONTACT_IMPORT_QUEUE');
export const TEMPLATE_SYNC_QUEUE = Symbol('TEMPLATE_SYNC_QUEUE');
export const CAMPAIGN_DISPATCH_QUEUE = Symbol('CAMPAIGN_DISPATCH_QUEUE');
export const WEBHOOK_QUEUE = Symbol('WEBHOOK_QUEUE');
export const BILLING_SYNC_QUEUE = Symbol('BILLING_SYNC_QUEUE');

const retention: DefaultJobOptions = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

@Global()
@Module({
  providers: [
    {
      provide: EMAIL_QUEUE,
      inject: [ENV],
      useFactory: (env: Env) =>
        new Queue<EmailJob>(QUEUE_NAMES.email, {
          connection: { url: env.REDIS_URL },
          defaultJobOptions: {
            attempts: 5,
            backoff: { type: 'exponential', delay: 5_000 },
            ...retention,
          },
        }),
    },
    {
      provide: CONTACT_IMPORT_QUEUE,
      inject: [ENV],
      useFactory: (env: Env) =>
        new Queue<ContactImportJob>(QUEUE_NAMES.contactImport, {
          connection: { url: env.REDIS_URL },
          // Processing is idempotent (upserts keyed by phone), so a retry after a crash is safe.
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 10_000 },
            ...retention,
          },
        }),
    },
    {
      provide: TEMPLATE_SYNC_QUEUE,
      inject: [ENV],
      useFactory: (env: Env) =>
        new Queue<TemplateSyncJob>(QUEUE_NAMES.templateSync, {
          connection: { url: env.REDIS_URL },
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 30_000 },
            ...retention,
          },
        }),
    },
    {
      provide: CAMPAIGN_DISPATCH_QUEUE,
      inject: [ENV],
      // Dispatch is idempotent (recipients are unique per contact), so retries are safe.
      useFactory: (env: Env) =>
        new Queue<CampaignDispatchJob>(QUEUE_NAMES.campaignDispatch, {
          connection: { url: env.REDIS_URL },
          defaultJobOptions: {
            attempts: 5,
            backoff: { type: 'exponential', delay: 10_000 },
            ...retention,
          },
        }),
    },
    {
      provide: WEBHOOK_QUEUE,
      inject: [ENV],
      // Processing is idempotent (each stored event is applied once), so retries are safe.
      useFactory: (env: Env) =>
        new Queue<WebhookProcessJob>(QUEUE_NAMES.webhookProcess, {
          connection: { url: env.REDIS_URL },
          defaultJobOptions: {
            attempts: 8,
            backoff: { type: 'exponential', delay: 5_000 },
            ...retention,
          },
        }),
    },
    {
      provide: BILLING_SYNC_QUEUE,
      inject: [ENV],
      // A sync replaces the window's figures in one transaction, so retries are safe.
      useFactory: (env: Env) =>
        new Queue<BillingSyncJob>(QUEUE_NAMES.billingSync, {
          connection: { url: env.REDIS_URL },
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 60_000 },
            ...retention,
          },
        }),
    },
  ],
  exports: [
    EMAIL_QUEUE,
    CONTACT_IMPORT_QUEUE,
    TEMPLATE_SYNC_QUEUE,
    CAMPAIGN_DISPATCH_QUEUE,
    WEBHOOK_QUEUE,
    BILLING_SYNC_QUEUE,
  ],
})
export class QueueModule implements OnApplicationShutdown {
  constructor(
    @Inject(EMAIL_QUEUE) private readonly emailQueue: Queue<EmailJob>,
    @Inject(CONTACT_IMPORT_QUEUE) private readonly importQueue: Queue<ContactImportJob>,
    @Inject(TEMPLATE_SYNC_QUEUE) private readonly templateSyncQueue: Queue<TemplateSyncJob>,
    @Inject(CAMPAIGN_DISPATCH_QUEUE) private readonly dispatchQueue: Queue<CampaignDispatchJob>,
    @Inject(WEBHOOK_QUEUE) private readonly webhookQueue: Queue<WebhookProcessJob>,
    @Inject(BILLING_SYNC_QUEUE) private readonly billingQueue: Queue<BillingSyncJob>,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([
      this.emailQueue.close(),
      this.importQueue.close(),
      this.templateSyncQueue.close(),
      this.dispatchQueue.close(),
      this.webhookQueue.close(),
      this.billingQueue.close(),
    ]);
  }
}
