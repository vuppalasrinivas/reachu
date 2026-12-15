import { z } from 'zod';
import { CAMPAIGN_STATUSES, CONTACT_VARIABLE_FIELDS, RECIPIENT_STATUSES } from '../enums';

/** Keys as produced by `extractVariables`: header.1, body.first_name, button.0.1. */
const variableKey = z.string().regex(/^(header|body|button\.\d{1,2})\.[A-Za-z0-9_]{1,60}$/);

export const variableSourceSchema = z.discriminatedUnion('source', [
  z
    .object({
      source: z.literal('field'),
      field: z.enum(CONTACT_VARIABLE_FIELDS),
      /** Custom field key when `field` is "attribute". */
      attribute: z
        .string()
        .regex(/^[a-z][a-z0-9_]{0,39}$/, { error: 'Pick a custom field' })
        .optional(),
      /** Used when the contact has no value, so a message never goes out with a blank. */
      fallback: z
        .string()
        .trim()
        .min(1, { error: 'Enter a fallback for contacts without this detail' })
        .max(200),
    })
    .refine((v) => v.field !== 'attribute' || Boolean(v.attribute), {
      path: ['attribute'],
      error: 'Pick a custom field',
    }),
  z.object({
    source: z.literal('text'),
    value: z.string().trim().min(1, { error: 'Enter the text to use' }).max(1000),
  }),
]);
export type VariableSource = z.infer<typeof variableSourceSchema>;

export const variableMappingSchema = z
  .record(variableKey, variableSourceSchema)
  .refine((m) => Object.keys(m).length <= 50, { error: 'Too many variables' });
export type VariableMapping = z.infer<typeof variableMappingSchema>;

/** Everyone in the business, or the members of some groups. Fixed when the campaign starts. */
export const audienceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('all') }),
  z.object({
    type: z.literal('groups'),
    groupIds: z
      .array(z.uuid())
      .min(1, { error: 'Choose at least one group' })
      .max(20, { error: 'Choose at most 20 groups' }),
  }),
]);
export type CampaignAudience = z.infer<typeof audienceSchema>;

/** Public https link WhatsApp downloads the header image, video or document from. */
export const headerMediaUrlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine(
    (v) => {
      try {
        return new URL(v).protocol === 'https:';
      } catch {
        return false;
      }
    },
    { error: 'Enter a public https:// link to the file' },
  );

export const createCampaignSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: 'Give the campaign a name' })
    .max(100, { error: 'At most 100 characters' }),
  templateId: z.uuid({ error: 'Choose a template' }),
  audience: audienceSchema,
  variableMapping: variableMappingSchema.default({}),
  headerMediaUrl: headerMediaUrlSchema.nullable().optional(),
});
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

/** No defaults: a field left out of a PATCH stays as it is. */
export const updateCampaignSchema = createCampaignSchema
  .extend({ variableMapping: variableMappingSchema })
  .partial();
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;

/** Sending costs money and cannot be undone, so the client must confirm explicitly. */
export const startCampaignSchema = z.object({
  confirm: z.literal(true, { error: 'Confirm that you want to send this campaign' }),
});

export const scheduleCampaignSchema = z.object({
  scheduledAt: z.iso
    .datetime({ offset: true, error: 'Choose a date and time' })
    .transform((v) => new Date(v)),
});
export type ScheduleCampaignInput = z.infer<typeof scheduleCampaignSchema>;

export const listCampaignsQuerySchema = z.object({
  status: z.enum(CAMPAIGN_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListCampaignsQuery = z.infer<typeof listCampaignsQuerySchema>;

export const listRecipientsQuerySchema = z.object({
  status: z.enum(RECIPIENT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListRecipientsQuery = z.infer<typeof listRecipientsQuerySchema>;
