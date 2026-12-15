import { describe, expect, it } from 'vitest';
import { gstRateBpsFor, phoneCountry, taxOn, templateCategoryOf } from './billing';
import { billingPeriodQuerySchema } from './schemas/billing';

describe('billing helpers', () => {
  it('applies GST only to businesses in India', () => {
    expect(gstRateBpsFor('IN')).toBe(1800);
    expect(gstRateBpsFor('in')).toBe(1800);
    expect(gstRateBpsFor('AE')).toBeNull();
    expect(taxOn(100, 1800)).toBe(18);
  });

  it('reads the recipient country from the number', () => {
    expect(phoneCountry('+919876543210')).toBe('IN');
    expect(phoneCountry('+971501234567')).toBe('AE');
    expect(phoneCountry('+1')).toBeNull();
  });

  it('maps Meta pricing categories to template categories', () => {
    expect(templateCategoryOf('MARKETING')).toBe('marketing');
    expect(templateCategoryOf('utility')).toBe('utility');
    expect(templateCategoryOf('authentication_international')).toBeNull();
    expect(templateCategoryOf('service')).toBeNull();
    expect(templateCategoryOf(undefined)).toBeNull();
  });

  it('accepts only the offered periods', () => {
    expect(billingPeriodQuerySchema.parse({})).toEqual({ months: 6 });
    expect(billingPeriodQuerySchema.parse({ months: '12' })).toEqual({ months: 12 });
    expect(billingPeriodQuerySchema.safeParse({ months: '5' }).success).toBe(false);
  });
});
