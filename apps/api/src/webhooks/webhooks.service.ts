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

    // The phone number id identifies the tenant. Only direct Meta accounts receive these.
    const accounts = await this.prisma.whatsAppAccount.findMany({
      where: {
        phoneNumberId: { in: [...new Set(events.map((e) => e.phoneNumberId))] },
        provider: 'meta',
      },
      select: { id: true, businessId: true, phoneNumberId: true },
    });
    const byNumber = new Map(accounts.map((a) => [a.phoneNumberId, a]));
    const data: Prisma.WebhookEventCreateManyInput[] = [];
    for (const event of events) {
      const account = byNumber.get(event.phoneNumberId);
      if (!account) continue;
      data.push({
        businessId: account.businessId,
        whatsappAccountId: account.id,
        provider: 'meta',
        dedupeKey: webhookDedupeKey(event),
        eventType: event.type,
        payload: event as unknown as Prisma.InputJsonValue,
      });
    }
    if (data.length < events.length) {
      this.logger.warn(
        `Dropped ${events.length - data.length} webhook event(s) for unknown numbers`,
      );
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
