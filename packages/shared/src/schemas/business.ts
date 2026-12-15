import { z } from 'zod';
import { BUSINESS_CATEGORIES } from '../enums';
import { emailOrBlankSchema, isValidTimezone, phoneOrBlankSchema } from './common';

const blankToNull = (v: string) => (v === '' ? null : v);

/** Blank strings clear a field (stored as NULL); omitted fields are left unchanged. */
export const businessProfileSchema = z.object({
  name: z.string().trim().min(2, { error: 'Enter your business name' }).max(120),
  category: z.enum(BUSINESS_CATEGORIES, { error: 'Choose a business type' }),
  phone: phoneOrBlankSchema.transform(blankToNull),
  email: emailOrBlankSchema.transform(blankToNull),
  city: z.string().trim().max(80).transform(blankToNull),
  state: z.string().trim().max(80).transform(blankToNull),
  timezone: z.string().trim().refine(isValidTimezone, { error: 'Choose a valid timezone' }),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, { error: 'Enter a valid GSTIN' })
    .transform(blankToNull),
});
export type BusinessProfileFormValues = z.input<typeof businessProfileSchema>;

export const updateBusinessSchema = businessProfileSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { error: 'Provide at least one field to update' });
export type UpdateBusinessInput = z.output<typeof updateBusinessSchema>;
