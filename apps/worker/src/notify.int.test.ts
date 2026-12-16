import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@wa/db';
import type { EmailJob } from '@wa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNotifier } from './notify';

config({ path: resolve(__dirname, '../../../.env'), quiet: true });
let prisma: PrismaClient;
const stamp = Date.now();

beforeAll(() => {
  prisma = createPrismaClient(process.env.DATABASE_URL_TEST!);
});

afterAll(async () => {
  await prisma.business.deleteMany({ where: { slug: `notify-test-${stamp}` } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `@notify-${stamp}.test` } } });
  await prisma.$disconnect();
});

describe('createNotifier', () => {
  it("emails the business's owner and admins, not members, with links to the app", async () => {
    const user = (name: string) =>
      prisma.user.create({
        data: { email: `${name}@notify-${stamp}.test`, passwordHash: 'x', fullName: name },
      });
    const [owner, admin, member] = await Promise.all([
      user('owner'),
      user('admin'),
      user('member'),
    ]);
    const biz = await prisma.business.create({
      data: {
        name: 'Notify',
        slug: `notify-test-${stamp}`,
        members: {
          create: [
            { userId: owner.id, role: 'owner' },
            { userId: admin.id, role: 'admin' },
            { userId: member.id, role: 'member' },
          ],
        },
      },
    });
    const jobs: EmailJob[] = [];
    const notify = createNotifier(
      prisma,
      { addBulk: async (js) => void jobs.push(...js.map((j) => j.data)) },
      'https://app.example.com',
    );
    await notify(biz.id, { subject: 'S', lines: ['L'], actionLabel: 'Open', actionPath: '/plan' });
    expect(jobs.map((j) => j.to).sort()).toEqual([admin.email, owner.email].sort());
    const rows = await prisma.notification.findMany({ where: { businessId: biz.id } });
    expect(rows.map((r) => r.userId).sort()).toEqual([admin.id, owner.id].sort());
    expect(rows[0]).toMatchObject({
      title: 'S',
      lines: ['L'],
      actionLabel: 'Open',
      actionPath: '/plan',
      readAt: null,
    });
    expect(jobs[0]).toMatchObject({
      template: 'notice',
      data: { subject: 'S', lines: ['L'], actionUrl: 'https://app.example.com/plan' },
    });
  });

  it('logs instead of throwing when the email cannot be queued', async () => {
    const logs: string[] = [];
    const notify = createNotifier(
      prisma,
      {
        addBulk: async () => {
          throw new Error('redis down');
        },
      },
      'https://app.example.com',
      (m) => logs.push(m),
    );
    await expect(notify(crypto.randomUUID(), { subject: 'S', lines: [] })).resolves.toBeUndefined();
    expect(logs).toEqual(['Could not send "S": redis down']);
  });
});
