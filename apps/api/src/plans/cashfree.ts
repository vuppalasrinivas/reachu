import { BadGatewayException, Logger } from '@nestjs/common';
import type { PaymentsMode } from '@wa/shared';
import { createHmac, timingSafeEqual } from 'node:crypto';

const BASE: Record<PaymentsMode, string> = {
  sandbox: 'https://sandbox.cashfree.com/pg',
  production: 'https://api.cashfree.com/pg',
};
/** Pinned so request and webhook shapes do not change under us. */
const API_VERSION = '2025-01-01';
const YEAR_MS = 365 * 24 * 3600 * 1000;

/** The fields of Cashfree's subscription entity that Reachu uses. */
export interface CashfreeSubscription {
  subscription_id: string;
  subscription_status: string;
  /** Present on create: opens the authorisation checkout in the browser. */
  subscription_session_id?: string | null;
  /** The next charge; NULL when none is scheduled. */
  next_schedule_date?: string | null;
}

/** One payment on a subscription: the ₹1 authorisation (AUTH) or a monthly charge (CHARGE). */
export interface CashfreePayment {
  payment_type: string;
  payment_status: string;
}

export interface NewSubscription {
  subscriptionId: string;
  planName: string;
  /** Whole rupees, charged every month. */
  monthlyAmount: number;
  customer: { name: string; email: string; phone: string };
  returnUrl: string;
  tags: Record<string, string>;
}

/**
 * True when `signature` is the Base64 HMAC-SHA256 of timestamp + raw body, keyed with the
 * client secret, as Cashfree signs webhooks.
 */
export function verifyCashfreeSignature(
  rawBody: Buffer,
  timestamp: string | undefined,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !timestamp) return false;
  const expected = createHmac('sha256', secret).update(timestamp).update(rawBody).digest();
  const given = Buffer.from(signature, 'base64');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export class CashfreeClient {
  private readonly logger = new Logger(CashfreeClient.name);

  constructor(
    readonly mode: PaymentsMode,
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** A monthly subscription, charged automatically by Cashfree from the day after sign-up. */
  createSubscription(s: NewSubscription): Promise<CashfreeSubscription> {
    const now = Date.now();
    return this.call('POST', '/subscriptions', {
      subscription_id: s.subscriptionId,
      customer_details: {
        customer_name: s.customer.name,
        customer_email: s.customer.email,
        customer_phone: s.customer.phone,
      },
      plan_details: {
        plan_name: s.planName,
        plan_type: 'PERIODIC',
        plan_currency: 'INR',
        plan_amount: s.monthlyAmount,
        plan_max_amount: s.monthlyAmount,
        plan_intervals: 1,
        plan_interval_type: 'MONTH',
      },
      // ₹1 to authorise a UPI or card mandate, refunded; eNACH authorises at ₹0.
      authorization_details: { authorization_amount: 1, authorization_amount_refund: true },
      subscription_meta: { return_url: s.returnUrl },
      subscription_first_charge_time: new Date(now + 24 * 3600 * 1000).toISOString(),
      subscription_expiry_time: new Date(now + 10 * YEAR_MS).toISOString(),
      subscription_tags: s.tags,
    });
  }

  getSubscription(id: string): Promise<CashfreeSubscription> {
    return this.call('GET', `/subscriptions/${encodeURIComponent(id)}`);
  }

  listPayments(id: string): Promise<CashfreePayment[]> {
    return this.call('GET', `/subscriptions/${encodeURIComponent(id)}/payments`);
  }

  /** Stops all future charges straight away. */
  cancelSubscription(id: string): Promise<CashfreeSubscription> {
    return this.call('POST', `/subscriptions/${encodeURIComponent(id)}/manage`, {
      subscription_id: id,
      action: 'CANCEL',
    });
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${BASE[this.mode]}${path}`, {
        method,
        headers: {
          'x-api-version': API_VERSION,
          'x-client-id': this.clientId,
          'x-client-secret': this.clientSecret,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      this.logger.error(`Cashfree ${method} ${path} failed: ${(err as Error).message}`);
      throw new BadGatewayException('Could not reach Cashfree. Try again in a minute.');
    }
    const json = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
    if (!res.ok || !json) {
      const reason = json?.message ?? `HTTP ${res.status}`;
      this.logger.error(`Cashfree ${method} ${path} refused: ${reason}`);
      throw new BadGatewayException(`Cashfree refused the request: ${reason}`);
    }
    return json;
  }
}
