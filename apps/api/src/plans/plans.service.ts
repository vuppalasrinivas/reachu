import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma, Subscription } from '@wa/db';
import {
  CANCELLED_SUBSCRIPTION_STATES,
  ENDED_SUBSCRIPTION_STATES,
  PAID_SUBSCRIPTION_STATES,
  PLANS,
  SUBSCRIPTION_STATUSES,
  effectivePlan,
  formatLimit,
  paymentFailedNotice,
  planCancelledNotice,
  type CheckoutSessionDto,
  type PaidPlanId,
  type PlanLimits,
  type PlanOverviewDto,
  type SubscriptionDto,
  type SubscriptionStatus,
} from '@wa/shared';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/types';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { NotificationsService } from '../notifications/notifications.module';
import { PrismaService } from '../prisma/prisma.service';
import { CashfreeClient, type CashfreeSubscription } from './cashfree';

export const CASHFREE = Symbol('CASHFREE');

const toDto = (s: Subscription): SubscriptionDto => ({
  plan: s.plan,
  status: s.status,
  currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
});

/** Cashfree wants a 10-digit number for India; other countries keep their country code. */
function cashfreePhone(e164: string): string {
  return e164.startsWith('+91') ? e164.slice(3) : e164.replace(/^\+/, '');
}

/**
 * Reachu's own plans: limits per business and the Cashfree subscription that unlocks a paid
 * plan. Subscription state is only ever copied from Cashfree's API, never taken from the browser.
 */
@Injectable()
export class PlansService {
  private readonly logger = new Logger(PlansService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(ENV) private readonly env: Env,
    @Inject(CASHFREE) private readonly cashfree: CashfreeClient | null,
  ) {}

  async overview(businessId: string): Promise<PlanOverviewDto> {
    let subscription = await this.prisma.subscription.findUnique({ where: { businessId } });
    // Back from Cashfree's checkout: pick up the authorisation even before its webhook arrives.
    if (subscription?.status === 'initialized' && this.cashfree) {
      subscription = await this.sync(subscription).catch(() => subscription);
    }
    const plan = effectivePlan(subscription);
    return {
      plan,
      limits: PLANS[plan].limits,
      usage: await this.usage(businessId),
      subscription: subscription ? toDto(subscription) : null,
      paymentsMode: this.cashfree?.mode ?? null,
    };
  }

  /** Refuses to add `count` more of `kind` when that would pass the business's plan limit. */
  async assertCanAdd(businessId: string, kind: keyof PlanLimits, count = 1): Promise<void> {
    const subscription = await this.prisma.subscription.findUnique({ where: { businessId } });
    const plan = effectivePlan(subscription);
    const limit = PLANS[plan].limits[kind];
    if ((await this.usage(businessId))[kind] + count <= limit) return;
    throw new ForbiddenException(
      `Your ${PLANS[plan].name} plan allows ${formatLimit(kind, limit)}. ` +
        'Upgrade your plan on the Plan page to add more.',
    );
  }

