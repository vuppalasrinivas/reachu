import { refineWhatsAppEnv, whatsappEnvShape } from '@wa/whatsapp';
import { z } from 'zod';

export const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    /** Links in notification emails point here. */
    WEB_APP_URL: z.url().default('http://localhost:3000'),
    MAIL_TRANSPORT: z.enum(['console', 'smtp']).default('console'),
    MAIL_FROM: z.string().min(3).default('WhatsApp SaaS <no-reply@example.com>'),
    SMTP_URL: z.url().optional(),
    ...whatsappEnvShape,
  })
  .superRefine((env, ctx) => {
    refineWhatsAppEnv(env, ctx);
    if (env.NODE_ENV === 'production' && env.MAIL_TRANSPORT === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_TRANSPORT'],
        message: 'console transport is for development only; configure smtp in production',
      });
    }
    if (env.MAIL_TRANSPORT === 'smtp' && !env.SMTP_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_URL'],
        message: 'required when MAIL_TRANSPORT=smtp',
      });
    }
  });

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function loadWorkerEnv(source: NodeJS.ProcessEnv = process.env): WorkerEnv {
  const parsed = workerEnvSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid worker configuration:\n${details}`);
  }
  return parsed.data;
}
