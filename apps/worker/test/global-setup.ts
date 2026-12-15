import { config } from 'dotenv';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

export default function setup(): void {
  config({ path: resolve(__dirname, '../../../.env'), quiet: true });
  const url = process.env.DATABASE_URL_TEST;
  if (!url)
    throw new Error('DATABASE_URL_TEST must be set for integration tests (see .env.example)');
  execSync('npx prisma migrate deploy', {
    cwd: resolve(__dirname, '../../../packages/db'),
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: url },
  });
}
