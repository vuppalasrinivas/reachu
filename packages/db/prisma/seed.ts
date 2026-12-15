/**
 * Development seed: one demo business with an owner and an admin.
 * Refuses to run in production. Safe to re-run (upserts).
 */
import { config } from 'dotenv';
import { resolve } from 'node:path';
import argon2 from 'argon2';
import { createPrismaClient } from '../src/index.js';

// Local development keeps a single .env at the repo root; real env vars always win.
config({ path: resolve(__dirname, '../../../.env'), quiet: true });

export const DEMO_PASSWORD = 'Demo@12345';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed demo data in production');
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');

  const prisma = createPrismaClient(url);
  try {
    const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });

    const business = await prisma.business.upsert({
      where: { slug: 'sharma-general-store-demo' },
      update: {},
      create: {
        name: 'Sharma General Store',
        slug: 'sharma-general-store-demo',
        category: 'retail',
        phoneE164: '+919800000001',
        email: 'owner@demo.local',
        city: 'Indore',
        state: 'Madhya Pradesh',
      },
    });

    for (const [email, fullName, role] of [
      ['owner@demo.local', 'Ramesh Sharma', 'owner'],
      ['staff@demo.local', 'Priya Verma', 'admin'],
    ] as const) {
      const user = await prisma.user.upsert({
        where: { email },
        update: {},
        create: { email, fullName, passwordHash, emailVerifiedAt: new Date() },
      });
      await prisma.businessMember.upsert({
        where: { businessId_userId: { businessId: business.id, userId: user.id } },
        update: {},
        create: { businessId: business.id, userId: user.id, role },
      });
    }

    console.log(`Seeded "${business.name}". Log in with owner@demo.local / ${DEMO_PASSWORD}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
