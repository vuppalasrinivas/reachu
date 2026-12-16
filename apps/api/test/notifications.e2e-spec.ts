import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { NotificationsService } from '../src/notifications/notifications.module';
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
let notifications: NotificationsService;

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
  notifications = app.get(NotificationsService);
});

afterAll(async () => {
  await app.close();
});

let seq = 0;
const email = (name: string) => `${name}${++seq}-${Date.now()}@notify.example.com`;

/** A business with an owner, an admin and a member, each signed in. */
async function team(): Promise<{
  businessId: string;
  owner: TestAgent;
  admin: TestAgent;
  member: TestAgent;
}> {
  const owner = request.agent(app.getHttpServer());
  const res = await owner
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email: email('owner'),
      password: 'secret123',
      businessName: `Notify Biz ${seq}`,
      businessCategory: 'retail',
    })
    .expect(201);
  const join = async (role: 'admin' | 'member') => {
    emailQueue.add.mockClear();
    await owner
      .post('/api/v1/team/invites')
      .send({ email: email(role), role })
      .expect(201);
    const token = new URL(emailQueue.add.mock.calls[0][1].data.acceptUrl).searchParams.get('token');
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/v1/team/invites/accept')
      .send({ token, fullName: role, password: 'secret456' })
      .expect(201);
    return agent;
  };
  return {
    businessId: res.body.business.id,
    owner,
    admin: await join('admin'),
    member: await join('member'),
  };
}

const list = async (agent: TestAgent) =>
  (await agent.get('/api/v1/notifications').expect(200)).body;

describe('in-app notifications', () => {
  it('reach the owner and admins, newest first, each with their own read state', async () => {
    const t = await team();
    await notifications.notifyAdmins(t.businessId, {
      subject: 'Campaign finished: Sale',
      lines: ['Done.'],
      actionLabel: 'View campaign',
      actionPath: '/campaigns/1',
    });
    await notifications.notifyAdmins(t.businessId, {
      subject: 'Template approved: offer',
      lines: [],
    });

    const mine = await list(t.owner);
    expect(mine.unreadCount).toBe(2);
    expect(mine.items.map((n: { title: string }) => n.title)).toEqual([
      'Template approved: offer',
      'Campaign finished: Sale',
    ]);
    expect(mine.items[1]).toMatchObject({
      lines: ['Done.'],
      actionLabel: 'View campaign',
      actionPath: '/campaigns/1',
      read: false,
    });
    expect((await list(t.admin)).unreadCount).toBe(2);
    expect(await list(t.member)).toEqual({ items: [], unreadCount: 0 });

    const after = await t.owner.post(`/api/v1/notifications/${mine.items[1].id}/read`).expect(200);
    expect(after.body.unreadCount).toBe(1);
    expect((await list(t.admin)).unreadCount).toBe(2);

    // Someone else's notification cannot be read or marked.
    const adminItem = (await list(t.admin)).items[0];
    await t.owner.post(`/api/v1/notifications/${adminItem.id}/read`).expect(404);
    await t.member.post(`/api/v1/notifications/${adminItem.id}/read`).expect(404);

    const all = await t.admin.post('/api/v1/notifications/read-all').expect(200);
    expect(all.body.unreadCount).toBe(0);
    expect(all.body.items.every((n: { read: boolean }) => n.read)).toBe(true);
    expect((await list(t.owner)).unreadCount).toBe(1);
  });

  it('needs a session', async () => {
    await request(app.getHttpServer()).get('/api/v1/notifications').expect(401);
  });
});
