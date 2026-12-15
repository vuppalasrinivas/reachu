import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { EmailJob, PasswordResetEmailJob, VerifyEmailJob } from '@wa/shared';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  CAMPAIGN_DISPATCH_QUEUE,
  CONTACT_IMPORT_QUEUE,
  EMAIL_QUEUE,
  TEMPLATE_SYNC_QUEUE,
  BILLING_SYNC_QUEUE,
  WEBHOOK_QUEUE,
} from '../src/queue/queue.module';

const sentEmails: EmailJob[] = [];
const fakeQueue = {
  add: jest.fn(async (_name: string, job: EmailJob) => {
    sentEmails.push(job);
  }),
  close: jest.fn(),
  getJobCounts: async () => ({ waiting: 0 }),
};

let app: NestExpressApplication;
let prisma: PrismaService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_QUEUE)
    .useValue(fakeQueue)
    .overrideProvider(CONTACT_IMPORT_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn() })
    .overrideProvider(CAMPAIGN_DISPATCH_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn() })
    .overrideProvider(WEBHOOK_QUEUE)
    .useValue({ addBulk: jest.fn(), close: jest.fn() })
    .overrideProvider(BILLING_SYNC_QUEUE)
    .useValue({ addBulk: jest.fn(), close: jest.fn() })
    .overrideProvider(TEMPLATE_SYNC_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn() })
    .compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe(
    'TRUNCATE audit_logs, password_reset_tokens, user_sessions, business_members, businesses, users CASCADE',
  );
});

afterAll(async () => {
  await app.close();
});

let seq = 0;
function newAccount(overrides: Partial<Record<string, string>> = {}) {
  seq += 1;
  return {
    fullName: 'Test Owner',
    email: `owner${seq}-${Date.now()}@example.com`,
    password: 'secret123',
    businessName: `Test Business ${seq}`,
    businessCategory: 'retail',
    ...overrides,
  };
}

/** Registers a new account and returns an agent that carries its cookies. */
async function registered(): Promise<{
  agent: TestAgent;
  body: Record<string, any>;
  email: string;
}> {
  const agent = request.agent(app.getHttpServer());
  const account = newAccount();
  const res = await agent.post('/api/v1/auth/register').send(account).expect(201);
  return { agent, body: res.body, email: account.email };
}

function cookieValue(res: request.Response, name: string): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const line = raw?.find((c) => c.startsWith(`${name}=`));
  return line?.split(';')[0]?.slice(name.length + 1);
}

describe('Auth (e2e)', () => {
  it('GET /health reports dependencies', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200, { status: 'ok', db: 'up', redis: 'up' });
  });

  it('register creates user, business and owner membership and sets httpOnly cookies', async () => {
    const account = newAccount({ email: `Mixed.Case${Date.now()}@Example.com` });
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send(account)
      .expect(201);

    expect(res.body.role).toBe('owner');
    expect(res.body.user.email).toBe(account.email.toLowerCase());
    expect(res.body.business.name).toBe(account.businessName);
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash|token/i);

    const cookies = (res.headers['set-cookie'] as unknown as string[]).join('\n');
    expect(cookies).toMatch(/wa_access=[^;]+;.*HttpOnly/);
    expect(cookies).toMatch(/wa_refresh=[^;]+;.*Path=\/api\/v1\/auth.*HttpOnly/);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'auth.register', userId: res.body.user.id },
    });
    expect(audit?.businessId).toBe(res.body.business.id);
  });

  it('register returns field errors for invalid input', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...newAccount(), email: 'bad', password: 'short' })
      .expect(400);
    expect(res.body.fieldErrors).toHaveProperty('email');
    expect(res.body.fieldErrors).toHaveProperty('password');
  });

  it('register rejects a duplicate email with 409', async () => {
    const { email } = await registered();
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send(newAccount({ email }))
      .expect(409);
  });

  it('protected routes require authentication', async () => {
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/businesses/current')
      .set('Authorization', 'Bearer junk')
      .expect(401);
  });

  it('login → me → logout', async () => {
    const { email } = await registered();
    const agent = request.agent(app.getHttpServer());

    await agent.post('/api/v1/auth/login').send({ email, password: 'wrong-pass1' }).expect(401);
    const login = await agent
      .post('/api/v1/auth/login')
      .send({ email, password: 'secret123' })
      .expect(200);
    expect(login.body.user.email).toBe(email);

    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect(me.body.business.id).toBe(login.body.business.id);

    await agent.post('/api/v1/auth/logout').expect(204);
    // Refresh token was revoked server-side.
    await agent.post('/api/v1/auth/refresh').expect(401);
  });

  it('refresh rotates the token; replaying the old one after the grace window revokes the session', async () => {
    const { agent } = await registered();
    const r1 = await agent.post('/api/v1/auth/refresh').expect(200);
    const rotatedAway = cookieValue(r1, 'wa_refresh');
    expect(rotatedAway).toBeDefined();

    const r2 = await agent.post('/api/v1/auth/refresh').expect(200);
    expect(cookieValue(r2, 'wa_refresh')).not.toBe(rotatedAway);

    // Simulate the grace window having elapsed, then replay the stale token.
    await prisma.userSession.updateMany({
      data: { lastUsedAt: new Date(Date.now() - 60_000) },
      where: {},
    });
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `wa_refresh=${rotatedAway}`)
      .expect(401);

    // The legitimate holder is now signed out too.
    await agent.post('/api/v1/auth/refresh').expect(401);
  });

  it('forgot-password → reset-password → old sessions revoked, new password works', async () => {
    const { agent, email } = await registered();

    const generic = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nobody@example.com' })
      .expect(202);
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ email })
      .expect(202);
    expect(res.body).toEqual(generic.body);

    const job = sentEmails.find(
      (j): j is PasswordResetEmailJob => j.to === email && j.template === 'password-reset',
    );
    expect(job).toBeDefined();
    const token = new URL(job!.data.resetUrl).searchParams.get('token')!;

    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'newsecret456' })
      .expect(204);
    // Single use.
    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'another789' })
      .expect(400);

    await agent.post('/api/v1/auth/refresh').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: 'secret123' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: 'newsecret456' })
      .expect(200);
  });
});

