import { describe, expect, it } from 'vitest';
import { loginSchema, registerSchema, resetPasswordSchema, verifyEmailSchema } from './auth';

const valid = {
  fullName: 'Asha Patel',
  email: '  Asha@Example.COM ',
  password: 'secret123',
  businessName: 'Asha Tuition Centre',
  businessCategory: 'education',
};

describe('registerSchema', () => {
  it('normalises email and accepts a valid payload', () => {
    const r = registerSchema.parse(valid);
    expect(r.email).toBe('asha@example.com');
    expect(r.phone).toBeUndefined();
  });

  it('strips spaces from an optional phone', () => {
    expect(registerSchema.parse({ ...valid, phone: '+91 98765 43210' }).phone).toBe(
      '+919876543210',
    );
  });

  it('treats empty phone as absent', () => {
    expect(registerSchema.parse({ ...valid, phone: '' }).phone).toBeUndefined();
  });

  it.each([
    ['short', 'abc1'],
    ['no digit', 'abcdefgh'],
    ['no letter', '12345678'],
  ])('rejects weak password (%s)', (_label, password) => {
    expect(registerSchema.safeParse({ ...valid, password }).success).toBe(false);
  });

  it('rejects unknown business category', () => {
    expect(registerSchema.safeParse({ ...valid, businessCategory: 'casino' }).success).toBe(false);
  });

  it('rejects invalid phone with a specific message', () => {
    const r = registerSchema.safeParse({ ...valid, phone: '12ab' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('Enter a valid phone number');
  });
});

describe('loginSchema', () => {
  it('requires a password', () => {
    expect(loginSchema.safeParse({ email: 'a@b.co', password: '' }).success).toBe(false);
  });
});

describe('resetPasswordSchema', () => {
  it('rejects short tokens', () => {
    expect(resetPasswordSchema.safeParse({ token: 'x', password: 'secret123' }).success).toBe(
      false,
    );
  });
});

describe('verifyEmailSchema', () => {
  it('accepts a full-length token and rejects short or missing ones', () => {
    expect(verifyEmailSchema.safeParse({ token: 'a'.repeat(43) }).success).toBe(true);
    expect(verifyEmailSchema.safeParse({ token: 'short' }).success).toBe(false);
    expect(verifyEmailSchema.safeParse({}).success).toBe(false);
  });
});
