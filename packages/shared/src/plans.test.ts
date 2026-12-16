import { describe, expect, it } from 'vitest';
import { effectivePlan, formatLimit, formatPlanPrice, type SubscriptionStatus } from './plans';
import { startSubscriptionSchema } from './schemas/plans';

describe('plans', () => {
  it('applies a paid plan while the mandate is active, and after cancelling until the paid period ends', () => {
    const now = new Date('2027-01-10T00:00:00Z');
    const sub = (status: SubscriptionStatus, currentPeriodEnd: string | null = null) => ({
      plan: 'growth' as const,
      status,
      currentPeriodEnd,
    });
    expect(effectivePlan(null, now)).toBe('starter');
    expect(effectivePlan(sub('active'), now)).toBe('growth');
    expect(effectivePlan(sub('bank_approval_pending'), now)).toBe('growth');
    expect(effectivePlan(sub('cancelled', '2027-01-20T00:00:00Z'), now)).toBe('growth');
    expect(effectivePlan(sub('customer_cancelled', '2027-01-20T00:00:00Z'), now)).toBe('growth');
    expect(effectivePlan(sub('cancelled', '2027-01-05T00:00:00Z'), now)).toBe('starter');
    for (const status of ['initialized', 'on_hold', 'paused', 'expired', 'link_expired'] as const) {
      expect(effectivePlan(sub(status, '2027-01-20T00:00:00Z'), now)).toBe('starter');
    }
  });

  it('writes limits with the right noun', () => {
    expect(formatLimit('whatsappNumbers', 1)).toBe('1 WhatsApp number');
    expect(formatLimit('whatsappNumbers', 5)).toBe('5 WhatsApp numbers');
    expect(formatLimit('contacts', 10_000)).toBe('10,000 contacts');
  });

  it('formats prices in rupees', () => {
    expect(formatPlanPrice('starter')).toBe('Free');
    expect(formatPlanPrice('business')).toBe('₹2,999');
  });

  it('only accepts paid plans for checkout', () => {
    expect(startSubscriptionSchema.safeParse({ plan: 'growth' }).success).toBe(true);
    expect(startSubscriptionSchema.safeParse({ plan: 'starter' }).success).toBe(false);
  });
});
