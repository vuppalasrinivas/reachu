import { z } from 'zod';
import { TEMPLATE_CATEGORIES, TEMPLATE_STATUSES } from '../enums';
import { placeholderNames } from '../templates';

const metaId = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{5,25}$/, { error: `${label} is the number shown in Meta (digits only)` });

/** An optional field where a blank form input means "not given". */
const optionalField = <T extends z.ZodType<string | undefined, string | undefined>>(schema: T) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined)
    .pipe(schema);

/**
 * Connect with ids and a token copied from Meta (test numbers, system-user tokens). appId and
 * appSecret are given when the token comes from the business's own Meta app: Reachu then takes
 * that app's webhooks, signed with its secret. Both or neither.
 */
export const manualConnectSchema = z
  .object({
    wabaId: metaId('WhatsApp Business Account ID'),
    phoneNumberId: metaId('Phone number ID'),
    accessToken: z
      .string()
      .trim()
      .min(20, { error: 'Paste the full access token' })
      .max(4096)
      .regex(/^\S+$/, { error: 'The token cannot contain spaces' }),
    appId: optionalField(metaId('App ID').optional()),
    appSecret: optionalField(
      z
        .string()
        .regex(/^[a-f0-9]{32}$/i, {
          error: 'The App secret is 32 letters and digits (App settings → Basic)',
        })
        .optional(),
    ),
  })
  .superRefine((v, ctx) => {
    if (v.appId && !v.appSecret)
      ctx.addIssue({ code: 'custom', path: ['appSecret'], message: 'Enter the App secret too' });
    if (v.appSecret && !v.appId)
      ctx.addIssue({ code: 'custom', path: ['appId'], message: 'Enter the App ID too' });
  });
export type ManualConnectInput = z.infer<typeof manualConnectSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined);

/**
 * A template added by hand, for accounts whose templates WhatsApp won't list. It must match a
 * template that exists in Meta exactly (name and language), or WhatsApp rejects the send.
 * Text only: header, body and footer, as Meta's sample templates are.
 */
export const manualTemplateSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,512}$/, { error: 'Use the exact name from Meta: lowercase, digits, _' }),
  language: z
    .string()
    .trim()
    .regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, { error: 'Use the language code from Meta, e.g. en_US' }),
  category: z.enum(['marketing', 'utility']),
  headerText: optionalText(60),
  bodyText: z.string().trim().min(1, { error: 'Enter the body text' }).max(1024),
  footerText: optionalText(60),
});
export type ManualTemplateInput = z.infer<typeof manualTemplateSchema>;

export const TEMPLATE_HEADER_FORMATS = ['none', 'text', 'image', 'video', 'document'] as const;
export const TEMPLATE_BUTTON_TYPES = ['quick_reply', 'url', 'phone_number'] as const;

const templateName = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,512}$/, { error: 'Use lowercase letters, digits and _ only' });
const templateLanguage = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, { error: 'Use a language code such as en or en_US' });

const ONE_VAR_AT_END = /\{\{\s*1\s*\}\}$/;

function isHttpsUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && Boolean(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/**
 * A new template written in the app and sent to Meta for review. Variables are numbered
 * ({{1}}, {{2}}…) and each needs an example, which Meta's reviewers read. Media headers also
 * need a sample file, sent alongside this as `headerSample`.
 */
export const createTemplateSchema = z
  .object({
    accountId: z.uuid({ error: 'Choose a WhatsApp number' }),
    name: templateName,
    language: templateLanguage,
    category: z.enum(['marketing', 'utility']),
    headerFormat: z.enum(TEMPLATE_HEADER_FORMATS),
    headerText: optionalText(60),
    headerExample: optionalText(200),
    bodyText: z
      .string()
      .trim()
      .min(1, { error: 'Enter the message text' })
      .max(1024, { error: 'Keep the message to 1024 characters' }),
    bodyExamples: z.array(z.string().trim().max(200)).max(50).default([]),
    footerText: optionalText(60),
    buttons: z
      .array(
        z.object({
          type: z.enum(TEMPLATE_BUTTON_TYPES),
          text: z
            .string()
            .trim()
            .min(1, { error: 'Enter the button text' })
            .max(25, { error: 'Keep button text to 25 characters' }),
          url: optionalText(2000),
          urlExample: optionalText(2000),
          phoneNumber: optionalText(20),
        }),
      )
      .max(10, { error: 'Add at most 10 buttons' })
      .default([]),
  })
  .superRefine((v, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });

    if (v.headerFormat === 'text') {
      const names = placeholderNames(v.headerText);
      if (!v.headerText) issue(['headerText'], 'Enter the header text');
      else if (names.length > 1 || (names[0] !== undefined && names[0] !== '1')) {
        issue(['headerText'], 'The header can have one variable, written {{1}}');
      } else if (names.length === 1 && !v.headerExample) {
        issue(['headerExample'], 'Give an example for {{1}}');
      }
    }

    const names = placeholderNames(v.bodyText);
    if (names.some((n) => !/^\d+$/.test(n))) {
      issue(['bodyText'], 'Use numbered variables: {{1}}, {{2}}…');
    } else {
      const nums = names.map(Number).sort((a, b) => a - b);
      if (nums.some((n, i) => n !== i + 1)) {
        issue(['bodyText'], 'Number the variables in order, starting at {{1}}');
      } else if (/^\{\{\s*\d+\s*\}\}|\{\{\s*\d+\s*\}\}$/.test(v.bodyText)) {
        issue(['bodyText'], 'WhatsApp does not allow a variable at the very start or end');
      } else {
        for (const n of nums) {
          if (!v.bodyExamples[n - 1])
            issue(['bodyExamples', n - 1], `Give an example for {{${n}}}`);
        }
      }
    }

    if (placeholderNames(v.footerText).length) {
      issue(['footerText'], 'The footer cannot have variables');
    }

    v.buttons.forEach((b, i) => {
      if (b.type === 'url') {
        const url = b.url ?? '';
        const base = url.replace(ONE_VAR_AT_END, '');
        if (!url || !isHttpsUrl(base) || placeholderNames(base).length) {
          issue(
            ['buttons', i, 'url'],
            url.includes('{{')
              ? 'A link can have one variable, {{1}}, at the very end'
              : 'Enter a link starting with https://',
          );
        } else if (base !== url && !(b.urlExample && isHttpsUrl(b.urlExample))) {
          issue(['buttons', i, 'urlExample'], 'Give a full example link, starting with https://');
        }
      } else if (b.type === 'phone_number') {
        if (!/^\+[1-9]\d{7,14}$/.test(b.phoneNumber ?? '')) {
          issue(
            ['buttons', i, 'phoneNumber'],
            'Enter the number with country code, e.g. +919876543210',
          );
        }
      }
    });
    if (v.buttons.filter((b) => b.type === 'url').length > 2) {
      issue(['buttons'], 'Add at most 2 website buttons');
    }
    if (v.buttons.filter((b) => b.type === 'phone_number').length > 1) {
      issue(['buttons'], 'Add at most 1 phone button');
    }
  });
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;

/**
 * Parses the "Base URL" Wati shows (e.g. https://live-mt-server.wati.io/10313264) into the API
 * host and workspace id. Only https hosts under wati.io are accepted: the server sends the API key
 * to this address, so it must never point anywhere else.
 */
export function parseWatiBaseUrl(input: string): { host: string; tenantId: string } | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const hostOk = url.hostname === 'wati.io' || url.hostname.endsWith('.wati.io');
  const tenant = url.pathname.replace(/\/+$/, '').match(/^\/(\d{3,20})$/);
  if (
    url.protocol !== 'https:' ||
    !hostOk ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    !tenant
  ) {
    return null;
  }
  return { host: url.origin, tenantId: tenant[1]! };
}

/** Connect a Wati workspace with the Base URL and API key from Wati → Developers. */
export const watiConnectSchema = z.object({
  baseUrl: z
    .string()
    .trim()
    .refine((v) => parseWatiBaseUrl(v) !== null, {
      error: 'Paste the Base URL from Wati, e.g. https://live-mt-server.wati.io/1234567',
    }),
  apiKey: z
    .string()
    .trim()
    .transform((v) => v.replace(/^Bearer\s+/i, ''))
    .pipe(
      z
        .string()
        .min(20, { error: 'Paste the full API key' })
        .max(4096)
        .regex(/^\S+$/, { error: 'The key cannot contain spaces' }),
    ),
});
export type WatiConnectInput = z.infer<typeof watiConnectSchema>;

/** Result of the Embedded Signup popup: the code is exchanged for a token on the server. */
export const embeddedSignupSchema = z.object({
  code: z.string().trim().min(10).max(2048),
  wabaId: metaId('WhatsApp Business Account ID'),
  phoneNumberId: metaId('Phone number ID'),
});
export type EmbeddedSignupInput = z.infer<typeof embeddedSignupSchema>;

/** Templates to delete: in Meta for synced ones; only here for hand-added ones and those of Wati or disconnected numbers. */
export const deleteTemplatesSchema = z.object({
  ids: z
    .array(z.uuid())
    .min(1, { error: 'Choose at least one template' })
    .max(100, { error: 'Delete at most 100 templates at a time' }),
});
export type DeleteTemplatesInput = z.infer<typeof deleteTemplatesSchema>;

export const listTemplatesQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(TEMPLATE_STATUSES).optional(),
  category: z.enum(TEMPLATE_CATEGORIES).optional(),
  accountId: z.uuid().optional(),
});
export type ListTemplatesQuery = z.infer<typeof listTemplatesQuerySchema>;
