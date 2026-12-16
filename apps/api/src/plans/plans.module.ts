import {
  All,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Global,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Module,
  Post,
  Req,
  Res,
  type RawBodyRequest,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  startSubscriptionSchema,
  type CheckoutSessionDto,
  type PlanOverviewDto,
  type StartSubscriptionInput,
} from '@wa/shared';
import type { Request, Response } from 'express';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { MinRole } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { CashfreeClient, verifyCashfreeSignature } from './cashfree';
import { createHmac } from 'node:crypto';
import { CASHFREE, PlansService } from './plans.service';

/** Reachu plan and subscription. Every member sees the plan; only owners pay or cancel. */
@Controller('billing')
export class PlansController {
  constructor(
    private readonly plans: PlansService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Cashfree's return_url. Cashfree may come back with a cross-site form POST, which carries no
   * SameSite=Lax session cookie, so the page would ask the owner to sign in again. A 303 turns
   * it into a plain GET of /plan, which does carry it. Nothing in the request is trusted: the
   * Plan page re-reads the subscription from Cashfree.
   */
  @Public()
  @All('subscription/return')
  checkoutReturn(@Res() res: Response): void {
    res.redirect(303, `${this.env.WEB_APP_URL}/plan`);
  }

  @Get('plan')
  plan(@CurrentUser() user: AuthUser): Promise<PlanOverviewDto> {
    return this.plans.overview(user.businessId);
  }

  @Post('subscription')
  @HttpCode(200)
  @MinRole('owner')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  start(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(startSubscriptionSchema)) body: StartSubscriptionInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<CheckoutSessionDto> {
    return this.plans.start(user, body.plan, ctx);
  }

  @Post('subscription/cancel')
  @HttpCode(200)
  @MinRole('owner')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  cancel(
    @CurrentUser() user: AuthUser,
    @ReqContext() ctx: RequestContext,
  ): Promise<PlanOverviewDto> {
    return this.plans.cancel(user, ctx);
  }
}

/** Called by Cashfree: no session, no throttling. Signed with the client secret. */
@Public()
@SkipThrottle()
@Controller('webhooks')
export class CashfreeWebhookController {
  private readonly logger = new Logger(CashfreeWebhookController.name);

  constructor(
    private readonly plans: PlansService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('cashfree')
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-webhook-timestamp') timestamp: string | undefined,
    @Headers('x-webhook-signature') signature: string | undefined,
  ): Promise<{ ok: true }> {
    const secret = this.env.CASHFREE_CLIENT_SECRET;
    if (
      !secret ||
      !req.rawBody ||
      !verifyCashfreeSignature(req.rawBody, timestamp, signature, secret)
    ) {
      this.logger.warn(
        `Rejected a Cashfree webhook: ${rejection(req.rawBody, timestamp, signature, secret)}`,
      );
      throw new ForbiddenException('Invalid webhook signature');
    }
    const type = (req.body as { type?: unknown } | null)?.type;
    const id = subscriptionIdOf(req.body);
    this.logger.log(`Cashfree webhook ${String(type)} for ${id ?? 'no subscription id'}`);
    // Events without a subscription are acknowledged and ignored.
    if (id) await this.plans.onWebhook(id);
    return { ok: true };
  }
}

/** Why a webhook was refused, for the log. Never includes the secret or the signature. */
function rejection(
  rawBody: Buffer | undefined,
  timestamp: string | undefined,
  signature: string | undefined,
  secret: string | undefined,
): string {
  if (!secret) return 'CASHFREE_CLIENT_SECRET is not set';
  if (!rawBody) return 'no raw body';
  if (!timestamp || !signature) {
    return `missing ${[!timestamp && 'x-webhook-timestamp', !signature && 'x-webhook-signature'].filter(Boolean).join(' and ')}`;
  }
  // Cashfree documents two signing forms; say whether the other one matches, to settle which.
  const dotted = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('base64');
  return dotted === signature
    ? 'signature matches the "timestamp.body" form, not "timestamp+body"'
    : `signature does not match (${rawBody.length} bytes)`;
}

/** Where Cashfree's subscription webhooks carry our subscription_id, by event and version. */
function subscriptionIdOf(body: unknown): string | null {
  const data = (body as { data?: Record<string, unknown> } | null)?.data;
  const nested = (o: unknown) =>
    (o as { subscription_details?: { subscription_id?: unknown } } | undefined)
      ?.subscription_details?.subscription_id;
  const id = nested(data) ?? data?.subscription_id ?? nested(data?.subscription_status_webhook);
  return typeof id === 'string' ? id : null;
}

@Global()
@Module({
  controllers: [PlansController, CashfreeWebhookController],
  providers: [
    {
      provide: CASHFREE,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.CASHFREE_CLIENT_ID && env.CASHFREE_CLIENT_SECRET
          ? new CashfreeClient(env.CASHFREE_ENV, env.CASHFREE_CLIENT_ID, env.CASHFREE_CLIENT_SECRET)
          : null,
    },
    PlansService,
  ],
  exports: [PlansService],
})
export class PlansModule {}
