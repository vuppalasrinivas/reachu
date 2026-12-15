import { describe, expect, it } from 'vitest';
import { formatPhone, normalizePhone } from './phone';

describe('normalizePhone (default IN)', () => {
  it.each([
    ['9876543210', '10-digit mobile'],
    ['09876543210', '0-prefixed'],
    ['+91 98765 43210', '+91 with spaces'],
    ['919876543210', '91 without plus'],
    ['0091 9876543210', '00 international prefix'],
    ['91-98765-43210', 'dashes'],
    ['9.87654321E9', 'Excel scientific notation'],
    [9876543210, 'numeric cell'],
  ])('%s (%s) → +919876543210', (input, _label) => {
    expect(normalizePhone(input)).toEqual({ ok: true, e164: '+919876543210', country: 'IN' });
  });

  it.each([
    ['+44 7911 123456', '+447911123456'],
    ['+1 415 555 2671', '+14155552671'],
    ['+971 50 123 4567', '+971501234567'],
  ])('keeps international numbers: %s', (input, e164) => {
    const r = normalizePhone(input);
    expect(r.ok && r.e164).toBe(e164);
  });

  it('reads numbers without a code in the given default country', () => {
    const r = normalizePhone('050 123 4567', 'AE');
    expect(r.ok && r.e164).toBe('+971501234567');
  });

  it.each([
    ['', 'Phone number is missing'],
    [null, 'Phone number is missing'],
    ['98765 4321', 'Not a valid mobile number'],
    ['022 2456 7890', 'Not a valid mobile number'], // Mumbai landline
    ['1800 123 4567', 'Not a valid mobile number'], // toll free
    ['abc', 'Not a valid mobile number'],
    ['+9198765432101', 'Not a valid mobile number'],
  ])('rejects %j: %s', (input, reason) => {
    expect(normalizePhone(input)).toEqual({ ok: false, reason });
  });
});

describe('formatPhone', () => {
  it('formats for display', () => {
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
  });
});
