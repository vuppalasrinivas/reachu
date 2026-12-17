// Point the app at the dedicated test database before any module reads process.env.
const { config } = require('dotenv');
const { resolve } = require('node:path');

config({ path: resolve(__dirname, '../../../.env'), quiet: true });
if (!process.env.DATABASE_URL_TEST) {
  throw new Error('DATABASE_URL_TEST must be set for e2e tests (see .env.example)');
}
process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
process.env.NODE_ENV = 'test';
process.env.REDIS_URL ??= 'redis://localhost:6379';
process.env.WEB_APP_URL ??= 'http://localhost:3000';
process.env.JWT_SECRET ??= 'e2e-test-secret-e2e-test-secret-e2e-test';
process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
process.env.WHATSAPP_PROVIDER = 'mock';
// Fixed webhook credentials so tests can sign payloads like Meta does.
process.env.WHATSAPP_APP_ID = 'e2e-app';
process.env.WHATSAPP_APP_SECRET = 'e2e-app-secret';
process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'e2e-verify-token-0123456789';
// Cashfree is replaced by a fake in tests; these switch paid plans on and sign webhooks.
process.env.CASHFREE_CLIENT_ID = 'cf-e2e-client';
process.env.CASHFREE_CLIENT_SECRET = 'cf-e2e-client-secret';
process.env.CASHFREE_ENV = 'sandbox';
// Server & AWS page: one platform admin, and a status file the tests write.
process.env.PLATFORM_ADMIN_EMAILS = 'Platform-Admin@example.com';
process.env.PLATFORM_STATUS_FILE = require('node:path').join(
  require('node:os').tmpdir(),
  `reachu-platform-status-e2e-${process.pid}.json`,
);
