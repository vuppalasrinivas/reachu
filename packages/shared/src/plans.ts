/**
 * Reachu's own subscription plans (not Meta's message charges, which Meta bills directly).
 * Prices and limits live here only: the website, the app and the API all read them.
 * Paid plans are sent to Cashfree with each new subscription, so changing a price here
 * applies to new subscriptions only.
 */

export const PLAN_IDS = ['starter', 'growth', 'business'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export const PAID_PLAN_IDS = ['growth', 'business'] as const;
export type PaidPlanId = (typeof PAID_PLAN_IDS)[number];

export interface PlanLimits {
  /** Connected WhatsApp numbers, not counting simulated (demo) numbers. */
  whatsappNumbers: number;
  contacts: number;
}

export interface PlanInfo {
  name: string;
  /** Monthly price in whole rupees; 0 for the free plan. */
  monthlyPriceInr: number;
  limits: PlanLimits;
}

export const PLANS: Record<PlanId, PlanInfo> = {
  starter: { name: 'Starter', monthlyPriceInr: 0, limits: { whatsappNumbers: 1, contacts: 500 } },
  growth: {
    name: 'Growth',
    monthlyPriceInr: 999,
    limits: { whatsappNumbers: 1, contacts: 10_000 },
  },
  business: {
    name: 'Business',
    monthlyPriceInr: 2999,
    limits: { whatsappNumbers: 5, contacts: 50_000 },
  },
};

/** Cashfree's subscription states, lower-cased. */
export const SUBSCRIPTION_STATUSES = [
  'initialized',
  'bank_approval_pending',
  'active',
  'on_hold',
  'paused',
  'customer_paused',
  'cancelled',
  'customer_cancelled',
  'completed',
  'expired',
  'link_expired',
  'card_expired',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/**
 * States in which the paid plan applies: mandate active, or authorised and waiting for the
 * bank to approve an eNACH mandate.
 */
export const PAID_SUBSCRIPTION_STATES: readonly SubscriptionStatus[] = [
  'active',
  'bank_approval_pending',
];
/** Cancelled by the owner here or by the customer from their bank or UPI app. */
export const CANCELLED_SUBSCRIPTION_STATES: readonly SubscriptionStatus[] = [
  'cancelled',
  'customer_cancelled',
];
/** States in which a subscription can never be charged again: a new one is needed. */
export const ENDED_SUBSCRIPTION_STATES: readonly SubscriptionStatus[] = [
  ...CANCELLED_SUBSCRIPTION_STATES,
  'completed',
  'expired',
  'link_expired',
  'card_expired',
];

export interface SubscriptionState {
  plan: PaidPlanId;
  status: SubscriptionStatus;
  currentPeriodEnd: Date | string | null;
}

/**
 * The plan whose limits apply now: the paid plan while its mandate is active, and after a
 * cancellation until the end of the period already paid for. Otherwise Starter.
 */
export function effectivePlan(
  subscription: SubscriptionState | null,
  now: Date = new Date(),
): PlanId {
  if (!subscription) return 'starter';
  if (PAID_SUBSCRIPTION_STATES.includes(subscription.status)) return subscription.plan;
  const paidUntil = subscription.currentPeriodEnd ? new Date(subscription.currentPeriodEnd) : null;
  if (CANCELLED_SUBSCRIPTION_STATES.includes(subscription.status) && paidUntil && paidUntil > now) {
    return subscription.plan;
  }
  return 'starter';
}

export function formatPlanPrice(plan: PlanId): string {
  const price = PLANS[plan].monthlyPriceInr;
  return price === 0 ? 'Free' : `₹${price.toLocaleString('en-IN')}`;
}

export interface SubscriptionDto {
  plan: PaidPlanId;
  status: SubscriptionStatus;
  /** End of the paid period: the next charge, or when a cancelled plan stops. */
  currentPeriodEnd: string | null;
}

export type PaymentsMode = 'sandbox' | 'production';

export interface PlanOverviewDto {
  plan: PlanId;
  limits: PlanLimits;
  usage: PlanLimits;
  subscription: SubscriptionDto | null;
  /** Cashfree environment for checkout; NULL until Cashfree is configured (no upgrades). */
  paymentsMode: PaymentsMode | null;
}

/** What the browser needs to open Cashfree's checkout. */
export interface CheckoutSessionDto {
  sessionId: string;
  mode: PaymentsMode;
}

export const PLAN_LIMIT_LABELS: Record<keyof PlanLimits, string> = {
  whatsappNumbers: 'WhatsApp numbers',
  contacts: 'Contacts',
};

const LIMIT_NOUNS: Record<keyof PlanLimits, [one: string, many: string]> = {
  whatsappNumbers: ['WhatsApp number', 'WhatsApp numbers'],
  contacts: ['contact', 'contacts'],
};

/** "1 WhatsApp number", "10,000 contacts". */
export function formatLimit(kind: keyof PlanLimits, n: number): string {
  return `${n.toLocaleString('en-IN')} ${LIMIT_NOUNS[kind][n === 1 ? 0 : 1]}`;
}
