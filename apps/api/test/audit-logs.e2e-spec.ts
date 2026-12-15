import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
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
let prisma: PrismaService;

beforeAll(async () => {
  const fake = { add: jest.fn(), addBulk: jest.fn(), close: jest.fn() };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_QUEUE)
    .useValue(fake)
    .overrideProvider(CONTACT_IMPORT_QUEUE)
    .useValue(fake)
    .overrideProvider(CAMPAIGN_DISPATCH_QUEUE)
    .useValue(fake)
    .overrideProvider(WEBHOOK_QUEUE)
    .useValue(fake)
    .overrideProvider(BILLING_SYNC_QUEUE)
    .useValue(fake)
    .overrideProvider(TEMPLATE_SYNC_QUEUE)
    .useValue(fake)
    .compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app.close();
});

type Tenant = { agent: TestAgent; businessId: string; userId: string; email: string };

let seq = 0;
async function tenant(): Promise<Tenant> {
  seq += 1;
  const agent = request.agent(app.getHttpServer());
  const email = `audit${seq}-${Date.now()}@example.com`;
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Audit Owner',
      email,
      password: 'secret123',
      businessName: `Audit Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  return { agent, businessId: res.body.business.id, userId: res.body.user.id, email };
}

/** Adds a plain member to the tenant's business and returns their signed-in agent. */
async function member(t: Tenant): Promise<{ agent: TestAgent; userId: string }> {
  const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: t.userId } });
  const email = `member-${seq}-${Date.now()}@example.com`;
  const user = await prisma.user.create({
    data: {
      email,
      fullName: 'Plain Member',
      passwordHash, // same password: secret123
      memberships: { create: { businessId: t.businessId, role: 'member' } },
    },
  });
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/login').send({ email, password: 'secret123' }).expect(200);
  return { agent, userId: user.id };
}

type Entry = { action: string; user: { id: string; fullName: string } | null };

describe('Audit log (e2e)', () => {
  it('lists the business’s own entries, newest first, with who did it', async () => {
    const t = await tenant();
    await t.agent.post('/api/v1/contact-groups').send({ name: 'VIP' }).expect(201);
    const other = await tenant();
    await other.agent.post('/api/v1/contact-groups').send({ name: 'Theirs' }).expect(201);

    const res = await t.agent.get('/api/v1/audit-logs').expect(200);
    const actions = res.body.data.map((e: Entry) => e.action);
    expect(actions[0]).toBe('group.create');
    expect(actions).toEqual(expect.arrayContaining(['auth.register']));
    expect(res.body.data[0]).toMatchObject({
      user: { id: t.userId, fullName: 'Audit Owner', email: t.email },
      entityType: 'contact_group',
      entityId: expect.any(String),
    });
    expect(res.body.meta).toMatchObject({ page: 1, pageSize: 50 });
    // Nothing from the other business.
    const ids = await prisma.auditLog.findMany({
      where: { businessId: other.businessId },
      select: { id: true },
    });
    const seen = new Set(res.body.data.map((e: { id: string }) => e.id));
    expect(ids.some((r) => seen.has(r.id))).toBe(false);
  });

  it('filters by area, user and time range', async () => {
    const t = await tenant();
    const m = await member(t);
    await t.agent.post('/api/v1/contact-groups').send({ name: 'A' }).expect(201);
    await m.agent.post('/api/v1/contact-groups').send({ name: 'B' }).expect(201);

    const groups = await t.agent.get('/api/v1/audit-logs?area=group').expect(200);
    expect(groups.body.data.map((e: Entry) => e.action)).toEqual(['group.create', 'group.create']);

    const byMember = await t.agent
      .get(`/api/v1/audit-logs?area=group&userId=${m.userId}`)
      .expect(200);
    expect(byMember.body.meta.total).toBe(1);
    expect(byMember.body.data[0].user.fullName).toBe('Plain Member');

    const future = new Date(Date.now() + 60_000).toISOString();
    const none = await t.agent
      .get(`/api/v1/audit-logs?from=${encodeURIComponent(future)}`)
      .expect(200);
    expect(none.body.meta.total).toBe(0);
    const past = new Date(Date.now() - 3_600_000).toISOString();
    const recent = await t.agent
      .get(`/api/v1/audit-logs?area=group&from=${encodeURIComponent(past)}`)
      .expect(200);
    expect(recent.body.meta.total).toBe(2);

    await t.agent.get('/api/v1/audit-logs?area=secrets').expect(400);
    await t.agent.get('/api/v1/audit-logs?from=yesterday').expect(400);
  });

  it('is for admins and owners only', async () => {
    const t = await tenant();
    const m = await member(t);
    await m.agent.get('/api/v1/audit-logs').expect(403);
    await m.agent.get('/api/v1/audit-logs/export').expect(403);
    await request(app.getHttpServer()).get('/api/v1/audit-logs').expect(401);
  });

  it('exports CSV with the active filters, and audits the export', async () => {
    const t = await tenant();
    await t.agent.post('/api/v1/contact-groups').send({ name: '=cmd()' }).expect(201);

    const res = await t.agent.get('/api/v1/audit-logs/export?area=group').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/audit-log-\d{4}-\d{2}-\d{2}\.csv/);
    const lines = res.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe(
      'time,action,description,user_name,user_email,entity_type,entity_id,details,ip,user_agent',
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('group.create,Created a group,Audit Owner');

    const exported = await prisma.auditLog.findFirstOrThrow({
      where: { businessId: t.businessId, action: 'audit_log.export' },
    });
    expect(exported).toMatchObject({ userId: t.userId, metadata: { rows: 1, area: 'group' } });
  });
});
