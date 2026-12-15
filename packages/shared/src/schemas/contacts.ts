import { z } from 'zod';
import {
  CONSENT_CATEGORIES,
  CONSENT_SOURCES,
  CONSENT_STATUSES,
  DUPLICATE_POLICIES,
  IMPORT_FIELDS,
} from '../enums';
import { emailOrBlankSchema } from './common';

const blankToNull = (v: string) => (v === '' ? null : v);
const nameField = z.string().trim().max(80).transform(blankToNull);

/** Custom fields: up to 30 short string values with snake_case keys. */
export const attributesSchema = z
  .record(
    z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, { error: 'Use lowercase letters, numbers and _' }),
    z.string().trim().max(500),
  )
  .refine((v) => Object.keys(v).length <= 30, { error: 'At most 30 custom fields' });

const CHOOSE_CATEGORY = 'Choose which messages they agreed to receive';

/** Distinct consent categories; checkboxes in the UI, so duplicates mean a malformed request. */
const consentCategoriesSchema = z
  .array(z.enum(CONSENT_CATEGORIES))
  .max(CONSENT_CATEGORIES.length)
  .refine((a) => new Set(a).size === a.length, { error: 'Each category can be chosen once' });

/**
 * Consent declaration. Opt-in needs the message categories, a source and an explicit
 * confirmation from the business: uploading or typing a number never implies consent.
 */
export const consentDeclarationSchema = z
  .object({
    status: z.enum(['opted_in', 'unknown']),
    categories: consentCategoriesSchema.optional(),
    source: z.enum(CONSENT_SOURCES).optional(),
    proof: z.string().trim().max(500).optional(),
    confirmed: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.status !== 'opted_in') return;
    if (!v.categories?.length) {
      ctx.addIssue({ code: 'custom', path: ['categories'], message: CHOOSE_CATEGORY });
    }
    if (!v.source) {
      ctx.addIssue({ code: 'custom', path: ['source'], message: 'Tell us how they agreed' });
    }
    if (v.confirmed !== true) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmed'],
        message: 'Confirm that these people agreed to receive WhatsApp messages from you',
      });
    }
  });
export type ConsentDeclaration = z.infer<typeof consentDeclarationSchema>;

export const createContactSchema = z.object({
  phone: z.string().trim().min(1, { error: 'Enter a phone number' }).max(32),
  defaultCountry: z.string().length(2).toUpperCase().default('IN'),
  firstName: nameField.optional(),
  lastName: nameField.optional(),
  email: emailOrBlankSchema.transform(blankToNull).optional(),
  attributes: attributesSchema.optional(),
  consent: consentDeclarationSchema,
  groupIds: z.array(z.uuid()).max(50).optional(),
});
export type CreateContactInput = z.infer<typeof createContactSchema>;

export const updateContactSchema = z
  .object({
    phone: z.string().trim().min(1).max(32),
    defaultCountry: z.string().length(2).toUpperCase(),
    firstName: nameField,
    lastName: nameField,
    email: emailOrBlankSchema.transform(blankToNull),
    attributes: attributesSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).some((k) => k !== 'defaultCountry'), {
    error: 'Provide at least one field to update',
  });
export type UpdateContactInput = z.infer<typeof updateContactSchema>;

/** Record a consent change after the fact (e.g. customer said yes at the counter, or asked to stop). */
export const recordConsentSchema = z
  .object({
    status: z.enum(['opted_in', 'opted_out']),
    categories: consentCategoriesSchema.refine((a) => a.length > 0, {
      error: 'Choose at least one type of message',
    }),
    source: z.enum(CONSENT_SOURCES),
    proof: z.string().trim().max(500).optional(),
    confirmed: z.boolean().optional(),
  })
  .refine((v) => v.status !== 'opted_in' || v.confirmed === true, {
    path: ['confirmed'],
    error: 'Confirm that this person agreed to receive WhatsApp messages from you',
  });
export type RecordConsentInput = z.infer<typeof recordConsentSchema>;

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const contactFiltersSchema = z.object({
  q: z.string().trim().max(100).optional(),
  marketingConsent: z.enum(CONSENT_STATUSES).optional(),
  utilityConsent: z.enum(CONSENT_STATUSES).optional(),
  groupId: z.uuid().optional(),
});
export type ContactFilters = z.infer<typeof contactFiltersSchema>;

export const listContactsQuerySchema = paginationSchema.extend(contactFiltersSchema.shape);
export type ListContactsQuery = z.infer<typeof listContactsQuerySchema>;

export const contactGroupSchema = z.object({
  name: z.string().trim().min(1, { error: 'Enter a group name' }).max(80),
  description: z.string().trim().max(300).transform(blankToNull).optional(),
});
export type ContactGroupInput = z.infer<typeof contactGroupSchema>;

export const updateContactGroupSchema = contactGroupSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { error: 'Provide at least one field to update' });

export const groupMembersSchema = z.object({
  contactIds: z.array(z.uuid()).min(1, { error: 'Select at least one contact' }).max(1000),
});
export type GroupMembersInput = z.infer<typeof groupMembersSchema>;

export const addSuppressionSchema = z.object({
  phone: z.string().trim().min(1, { error: 'Enter a phone number' }).max(32),
  defaultCountry: z.string().length(2).toUpperCase().default('IN'),
  note: z.string().trim().max(300).optional(),
});
export type AddSuppressionInput = z.infer<typeof addSuppressionSchema>;

export const listSuppressionQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
});

export const commitImportSchema = z
  .object({
    /** One entry per file column, in header order. */
    columnMapping: z.array(z.enum(IMPORT_FIELDS)).min(1).max(50),
    defaultCountry: z.string().length(2).toUpperCase().default('IN'),
    consent: consentDeclarationSchema,
    groupId: z.uuid().optional(),
    duplicatePolicy: z.enum(DUPLICATE_POLICIES).default('skip'),
  })
  .superRefine((v, ctx) => {
    const count = (f: string) => v.columnMapping.filter((m) => m === f).length;
    if (count('phone') !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['columnMapping'],
        message: 'Choose exactly one phone number column',
      });
    }
    for (const f of ['firstName', 'lastName', 'email'] as const) {
      if (count(f) > 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['columnMapping'],
          message: `Only one column can be mapped to ${f}`,
        });
      }
    }
  });
export type CommitImportInput = z.infer<typeof commitImportSchema>;
