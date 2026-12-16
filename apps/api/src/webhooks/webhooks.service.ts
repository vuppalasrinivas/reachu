import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@wa/db';
import type { WebhookProcessJob } from '@wa/shared';
import { parseMetaWebhook, verifyMetaSignature, webhookDedupeKey } from '@wa/whatsapp';
import type { Queue } from 'bullmq';
import { timingSafeEqual } from 'node:crypto';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { WEBHOOK_QUEUE } from '../queue/queue.module';

/**
 * Meta webhook intake. It only verifies, stores and enqueues: applying events happens in the
 * worker, so Meta always gets a fast 200 and a burst of webhooks never blocks the API.
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
    @Inject(WEBHOOK_QUEUE) private readonly queue: Queue<WebhookProcessJob>,
  ) {}

  /** Meta's subscription handshake: echo the challenge if the verify token matches. */
  verifySubscription(mode: unknown, token: unknown, challenge: unknown): string {
    const expected = this.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    if (
      !expected ||
      mode !== 'subscribe' ||
      typeof token !== 'string' ||
      typeof challenge !== 'string' ||
      !/^[A-Za-z0-9_-]{1,200}$/.test(challenge) ||
      !safeEqual(token, expected)
    ) {
      throw new ForbiddenException('Webhook verification failed');
    }
    return challenge;
  }

  async receive(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    body: unknown,
  ): Promise<{ received: number }> {
    const secret = this.env.WHATSAPP_APP_SECRET;
    if (!secret || !rawBody || !verifyMetaSignature(rawBody, signature, secret)) {
      throw new ForbiddenException('Invalid webhook signature');
    }
    const events = parseMetaWebhook(body);
    if (!events.length) return { received: 0 };

    // The phone number id identifies the tenant; template events name only the WhatsApp
    // Business Account, which goes to every number of ours on it. Only direct Meta accounts
    // receive these.
    const numberIds = new Set<string>();
    const wabaIds = new Set<string>();
    for (const e of events) {
      if (e.type === 'template_status') wabaIds.add(e.wabaId);
      else numberIds.add(e.phoneNumberId);
    }
    const accounts = await this.prisma.whatsAppAccount.findMany({
      where: {
        provider: 'meta',
        OR: [{ phoneNumberId: { in: [...numberIds] } }, { wabaId: { in: [...wabaIds] } }],
      },
      select: { id: true, businessId: true, phoneNumberId: true, wabaId: true },
    });
    const data: Prisma.WebhookEventCreateManyInput[] = [];
    let unmatched = 0;
    for (const event of events) {
      const targets =
        event.type === 'template_status'
          ? accounts.filter((a) => a.wabaId === event.wabaId)
          : accounts.filter((a) => a.phoneNumberId === event.phoneNumberId);
      if (!targets.length) unmatched += 1;
      for (const account of targets) {
        data.push({
          businessId: account.businessId,
          whatsappAccountId: account.id,
          provider: 'meta',
          dedupeKey:
            event.type === 'template_status'
              ? `${webhookDedupeKey(event)}:${account.id}`
              : webhookDedupeKey(event),
          eventType: event.type,
          payload: event as unknown as Prisma.InputJsonValue,
        });
      }
    }
    if (unmatched) {
      this.logger.warn(`Dropped ${unmatched} webhook event(s) for unknown numbers or accounts`);
    }
    if (!data.length) return { received: 0 };

    const rows = await this.prisma.webhookEvent.createManyAndReturn({
      data,
      skipDuplicates: true,
      select: { id: true },
    });
    try {
      await this.queue.addBulk(
        rows.map(({ id }) => ({
          name: 'process',
          data: { kind: 'process' as const, eventId: id },
          opts: { jobId: `wh-${id}` },
        })),
      );
    } catch (err) {
      // Stored events are picked up by the worker's sweep; Meta must still get a 200.
      this.logger.error(`Could not enqueue webhook events: ${(err as Error).message}`);
    }
    return { received: rows.length };
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
