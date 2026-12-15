import { consentDeclarationSchema, emailOrBlankSchema } from '@wa/shared';
import { z } from 'zod';

const attributeRow = z.object({
  key: z
    .string()
    .trim()
    .regex(/^([a-z][a-z0-9_]{0,39})?$/, { error: 'Lowercase letters, numbers and _ only' }),
  value: z.string().max(500),
});

/** Form shape: attributes edited as rows, converted to a record on submit. */
export const contactDetailsFormSchema = z.object({
  phone: z.string().trim().min(1, { error: 'Enter a phone number' }).max(32),
  firstName: z.string().trim().max(80),
  lastName: z.string().trim().max(80),
  email: emailOrBlankSchema,
  attributes: z.array(attributeRow).max(30),
});
export type ContactDetailsForm = z.infer<typeof contactDetailsFormSchema>;

export const createContactFormSchema = contactDetailsFormSchema.extend({
  consent: consentDeclarationSchema,
  groupIds: z.array(z.string()),
});
export type CreateContactForm = z.input<typeof createContactFormSchema>;