  /** Creates a Cashfree subscription and returns the session that opens its checkout. Owners only. */
  async start(actor: AuthUser, plan: PaidPlanId, ctx: RequestContext): Promise<CheckoutSessionDto> {
    const cashfree = this.requireCashfree();
    const { businessId } = actor;
    const existing = await this.prisma.subscription.findUnique({ where: { businessId } });
    if (existing) {
      const current = effectivePlan(existing);
      if (current !== 'starter' && !PAID_SUBSCRIPTION_STATES.includes(existing.status)) {
        // Cancelled, but paid until the end of the period.
        throw new ConflictException(
          `Your ${PLANS[current].name} plan runs until ${existing.currentPeriodEnd!.toLocaleDateString(
            'en-IN',
            {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
              timeZone: 'Asia/Kolkata',
            },
          )}. ` + 'Choose a new plan after that.',
        );
      }
      if (
        existing.status !== 'initialized' &&
        !ENDED_SUBSCRIPTION_STATES.includes(existing.status)
      ) {
        throw new ConflictException(
          `You already have the ${PLANS[existing.plan].name} plan. To change plans, cancel it ` +
            'and choose the new plan when the current period ends, or write to us.',
        );
      }
      if (existing.status === 'initialized') {
        // An unfinished checkout: nothing was authorised, so drop it.
        await cashfree
          .cancelSubscription(existing.gatewaySubscriptionId)
          .catch((err: Error) => this.logger.warn(`Unfinished checkout not cancelled: ${err}`));
      }
    }

    const [business, owner] = await Promise.all([
      this.prisma.business.findUniqueOrThrow({ where: { id: businessId } }),
      this.prisma.user.findUniqueOrThrow({ where: { id: actor.userId } }),
    ]);
    if (!business.phoneE164) {
      throw new BadRequestException(
        'Add your business phone number in Business Settings first: Cashfree needs it for the payment.',
      );
    }
    const subscriptionId = `reachu_${randomBytes(12).toString('hex')}`;
    const created = await cashfree.createSubscription({
      subscriptionId,
      planName: `Reachu ${PLANS[plan].name}`,
      monthlyAmount: PLANS[plan].monthlyPriceInr,
      customer: {
        name: business.name,
        email: business.email ?? owner.email,
        phone: cashfreePhone(business.phoneE164),
      },
      returnUrl: `${this.env.WEB_APP_URL}/api/v1/billing/subscription/return`,
      tags: { business_id: businessId, plan },
    });
    if (!created.subscription_session_id) {
      throw new ServiceUnavailableException('Cashfree did not start a checkout. Try again.');
    }
    const data = {
      plan,
      status: this.statusOf(created),
      gatewaySubscriptionId: subscriptionId,
      currentPeriodEnd: null,
    };
    await this.prisma.subscription.upsert({
      where: { businessId },
      create: { businessId, ...data },
      update: data,
    });
    await this.audit.record({
      action: 'billing.subscription_started',
      businessId,
      userId: actor.userId,
      entityType: 'subscription',
      entityId: subscriptionId,
      metadata: { plan },
      context: ctx,
    });
    return { sessionId: created.subscription_session_id, mode: cashfree.mode };
  }

  /**
   * Stops future charges now. The plan stays until the end of the period already paid for,
   * because currentPeriodEnd is kept. Owners only.
   */
  async cancel(actor: AuthUser, ctx: RequestContext): Promise<PlanOverviewDto> {
    const cashfree = this.requireCashfree();
    const { businessId } = actor;
    const existing = await this.prisma.subscription.findUnique({ where: { businessId } });
    if (!existing) throw new ConflictException('There is no paid plan to cancel.');
    const { updated, from } = await this.locked(existing.id, async (tx, current) => {
      if (current.status === 'initialized' || ENDED_SUBSCRIPTION_STATES.includes(current.status)) {
        throw new ConflictException('There is no paid plan to cancel.');
      }
      let result: CashfreeSubscription;
      try {
        result = await cashfree.cancelSubscription(current.gatewaySubscriptionId);
      } catch (err) {
        // Already cancelled at Cashfree (from the customer's UPI app, say): take that state.
        result = await cashfree.getSubscription(current.gatewaySubscriptionId);
        if (!CANCELLED_SUBSCRIPTION_STATES.includes(this.statusOf(result, current.status))) {
          throw err;
        }
      }
      const paidUntil = CANCELLED_SUBSCRIPTION_STATES.includes(current.status)
        ? current.currentPeriodEnd
        : await this.paidUntil(current);
      const updated = await tx.subscription.update({
        where: { id: current.id },
        data: { status: this.statusOf(result, 'cancelled'), currentPeriodEnd: paidUntil },
      });
      await this.audit.record(
        {
          action: 'billing.subscription_cancelled',
          businessId,
          userId: actor.userId,
          entityType: 'subscription',
          entityId: current.gatewaySubscriptionId,
          metadata: { plan: current.plan, paidUntil: paidUntil?.toISOString() ?? null },
          context: ctx,
        },
        tx,
      );
      return { updated, from: current.status };
    });
    await this.notifyTransition(updated, from);
    return this.overview(businessId);
  }

  /**
   * A verified Cashfree webhook named this subscription. Its body is only a hint: the state is
   * re-read from Cashfree, so retries and out-of-order deliveries cannot leave it wrong.
   */
  async onWebhook(gatewaySubscriptionId: string): Promise<void> {
    const row = await this.prisma.subscription.findUnique({ where: { gatewaySubscriptionId } });
    if (!row) {
      // An older subscription that a newer checkout replaced, or not ours.
      this.logger.log(`Webhook for unknown subscription ${gatewaySubscriptionId}: ignored`);
      return;
    }
    await this.sync(row);
  }

