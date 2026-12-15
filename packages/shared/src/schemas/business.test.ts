import { describe, expect, it } from 'vitest';
import { updateBusinessSchema } from './business';

describe('updateBusinessSchema', () => {
  it('rejects an empty update', () => {
    expect(updateBusinessSchema.safeParse({}).success).toBe(false);
  });

  it('accepts a valid GSTIN and upper-cases it', () => {
    expect(updateBusinessSchema.parse({ gstin: '27aapfu0939f1zv' }).gstin).toBe('27AAPFU0939F1ZV');
  });

  it('rejects an invalid GSTIN with a specific message', () => {
    const r = updateBusinessSchema.safeParse({ gstin: 'NOTAGSTIN' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('Enter a valid GSTIN');
  });

  it('turns blank optional fields into null so they can be cleared', () => {
    expect(updateBusinessSchema.parse({ city: '  ', phone: '', email: '', gstin: '' })).toEqual({
      city: null,
      phone: null,
      email: null,
      gstin: null,
    });
  });

  it('validates timezones', () => {
    expect(updateBusinessSchema.safeParse({ timezone: 'Asia/Kolkata' }).success).toBe(true);
    expect(updateBusinessSchema.safeParse({ timezone: 'Mars/Olympus' }).success).toBe(false);
  });

  it('gives a specific message for a bad phone', () => {
    const r = updateBusinessSchema.safeParse({ phone: '12ab' });
    expect(r.error?.issues[0]?.message).toBe('Enter a valid phone number');
  });
});
