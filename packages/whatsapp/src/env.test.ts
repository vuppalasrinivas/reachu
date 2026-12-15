import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createWhatsAppProvider, refineWhatsAppEnv, whatsappEnvShape } from './index';

const schema = z
  .object({ NODE_ENV: z.string(), ...whatsappEnvShape })
  .superRefine((env, ctx) => refineWhatsAppEnv(env, ctx));
const key = randomBytes(32).toString('base64');

describe('whatsapp env', () => {
  it('defaults to the mock provider and treats blank optional values as unset', () => {
    const env = schema.parse({ NODE_ENV: 'development', ENCRYPTION_KEY: key, WHATSAPP_APP_ID: '' });
    expect(env).toMatchObject({
      WHATSAPP_PROVIDER: 'mock',
      WHATSAPP_GRAPH_VERSION: 'v26.0',
      WHATSAPP_APP_ID: undefined,
    });
    expect(createWhatsAppProvider(env).kind).toBe('mock');
  });

  it('refuses the mock provider in production', () => {
    const r = schema.safeParse({ NODE_ENV: 'production', ENCRYPTION_KEY: key });
    expect(r.error?.issues.map((i) => i.path[0])).toEqual(['WHATSAPP_PROVIDER']);
  });

  it('requires a 32-byte key and app id/secret together', () => {
    const r = schema.safeParse({
      NODE_ENV: 'development',
      ENCRYPTION_KEY: 'short',
      WHATSAPP_PROVIDER: 'meta',
      WHATSAPP_APP_ID: '1',
    });
    expect(r.error?.issues.map((i) => i.path[0]).sort()).toEqual([
      'ENCRYPTION_KEY',
      'WHATSAPP_APP_SECRET',
    ]);
  });
});

describe('webhook env', () => {
  it('requires the app secret and webhook verify token in production', () => {
    const r = schema.safeParse({
      NODE_ENV: 'production',
      ENCRYPTION_KEY: key,
      WHATSAPP_PROVIDER: 'meta',
    });
    expect(r.error?.issues.map((i) => i.path[0]).sort()).toEqual([
      'WHATSAPP_APP_SECRET',
      'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
    ]);
    const ok = schema.safeParse({
      NODE_ENV: 'production',
      ENCRYPTION_KEY: key,
      WHATSAPP_PROVIDER: 'meta',
      WHATSAPP_APP_ID: '123',
      WHATSAPP_APP_SECRET: 'secret',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'a-long-random-verify-token',
    });
    expect(ok.success).toBe(true);
  });

  it('rejects a short verify token but treats blank as unset', () => {
    expect(
      schema.safeParse({
        NODE_ENV: 'development',
        ENCRYPTION_KEY: key,
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'abc',
      }).success,
    ).toBe(false);
    expect(
      schema.parse({
        NODE_ENV: 'development',
        ENCRYPTION_KEY: key,
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: '',
      }).WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    ).toBeUndefined();
  });
});
