import { refineWhatsAppEnv, whatsappEnvShape } from '@wa/whatsapp';
import { z } from 'zod';

/** Unset or empty (Docker Compose passes unset values as "") both mean not set. */
const optional = z
  .string()
  .trim()
  .optional()
  .transform((v) => v || undefined);

const booleanString = z.enum(['true', 'false']).transform((v) => v === 'true');

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(30),
    EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().positive().default(48),
    /** Public URL of the web app: used for CORS and links in emails. */
    WEB_APP_URL: z.url(),
    COOKIE_SECURE: booleanString.optional(),
    /** Number of reverse-proxy hops in front of the API (Next.js rewrite / load balancer). */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
    ...whatsappEnvShape,
    /** Cashfree subscriptions. Both keys, or neither (paid plans then unavailable). */
    CASHFREE_CLIENT_ID: optional,
    /** Also signs Cashfree's webhooks. */
    CASHFREE_CLIENT_SECRET: optional,
    CASHFREE_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
    /** Comma-separated emails that may open the server & AWS page (/platform). */
    PLATFORM_ADMIN_EMAILS: optional.transform((v) =>
      (v ?? '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
    /** Written hourly on the server by infrastructure/aws-ec2/collect-status.py. */
    PLATFORM_STATUS_FILE: z.string().default('/run/reachu-status/status.json'),
  })
  .superRefine((env, ctx) => {
    refineWhatsAppEnv(env, ctx);
    if (Boolean(env.CASHFREE_CLIENT_ID) !== Boolean(env.CASHFREE_CLIENT_SECRET)) {
      const missing = env.CASHFREE_CLIENT_ID ? 'CASHFREE_CLIENT_SECRET' : 'CASHFREE_CLIENT_ID';
      ctx.addIssue({
        code: 'custom',
        path: [missing],
        message: 'Set both Cashfree keys, or neither',
      });
    }
    if (env.NODE_ENV === 'production' && env.JWT_SECRET.startsWith('change-me')) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'Set a real secret in production',
      });
    }
  })
  .transform((env) => ({
    ...env,
    COOKIE_SECURE: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
  }));

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return parsed.data;
}
