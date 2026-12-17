import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { rm, writeFile } from 'node:fs/promises';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  BILLING_SYNC_QUEUE,
  CAMPAIGN_DISPATCH_QUEUE,
  CONTACT_IMPORT_QUEUE,
  EMAIL_QUEUE,
  TEMPLATE_SYNC_QUEUE,
  WEBHOOK_QUEUE,
} from '../src/queue/queue.module';

let app: NestExpressApplication;
const statusFile = process.env.PLATFORM_STATUS_FILE!;

beforeAll(async () => {
  const queue = { add: jest.fn(), addBulk: jest.fn(), close: jest.fn(), getJobCounts: jest.fn() };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_QUEUE)
    .useValue(queue)
    .overrideProvider(CONTACT_IMPORT_QUEUE)
    .useValue(queue)
    .overrideProvider(TEMPLATE_SYNC_QUEUE)
    .useValue(queue)
    .overrideProvider(CAMPAIGN_DISPATCH_QUEUE)
    .useValue(queue)
    .overrideProvider(WEBHOOK_QUEUE)
    .useValue(queue)
    .overrideProvider(BILLING_SYNC_QUEUE)
    .useValue(queue)
    .compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await rm(statusFile, { force: true });
  await app.close();
});

async function signUp(email: string) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Someone',
      email,
      password: 'secret123',
      businessName: 'Platform Biz',
      businessCategory: 'retail',
    })
    .expect(201);
  return agent;
}

describe('server & AWS page', () => {
  it('is only for platform admins; everyone else sees nothing there', async () => {
    const stranger = await signUp(`owner-${Date.now()}@example.com`);
    expect((await stranger.get('/api/v1/auth/me').expect(200)).body.platformAdmin).toBe(false);
    await stranger.get('/api/v1/platform/status').expect(404);
    await request(app.getHttpServer()).get('/api/v1/platform/status').expect(401);

    // The admin's email is fixed, so clear it from earlier runs.
    await app
      .get(PrismaService)
      .user.deleteMany({ where: { email: 'platform-admin@example.com' } });
    const admin = await signUp('platform-admin@example.com');
    expect((await admin.get('/api/v1/auth/me').expect(200)).body.platformAdmin).toBe(true);

    // Before the collector has run, every part says so.
    await rm(statusFile, { force: true });
    const empty = (await admin.get('/api/v1/platform/status').expect(200)).body;
    expect(empty).toMatchObject({ collectedAt: null, plan: { ok: false, error: 'Not collected' } });

    await writeFile(
      statusFile,
      JSON.stringify({
        collectedAt: '2026-12-16T18:07:00Z',
        plan: {
          ok: true,
          raw: {
            accountPlanType: 'FREE',
            accountPlanStatus: 'ACTIVE',
            accountPlanRemainingCredits: { amount: 112.4, unit: 'USD' },
            accountPlanExpirationDate: '2027-02-20T00:00:00+00:00',
          },
        },
        disk: { ok: true, raw: { total: 100, used: 40, free: 60 } },
      }),
    );
    const status = (await admin.get('/api/v1/platform/status').expect(200)).body;
    expect(status).toMatchObject({
      collectedAt: '2026-12-16T18:07:00.000Z',
      plan: { ok: true, data: { remainingCredits: { amount: 112.4, currency: 'USD' } } },
      disk: { ok: true, data: { totalBytes: 100, usedBytes: 40, freeBytes: 60 } },
      charges: { ok: false },
    });
  });
});