  /**
   * Copies Cashfree's state onto the row. The row is locked while Cashfree is read, so
   * concurrent webhooks and a cancel apply one after another: each change is recorded once and
   * a slower reader cannot overwrite a newer state.
   */
  private async sync(row: Subscription): Promise<Subscription> {
    const cashfree = this.requireCashfree();
    const { updated, from } = await this.locked(row.id, async (tx, current) => {
      const remote = await cashfree.getSubscription(current.gatewaySubscriptionId);
      const status = this.statusOf(remote, current.status);
      const next = remote.next_schedule_date ? new Date(remote.next_schedule_date) : null;
      // While charging, the next charge ends the paid period. Cancelled from the customer's bank
      // or UPI app: keep it only if a month was paid for.
      const currentPeriodEnd =
        PAID_SUBSCRIPTION_STATES.includes(status) && next && !Number.isNaN(next.getTime())
          ? next
          : CANCELLED_SUBSCRIPTION_STATES.includes(status) &&
              !CANCELLED_SUBSCRIPTION_STATES.includes(current.status)
            ? await this.paidUntil(current)
            : current.currentPeriodEnd;
      const updated = await tx.subscription.update({
        where: { id: current.id },
        data: { status, currentPeriodEnd },
      });
      if (status !== current.status) {
        await this.audit.record(
          {
            action: 'billing.subscription_updated',
            businessId: current.businessId,
            entityType: 'subscription',
            entityId: current.gatewaySubscriptionId,
            metadata: { plan: updated.plan, from: current.status, to: status },
          },
          tx,
        );
      }
      return { updated, from: current.status };
    });
    await this.notifyTransition(updated, from);
    return updated;
  }

  /** Runs `fn` with the subscription row locked (SELECT … FOR UPDATE) and freshly read. */
  private locked<T>(
    id: string,
    fn: (tx: Prisma.TransactionClient, current: Subscription) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM subscriptions WHERE id = ${id}::uuid FOR UPDATE`;
        return fn(tx, await tx.subscription.findUniqueOrThrow({ where: { id } }));
      },
      // Cashfree is called inside the lock.
      { maxWait: 15_000, timeout: 45_000 },
    );
  }

  /** Emails the owner and admins when a paid plan fails to renew or is cancelled. */
  private async notifyTransition(row: Subscription, from: SubscriptionStatus): Promise<void> {
    if (row.status === from) return;
    const wasPaying =
      from !== 'initialized' &&
      !CANCELLED_SUBSCRIPTION_STATES.includes(from) &&
      !ENDED_SUBSCRIPTION_STATES.includes(from);
    if (row.status === 'on_hold') {
      await this.notifications.notifyAdmins(row.businessId, paymentFailedNotice(row.plan));
    } else if (wasPaying && CANCELLED_SUBSCRIPTION_STATES.includes(row.status)) {
      await this.notifications.notifyAdmins(
        row.businessId,
        planCancelledNotice(row.plan, row.currentPeriodEnd),
      );
    }
  }

  /**
   * How long a cancelled plan lasts: to the end of the period when at least one monthly charge
   * succeeded, otherwise not at all (only the refunded ₹1 authorisation was taken).
   */
  private async paidUntil(row: Subscription): Promise<Date | null> {
    if (!row.currentPeriodEnd) return null;
    try {
      const payments = await this.requireCashfree().listPayments(row.gatewaySubscriptionId);
      const paid = payments.some(
        (p) => p.payment_type === 'CHARGE' && p.payment_status === 'SUCCESS',
      );
      return paid ? row.currentPeriodEnd : null;
    } catch (err) {
      // The cancellation already happened at Cashfree: keep the period rather than fail.
      this.logger.warn(`Payments of ${row.gatewaySubscriptionId} not checked: ${err}`);
      return row.currentPeriodEnd;
    }
  }

  private async usage(businessId: string): Promise<PlanLimits> {
    const [contacts, whatsappNumbers] = await Promise.all([
      this.prisma.contact.count({ where: { businessId } }),
      this.prisma.whatsAppAccount.count({
        where: { businessId, isSimulated: false, status: { not: 'disconnected' } },
      }),
    ]);
    return { contacts, whatsappNumbers };
  }

  private requireCashfree(): CashfreeClient {
    if (!this.cashfree) throw new ServiceUnavailableException('Paid plans are not available yet.');
    return this.cashfree;
  }

  /** Cashfree's status, lower-cased; an unknown one keeps `fallback`. */
  private statusOf(
    s: CashfreeSubscription,
    fallback: SubscriptionStatus = 'initialized',
  ): SubscriptionStatus {
    const status = s.subscription_status?.toLowerCase();
    return (SUBSCRIPTION_STATUSES as readonly string[]).includes(status)
      ? (status as SubscriptionStatus)
      : fallback;
  }
}
