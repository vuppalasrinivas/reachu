import { z } from 'zod';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Enter a valid email address' }).max(254));

export const passwordSchema = z
  .string()
  .min(8, { error: 'Password must be at least 8 characters' })
  .max(128, { error: 'Password must be at most 128 characters' })
  .regex(/[A-Za-z]/, { error: 'Password must contain a letter' })
  .regex(/\d/, { error: 'Password must contain a number' });

/**
 * Loose phone check for profile fields: optional leading +, 8–15 digits after stripping
 * spaces/dashes; blank allowed. Strict E.164 normalisation for contacts arrives in Phase 2
 * with libphonenumber.
 */
export const phoneOrBlankSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^(\+?\d{8,15})?$/, { error: 'Enter a valid phone number' }));

/** Optional phone where blank means "not provided". */
export const optionalPhoneSchema = phoneOrBlankSchema.transform((v) => v || undefined).optional();

export const emailOrBlankSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => v === '' || z.email().safeParse(v).success, {
    error: 'Enter a valid email address',
  });

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
