import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@wa/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pruneAuditLogs } from './audit-prune';

config({ path: resolve(__dirname, '../../../../.env'), quiet: true });
let prisma: PrismaClient;
let businessId: string;

const NOW = new Date('2027-12-15T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

beforeAll(async () => {
  prisma = createPrismaClient(process.env.DATABASE_URL_TEST!);
  const biz = await prisma.business.create({
    data: { name: 'Prune Biz', slug: `prune-${Date.now()}` },
  });
  businessId = biz.id;
});

afterAll(async () => {
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

describe('pruneAuditLogs', () => {
  it('deletes entries older than 365 days and keeps the rest', async () => {
    await prisma.auditLog.createMany({
      data: [
        { businessId, action: 'contact.create', createdAt: daysAgo(400) },
        { businessId, action: 'contact.update', createdAt: daysAgo(366) },
        { businessId, action: 'contact.delete', createdAt: daysAgo(364) },
        { businessId, action: 'auth.login', createdAt: daysAgo(1) },
        // Entries without a business (e.g. a failed sign-in) follow the same rule.
        { action: 'auth.login_failed', createdAt: daysAgo(500) },
      ],
    });

    const removed = await pruneAuditLogs(prisma, NOW);
    expect(removed).toBeGreaterThanOrEqual(3);
    const left = await prisma.auditLog.findMany({
      where: { businessId },
      orderBy: { createdAt: 'asc' },
      select: { action: true },
    });
    expect(left.map((r) => r.action)).toEqual(['contact.delete', 'auth.login']);
    expect(
      await prisma.auditLog.count({ where: { businessId: null, createdAt: { lt: daysAgo(365) } } }),
    ).toBe(0);
  });
});