/** Token from the most recent verification email sent to this address. */
function latestVerifyToken(email: string): string {
  const job = sentEmails.findLast(
    (j): j is VerifyEmailJob => j.to === email && j.template === 'verify-email',
  );
  if (!job) throw new Error(`no verification email for ${email}`);
  return new URL(job.data.verifyUrl).searchParams.get('token')!;
}

describe('Email verification (e2e)', () => {
  it('register sends a link; verifying it marks the user verified, once', async () => {
    const { agent, body, email } = await registered();
    expect(body.user.emailVerified).toBe(false);
    const job = sentEmails.findLast((j) => j.to === email && j.template === 'verify-email');
    expect(job).toMatchObject({ data: { fullName: 'Test Owner', expiresInHours: 48 } });
    expect((job as VerifyEmailJob).data.verifyUrl).toMatch(
      /^http:\/\/localhost:3000\/verify-email\?token=/,
    );

    const token = latestVerifyToken(email);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .send({ token })
      .expect(204);
    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.emailVerified).toBe(true);

    // Single use.
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .send({ token })
      .expect(400);
    expect(
      await prisma.auditLog.count({
        where: {
          userId: body.user.id,
          action: { in: ['auth.verification_email_sent', 'auth.email_verified'] },
        },
      }),
    ).toBe(2);
  });

  it('rejects unknown and expired links', async () => {
    const { body, email } = await registered();
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .send({ token: 'x'.repeat(43) })
      .expect(400);

    await prisma.emailVerificationToken.updateMany({
      where: { userId: body.user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .send({ token: latestVerifyToken(email) })
      .expect(400);
    expect(res.body.message).toBe('This verification link is invalid or has expired');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: body.user.id } });
    expect(user.emailVerifiedAt).toBeNull();
  });

  it('resend replaces the previous link, needs a session, and stops once verified', async () => {
    const { agent, email } = await registered();
    const first = latestVerifyToken(email);

    await request(app.getHttpServer()).post('/api/v1/auth/resend-verification').expect(401);
    await agent.post('/api/v1/auth/resend-verification').expect(202);
    const second = latestVerifyToken(email);
    expect(second).not.toBe(first);

    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .send({ token: first })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .send({ token: second })
      .expect(204);
    await agent.post('/api/v1/auth/resend-verification').expect(409);
  });
});

describe('Businesses (e2e)', () => {
  it('owner can read and update the current business; changes are audited', async () => {
    const { agent, body } = await registered();
    const res = await agent
      .patch('/api/v1/businesses/current')
      .send({ city: 'Pune', gstin: '27aapfu0939f1zv' })
      .expect(200);
    expect(res.body).toMatchObject({
      id: body.business.id,
      city: 'Pune',
      gstin: '27AAPFU0939F1ZV',
    });

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'business.update', businessId: body.business.id },
    });
    expect(audit?.metadata).toEqual({ fields: ['city', 'gstin'] });
  });

  it('a business id in the body is ignored (tenant comes from the token)', async () => {
    const a = await registered();
    const b = await registered();
    await b.agent
      .patch('/api/v1/businesses/current')
      .send({ id: a.body.business.id, name: 'Hijacked' })
      .expect(200);

    const aBusiness = await a.agent.get('/api/v1/businesses/current').expect(200);
    expect(aBusiness.body.name).toBe(a.body.business.name);
    const bBusiness = await b.agent.get('/api/v1/businesses/current').expect(200);
    expect(bBusiness.body.name).toBe('Hijacked');
  });

  it('members list contains only the caller’s business members', async () => {
    const a = await registered();
    await registered();
    const res = await a.agent.get('/api/v1/businesses/current/members').expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ role: 'owner', user: { id: a.body.user.id } });
  });

  it('a plain member cannot update business settings', async () => {
    const owner = await registered();
    const memberEmail = `member-${Date.now()}@example.com`;
    const passwordHash = (
      await prisma.user.findUniqueOrThrow({ where: { id: owner.body.user.id } })
    ).passwordHash;
    await prisma.user.create({
      data: {
        email: memberEmail,
        fullName: 'Member',
        passwordHash, // same password: secret123
        memberships: { create: { businessId: owner.body.business.id, role: 'member' } },
      },
    });

    const member = request.agent(app.getHttpServer());
    await member
      .post('/api/v1/auth/login')
      .send({ email: memberEmail, password: 'secret123' })
      .expect(200);
    await member.get('/api/v1/businesses/current').expect(200);
    await member.patch('/api/v1/businesses/current').send({ city: 'Nope' }).expect(403);
  });
});
