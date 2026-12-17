import { loadEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'x'.repeat(40),
  WEB_APP_URL: 'http://localhost:3000',
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

/** A production config with direct Meta access; webhooks need the app secret and verify token. */
const prodMeta = {
  ...base,
  NODE_ENV: 'production',
  WHATSAPP_PROVIDER: 'meta',
  WHATSAPP_APP_ID: '123',
  WHATSAPP_APP_SECRET: 'app-secret',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'a-long-random-verify-token',
};

describe('loadEnv', () => {
  it('reads the platform admin emails as a lower-cased list', () => {
    expect(loadEnv(base).PLATFORM_ADMIN_EMAILS).toEqual([]);
    expect(
      loadEnv({ ...base, PLATFORM_ADMIN_EMAILS: ' Me@Example.com, ops@example.com ,' })
        .PLATFORM_ADMIN_EMAILS,
    ).toEqual(['me@example.com', 'ops@example.com']);
  });

  it('applies defaults', () => {
    const env = loadEnv(base);
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.COOKIE_SECURE).toBe(false);
  });

  it('defaults COOKIE_SECURE to true in production', () => {
    expect(loadEnv(prodMeta).COOKIE_SECURE).toBe(true);
  });

  it('rejects a short JWT secret', () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('rejects the example secret in production', () => {
    expect(() =>
      loadEnv({ ...prodMeta, JWT_SECRET: 'change-me-to-a-long-random-string-at-least-32-chars' }),
    ).toThrow(/real secret/);
  });

  it('requires webhook settings for Meta in production', () => {
    const { WHATSAPP_WEBHOOK_VERIFY_TOKEN: _t, ...noToken } = prodMeta;
    expect(() => loadEnv(noToken)).toThrow(/WHATSAPP_WEBHOOK_VERIFY_TOKEN/);
  });

  it('refuses the simulated WhatsApp provider in production', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(/WHATSAPP_PROVIDER/);
  });

  it('requires a valid ENCRYPTION_KEY', () => {
    expect(() => loadEnv({ ...base, ENCRYPTION_KEY: 'too-short' })).toThrow(/ENCRYPTION_KEY/);
  });

  it('accepts Cashfree keys only in pairs, and treats empty values as unset', () => {
    const cashfree = { CASHFREE_CLIENT_ID: 'cf_id', CASHFREE_CLIENT_SECRET: 'cf_secret' };
    expect(loadEnv({ ...base, ...cashfree })).toMatchObject({
      ...cashfree,
      CASHFREE_ENV: 'sandbox',
    });
    expect(() => loadEnv({ ...base, CASHFREE_CLIENT_ID: 'cf_id' })).toThrow(
      /CASHFREE_CLIENT_SECRET/,
    );
    expect(() => loadEnv({ ...base, ...cashfree, CASHFREE_ENV: 'live' })).toThrow(/CASHFREE_ENV/);
    // Docker Compose passes unset values as empty strings.
    const empty = { CASHFREE_CLIENT_ID: '', CASHFREE_CLIENT_SECRET: '' };
    expect(loadEnv({ ...base, ...empty }).CASHFREE_CLIENT_ID).toBeUndefined();
  });

  it('reports missing variables', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });
});
