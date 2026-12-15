import { z } from 'zod';
import { parseEncryptionKey } from './crypto';

const optional = z
  .string()
  .trim()
  .optional()
  .transform((v) => v || undefined);

/** Env vars shared by the API and the worker. Spread into each app's env schema. */
export const whatsappEnvShape = {
  WHATSAPP_PROVIDER: z.enum(['mock', 'meta']).default('mock'),
  WHATSAPP_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/, 'e.g. v26.0')
    .default('v26.0'),
  WHATSAPP_APP_ID: optional,
  WHATSAPP_APP_SECRET: optional,
  WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID: optional,
  /** Any long random string; entered in Meta's webhook settings to prove the callback is ours. */
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: optional.pipe(
    z.string().min(16, 'use at least 16 random characters').optional(),
  ),
  /** 32 random bytes, base64 (openssl rand -base64 32). Encrypts WhatsApp tokens at rest. */
  ENCRYPTION_KEY: z.string().refine(
    (v) => {
      try {
        parseEncryptionKey(v);
        return true;
      } catch {
        return false;
      }
    },
    { message: 'must be 32 bytes, base64-encoded (openssl rand -base64 32)' },
  ),
};

type WhatsAppEnv = {
  NODE_ENV: string;
  WHATSAPP_PROVIDER: 'mock' | 'meta';
  WHATSAPP_APP_ID?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_WEBHOOK_VERIFY_TOKEN?: string;
};

/** Cross-field rules; call from the app schema's superRefine. */
export function refineWhatsAppEnv(env: WhatsAppEnv, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV === 'production' && env.WHATSAPP_PROVIDER === 'mock') {
    ctx.addIssue({
      code: 'custom',
      path: ['WHATSAPP_PROVIDER'],
      message: 'the mock provider simulates WhatsApp and is not allowed in production; set meta',
    });
  }
  // Without webhooks there are no delivery receipts and STOP replies are not honoured.
  if (env.NODE_ENV === 'production' && env.WHATSAPP_PROVIDER === 'meta') {
    for (const key of ['WHATSAPP_APP_SECRET', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN'] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'required in production: webhooks deliver receipts and STOP replies',
        });
      }
    }
  }
  if (Boolean(env.WHATSAPP_APP_ID) !== Boolean(env.WHATSAPP_APP_SECRET)) {
    ctx.addIssue({
      code: 'custom',
      path: ['WHATSAPP_APP_SECRET'],
      message: 'set WHATSAPP_APP_ID and WHATSAPP_APP_SECRET together',
    });
  }
}
