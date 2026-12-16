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

const emailQueue = { add: jest.fn(), addBulk: jest.fn(), close: jest.fn() };
let app: NestExpressApplication;
let prisma: PrismaService;

beforeAll(async () => {
  const queue = { add: jest.fn(), addBulk: jest.fn(), close: jest.fn(), getJobCounts: jest.fn() };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_QUEUE)
    .useValue(emailQueue)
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
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app.close();
});

let seq = 0;
const email = (name: string) => `${name}${++seq}-${Date.now()}@team.example.com`;

async function owner(): Promise<{ agent: TestAgent; businessId: string }> {
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email: email('owner'),
      password: 'secret123',
      businessName: `Team Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  return { agent, businessId: res.body.business.id };
}

/** Invites `address` and returns the token from the queued email's link. */
async function invite(agent: TestAgent, address: string, role: 'admin' | 'member' = 'member') {
  emailQueue.add.mockClear();
  await agent.post('/api/v1/team/invites').send({ email: address, role }).expect(201);
  const [name, job] = emailQueue.add.mock.calls.at(-1)!;
  expect(name).toBe('invite');
  expect(job.to).toBe(address);
  return new URL(job.data.acceptUrl).searchParams.get('token')!;
}

async function accept(token: string, fullName = 'Ravi Kumar') {
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/api/v1/team/invites/accept')
    .send({ token, fullName, password: 'secret456' });
  return { agent, res };
}

describe('team invitations', () => {
  it('invites by email; the link shows the invitation and accepting joins and signs in', async () => {
    const { agent, businessId } = await owner();
    const address = email('ravi');
    const token = await invite(agent, address, 'admin');
    const job = emailQueue.add.mock.calls.at(-1)![1];
    expect(job.data).toMatchObject({ inviterName: 'Owner', role: 'admin', expiresInDays: 7 });

    const team = (await agent.get('/api/v1/team').expect(200)).body;
    expect(team.invites).toEqual([
      expect.objectContaining({ email: address, role: 'admin', invitedBy: 'Owner' }),
    ]);

    const preview = await request(app.getHttpServer())
      .post('/api/v1/team/invites/preview')
      .send({ token })
      .expect(200);
    expect(preview.body).toEqual({
      businessName: expect.stringMatching(/^Team Biz/),
      email: address,
      role: 'admin',
      inviterName: 'Owner',
    });

    const { agent: ravi, res } = await accept(token);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      role: 'admin',
      business: { id: businessId },
      user: { email: address, fullName: 'Ravi Kumar', emailVerified: true },
    });
    const me = await ravi.get('/api/v1/auth/me').expect(200);
    expect(me.body.business.id).toBe(businessId);

    // Used once: the link no longer works, and the invitation is gone from the list.
    expect((await accept(token)).res.status).toBe(400);
    const after = (await agent.get('/api/v1/team').expect(200)).body;
    expect(after.invites).toEqual([]);
    expect(after.members.map((m: { role: string }) => m.role)).toEqual(['owner', 'admin']);
    const actions = await prisma.auditLog.findMany({
      where: { businessId, action: { startsWith: 'business.' } },
      orderBy: { createdAt: 'asc' },
      select: { action: true },
    });
    expect(actions.map((a) => a.action)).toEqual([
      'business.member_invited',
      'business.invite_accepted',
    ]);
  });

  it('refuses expired and revoked links; inviting again replaces the earlier link', async () => {
    const { agent } = await owner();
    const address = email('late');
    const first = await invite(agent, address);
    const second = await invite(agent, address);
    expect((await accept(first)).res.status).toBe(400);

    await prisma.businessInvite.updateMany({
      where: { email: address },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await accept(second);
    expect(expired.res.status).toBe(400);
    expect(expired.res.body.message).toMatch(/invalid or has expired/);

    const third = await invite(agent, address);
    const { invites } = (await agent.get('/api/v1/team').expect(200)).body;
    await agent.delete(`/api/v1/team/invites/${invites[0].id}`).expect(200);
    expect((await accept(third)).res.status).toBe(400);
  });

  it('refuses emails already on this team or with another business', async () => {
    const { agent } = await owner();
    const other = await owner();
    const otherEmail = (await other.agent.get('/api/v1/auth/me')).body.user.email;
    const res = await agent
      .post('/api/v1/team/invites')
      .send({ email: otherEmail, role: 'member' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/another business/);

    const ownEmail = (await agent.get('/api/v1/auth/me')).body.user.email;
    await agent.post('/api/v1/team/invites').send({ email: ownEmail, role: 'member' }).expect(409);
  });

  it('enforces roles: admins invite and remove members only; only the owner changes roles', async () => {
    const { agent } = await owner();
    const { agent: admin } = await accept(await invite(agent, email('admin'), 'admin'));
    const { agent: member } = await accept(await invite(agent, email('member')));

    // Members cannot invite; admins cannot invite admins.
    await member
      .post('/api/v1/team/invites')
      .send({ email: email('x'), role: 'member' })
      .expect(403);
    await admin
      .post('/api/v1/team/invites')
      .send({ email: email('x'), role: 'admin' })
      .expect(403);
    await admin
      .post('/api/v1/team/invites')
      .send({ email: email('x'), role: 'member' })
      .expect(201);
    await agent
      .post('/api/v1/team/invites')
      .send({ email: email('x'), role: 'owner' })
      .expect(400);

    const { members } = (await agent.get('/api/v1/team').expect(200)).body;
    const [own, adm, mem] = members as { id: string }[];
    await admin.patch(`/api/v1/team/members/${mem!.id}`).send({ role: 'admin' }).expect(403);
    await admin.delete(`/api/v1/team/members/${adm!.id}`).expect(403);
    await admin.delete(`/api/v1/team/members/${own!.id}`).expect(403);
    await agent.delete(`/api/v1/team/members/${own!.id}`).expect(403);

    const promoted = await agent
      .patch(`/api/v1/team/members/${mem!.id}`)
      .send({ role: 'admin' })
      .expect(200);
    expect(promoted.body.members.map((m: { role: string }) => m.role)).toEqual([
      'owner',
      'admin',
      'admin',
    ]);
  });

  it('removing a member ends their access; they can be invited back later', async () => {
    const { agent, businessId } = await owner();
    const address = email('temp');
    const { agent: temp } = await accept(await invite(agent, address));
    const { members } = (await agent.get('/api/v1/team').expect(200)).body;
    await agent.delete(`/api/v1/team/members/${members[1].id}`).expect(200);

    // Their refresh token no longer works, so they are signed out within minutes.
    await temp.post('/api/v1/auth/refresh').expect(401);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: address, password: 'secret456' });
    expect(login.status).toBe(403);

    // Invited back: accepting sets a new password on the same account.
    const { res } = await accept(await invite(agent, address), 'Temp Again');
    expect(res.status).toBe(201);
    expect(res.body.business.id).toBe(businessId);
    expect(await prisma.user.count({ where: { email: address } })).toBe(1);
  });
});
