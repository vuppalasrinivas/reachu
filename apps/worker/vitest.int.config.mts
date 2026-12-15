import { defineConfig } from 'vitest/config';

/** Integration tests: run against the whatsapp_saas_test database (see .env.example). */
export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
