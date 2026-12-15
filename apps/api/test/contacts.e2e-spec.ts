import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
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

const importQueue = { add: jest.fn(), close: jest.fn() };
let app: NestExpressApplication;
let prisma: PrismaService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_QUEUE)
    .useValue({ add: jest.fn(), close: jest.fn(), getJobCounts: async () => ({}) })
    .overrideProvider(CONTACT_IMPORT_QUEUE)
    .useValue(importQueue)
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
});

afterAll(async () => {
  await app.close();
});

let seq = 0;
interface Tenant {
  agent: TestAgent;
  businessId: string;
  userId: string;
  email: string;
}

async function tenant(): Promise<Tenant> {
  seq += 1;
  const agent = request.agent(app.getHttpServer());
  const email = `contacts${seq}-${Date.now()}@example.com`;
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      fullName: 'Owner',
      email,
      password: 'secret123',
      businessName: `Biz ${seq}`,
      businessCategory: 'education',
    })
    .expect(201);
  return { agent, businessId: res.body.business.id, userId: res.body.user.id, email };
}

const optIn = {
  status: 'opted_in',
  categories: ['marketing', 'utility'],
  source: 'in_store',
  confirmed: true,
};
const BOTH = ['marketing', 'utility'];

/** The contact's consent statuses as [marketing, utility]. */
const statuses = (c: { consent: Record<string, { status: string }> }) => [
  c.consent.marketing!.status,
  c.consent.utility!.status,
];
const unknown = { status: 'unknown' };

async function addContact(t: Tenant, phone: string, extra: Record<string, unknown> = {}) {
  const res = await t.agent
    .post('/api/v1/contacts')
    .send({ phone, consent: unknown, ...extra })
    .expect(201);
  return res.body;
}

describe('Contacts (e2e)', () => {
  it('creates a contact with a normalised phone; rejects duplicates and invalid numbers', async () => {
    const t = await tenant();
    const c = await addContact(t, '098765 43210', {
      firstName: 'Asha',
      attributes: { course: 'NEET' },
    });
    expect(c).toMatchObject({
      phone: '+919876543210',
      countryCode: 'IN',
      firstName: 'Asha',
      consent: {
        marketing: { status: 'unknown', updatedAt: null },
        utility: { status: 'unknown', updatedAt: null },
      },
      source: 'manual',
      attributes: { course: 'NEET' },
    });

    const dup = await t.agent
      .post('/api/v1/contacts')
      .send({ phone: '+91 98765 43210', consent: unknown })
      .expect(409);
    expect(dup.body.fieldErrors.phone[0]).toMatch(/already in your contacts/);

    const bad = await t.agent
      .post('/api/v1/contacts')
      .send({ phone: '022 2456 7890', consent: unknown })
      .expect(400);
    expect(bad.body.fieldErrors.phone).toEqual(['Not a valid mobile number']);
  });

  it('requires explicit confirmation and a source before recording opt-in', async () => {
    const t = await tenant();
    await t.agent
      .post('/api/v1/contacts')
      .send({ phone: '9876543210', consent: { status: 'opted_in' } })
      .expect(400);
    await t.agent.post('/api/v1/contacts').send({ phone: '9876543210' }).expect(400);

    const c = await addContact(t, '9876543210', {
      consent: { ...optIn, proof: 'Signed register' },
    });
    const detail = await t.agent.get(`/api/v1/contacts/${c.id}`).expect(200);
    expect(statuses(detail.body)).toEqual(['opted_in', 'opted_in']);
    expect(detail.body.consents).toEqual([
      expect.objectContaining({
        status: 'opted_in',
        categories: BOTH,
        source: 'in_store',
        proof: 'Signed register',
        recordedBy: expect.objectContaining({ id: t.userId }),
      }),
    ]);
  });

  it('lists with search, consent filter and pagination', async () => {
    const t = await tenant();
    await addContact(t, '9876543210', { firstName: 'Ramesh' });
    await addContact(t, '9123456789', { firstName: 'Priya', consent: optIn });
    await addContact(t, '9988776655', { firstName: 'Suresh', email: 'suresh@example.com' });

    const all = await t.agent.get('/api/v1/contacts?pageSize=2').expect(200);
    expect(all.body.meta).toEqual({ page: 1, pageSize: 2, total: 3 });
    expect(all.body.data).toHaveLength(2);

    const byName = await t.agent.get('/api/v1/contacts?q=esh').expect(200);
    expect(byName.body.data.map((c: { firstName: string }) => c.firstName).sort()).toEqual([
      'Ramesh',
      'Suresh',
    ]);

    const byPhone = await t.agent.get('/api/v1/contacts?q=91234').expect(200);
    expect(byPhone.body.data.map((c: { firstName: string }) => c.firstName)).toEqual(['Priya']);

    const optedIn = await t.agent.get('/api/v1/contacts?marketingConsent=opted_in').expect(200);
    expect(optedIn.body.meta.total).toBe(1);
    const noUtility = await t.agent.get('/api/v1/contacts?utilityConsent=unknown').expect(200);
    expect(noUtility.body.meta.total).toBe(2);

    await t.agent.get('/api/v1/contacts?pageSize=500').expect(400);
  });

  it('isolates tenants: another business cannot see, change or delete a contact', async () => {
    const a = await tenant();
    const b = await tenant();
    const c = await addContact(a, '9876543210');

    await b.agent.get(`/api/v1/contacts/${c.id}`).expect(404);
    await b.agent.patch(`/api/v1/contacts/${c.id}`).send({ firstName: 'Hacked' }).expect(404);
    await b.agent
      .post(`/api/v1/contacts/${c.id}/consents`)
      .send({ status: 'opted_out', categories: BOTH, source: 'other' })
      .expect(404);
    await b.agent.delete(`/api/v1/contacts/${c.id}`).expect(404);
    expect((await b.agent.get('/api/v1/contacts').expect(200)).body.meta.total).toBe(0);

    // The same number can exist independently in another business.
    await addContact(b, '9876543210');
    const still = await a.agent.get(`/api/v1/contacts/${c.id}`).expect(200);
    expect(still.body.firstName).toBeNull();
  });

  it('rejects malformed ids', async () => {
    const t = await tenant();
    await t.agent.get('/api/v1/contacts/not-a-uuid').expect(400);
  });

  it('changing the phone number resets consent to unknown', async () => {
    const t = await tenant();
    const c = await addContact(t, '9876543210', { consent: optIn });
    const updated = await t.agent
      .patch(`/api/v1/contacts/${c.id}`)
      .send({ phone: '9123456789' })
      .expect(200);
    expect(updated.body.phone).toBe('+919123456789');
    expect(statuses(updated.body)).toEqual(['unknown', 'unknown']);
    const detail = await t.agent.get(`/api/v1/contacts/${c.id}`).expect(200);
    expect(detail.body.consents[0]).toMatchObject({
      status: 'unknown',
      categories: BOTH,
      source: 'phone_changed',
    });

    const nameOnly = await t.agent
      .patch(`/api/v1/contacts/${c.id}`)
      .send({ firstName: 'Asha' })
      .expect(200);
    expect(statuses(nameOnly.body)).toEqual(['unknown', 'unknown']);
  });

  it('opt-out adds to the suppression list, survives deletion, and blocks opt-in on re-add', async () => {
    const t = await tenant();
    const c = await addContact(t, '9876543210', { consent: optIn });

    const out = await t.agent
      .post(`/api/v1/contacts/${c.id}/consents`)
      .send({
        status: 'opted_out',
        categories: BOTH,
        source: 'customer_request',
        proof: 'Asked at counter',
      })
      .expect(201);
    expect(out.body.suppressed).toBe(true);
    expect(statuses(out.body)).toEqual(['opted_out', 'opted_out']);
    expect(out.body.consents.map((x: { status: string }) => x.status)).toEqual([
      'opted_out',
      'opted_in',
    ]);

    await t.agent.delete(`/api/v1/contacts/${c.id}`).expect(204);
    const list = await t.agent.get('/api/v1/suppression-list').expect(200);
    expect(list.body.data.map((e: { phone: string }) => e.phone)).toEqual(['+919876543210']);

    const blocked = await t.agent
      .post('/api/v1/contacts')
      .send({ phone: '9876543210', consent: optIn })
      .expect(400);
    expect(blocked.body.fieldErrors.phone[0]).toMatch(/opt-out list/);

    const readded = await addContact(t, '9876543210');
    expect(statuses(readded)).toEqual(['opted_out', 'opted_out']);

    // Fresh, confirmed consent lifts the suppression.
    const back = await t.agent
      .post(`/api/v1/contacts/${readded.id}/consents`)
      .send({
        status: 'opted_in',
        categories: ['utility'],
        source: 'whatsapp_message',
        confirmed: true,
      })
      .expect(201);
    // Only the category they agreed to again comes back; marketing stays opted out.
    expect(back.body.suppressed).toBe(false);
    expect(statuses(back.body)).toEqual(['opted_out', 'opted_in']);
  });

  it('records consent per category: opting out of marketing alone keeps utility and no suppression', async () => {
    const t = await tenant();
    const c = await addContact(t, '9876543210', {
      consent: { ...optIn, categories: ['marketing'] },
    });
    expect(statuses(c)).toEqual(['opted_in', 'unknown']);

    const utility = await t.agent
      .post(`/api/v1/contacts/${c.id}/consents`)
      .send({ status: 'opted_in', categories: ['utility'], source: 'in_store', confirmed: true })
      .expect(201);
    expect(statuses(utility.body)).toEqual(['opted_in', 'opted_in']);

    const noPromos = await t.agent
      .post(`/api/v1/contacts/${c.id}/consents`)
      .send({ status: 'opted_out', categories: ['marketing'], source: 'customer_request' })
      .expect(201);
    expect(statuses(noPromos.body)).toEqual(['opted_out', 'opted_in']);
    expect(noPromos.body.suppressed).toBe(false);
    expect(noPromos.body.consents[0]).toMatchObject({
      status: 'opted_out',
      categories: ['marketing'],
    });

    // Withdrawing the last category puts the number on the opt-out list.
    const none = await t.agent
      .post(`/api/v1/contacts/${c.id}/consents`)
      .send({ status: 'opted_out', categories: ['utility'], source: 'customer_request' })
      .expect(201);
    expect(statuses(none.body)).toEqual(['opted_out', 'opted_out']);
    expect(none.body.suppressed).toBe(true);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { businessId: t.businessId, action: 'contact.opt_out', entityId: c.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.metadata).toEqual({ source: 'customer_request', categories: ['marketing'] });

    await t.agent
      .post(`/api/v1/contacts/${c.id}/consents`)
      .send({ status: 'opted_out', categories: [], source: 'customer_request' })
      .expect(400);
  });

  it('adding a number to the suppression list opts out the matching contact', async () => {
    const t = await tenant();
    const c = await addContact(t, '9876543210', { consent: optIn });
    const entry = await t.agent
      .post('/api/v1/suppression-list')
      .send({ phone: '+91 98765 43210', note: 'Complained' })
      .expect(201);
    expect(entry.body).toMatchObject({ phone: '+919876543210', reason: 'manual' });
    // Idempotent
    await t.agent.post('/api/v1/suppression-list').send({ phone: '9876543210' }).expect(201);

    const detail = await t.agent.get(`/api/v1/contacts/${c.id}`).expect(200);
    expect(detail.body.suppressed).toBe(true);
    expect(statuses(detail.body)).toEqual(['opted_out', 'opted_out']);
    expect(detail.body.consents[0]).toMatchObject({ status: 'opted_out', categories: BOTH });

    const other = await tenant();
    await other.agent.delete(`/api/v1/suppression-list/${entry.body.id}`).expect(404);
    await t.agent.delete(`/api/v1/suppression-list/${entry.body.id}`).expect(204);
    // Removing from the list does not silently opt them back in.
    const after = (await t.agent.get(`/api/v1/contacts/${c.id}`)).body;
    expect(after.suppressed).toBe(false);
    expect(statuses(after)).toEqual(['opted_out', 'opted_out']);
  });

  it('exports CSV with escaping and the active filters', async () => {
    const t = await tenant();
    await addContact(t, '9876543210', {
      firstName: '=HYPERLINK("http://evil")',
      lastName: 'Kumar, Jr',
    });
    await addContact(t, '9123456789', { firstName: 'Opted', consent: optIn });

    const res = await t.agent.get('/api/v1/contacts/export').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="contacts-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const lines = res.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe(
      'phone,first_name,last_name,email,marketing_consent,marketing_consent_at,utility_consent,utility_consent_at,source,groups,custom_fields,created_at',
    );
    expect(lines).toHaveLength(3);
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil"")","Kumar, Jr"`);

    const filtered = await t.agent
      .get('/api/v1/contacts/export?marketingConsent=opted_in')
      .expect(200);
    expect(filtered.text.trim().split('\r\n')).toHaveLength(2);
  });
});

describe('Contact groups (e2e)', () => {
  it('creates groups, manages members, filters contacts, and keeps contacts when a group is deleted', async () => {
    const t = await tenant();
    const c1 = await addContact(t, '9876543210');
    const c2 = await addContact(t, '9123456789');
    const group = (
      await t.agent
        .post('/api/v1/contact-groups')
        .send({ name: 'Batch A', description: 'Morning' })
        .expect(201)
    ).body;

    const dup = await t.agent.post('/api/v1/contact-groups').send({ name: 'Batch A' }).expect(409);
    expect(dup.body.fieldErrors.name).toEqual(['A group with this name already exists']);

    const added = await t.agent
      .post(`/api/v1/contact-groups/${group.id}/members`)
      .send({ contactIds: [c1.id, c2.id, c1.id] })
      .expect(201);
    expect(added.body).toEqual({ added: 2, ignored: 0 });

    const groups = await t.agent.get('/api/v1/contact-groups').expect(200);
    expect(groups.body).toEqual([expect.objectContaining({ name: 'Batch A', memberCount: 2 })]);

    const filtered = await t.agent.get(`/api/v1/contacts?groupId=${group.id}`).expect(200);
    expect(filtered.body.meta.total).toBe(2);
    expect(filtered.body.data[0].groups).toEqual([{ id: group.id, name: 'Batch A' }]);

    await t.agent
      .post(`/api/v1/contact-groups/${group.id}/members/remove`)
      .send({ contactIds: [c1.id] })
      .expect(200, { removed: 1 });
    await t.agent.patch(`/api/v1/contact-groups/${group.id}`).send({ name: 'Batch B' }).expect(200);
    await t.agent.delete(`/api/v1/contact-groups/${group.id}`).expect(204);
    expect((await t.agent.get('/api/v1/contacts')).body.meta.total).toBe(2);
  });

  it('can create a contact directly into a group', async () => {
    const t = await tenant();
    const group = (await t.agent.post('/api/v1/contact-groups').send({ name: 'VIP' }).expect(201))
      .body;
    const c = await addContact(t, '9876543210', { groupIds: [group.id] });
    expect(c.groups).toEqual([{ id: group.id, name: 'VIP' }]);
  });

  it('isolates tenants: foreign groups and contacts cannot be used', async () => {
    const a = await tenant();
    const b = await tenant();
    const aContact = await addContact(a, '9876543210');
    const aGroup = (
      await a.agent.post('/api/v1/contact-groups').send({ name: 'A only' }).expect(201)
    ).body;
    const bGroup = (
      await b.agent.post('/api/v1/contact-groups').send({ name: 'B only' }).expect(201)
    ).body;

    await b.agent.get(`/api/v1/contact-groups/${aGroup.id}`).expect(404);
    await b.agent
      .post(`/api/v1/contact-groups/${aGroup.id}/members`)
      .send({ contactIds: [aContact.id] })
      .expect(404);
    await b.agent.delete(`/api/v1/contact-groups/${aGroup.id}`).expect(404);

    // B cannot pull A's contact into B's group.
    const res = await b.agent
      .post(`/api/v1/contact-groups/${bGroup.id}/members`)
      .send({ contactIds: [aContact.id] })
      .expect(201);
    expect(res.body).toEqual({ added: 0, ignored: 1 });

    // B cannot create a contact into A's group.
    await b.agent
      .post('/api/v1/contacts')
      .send({ phone: '9123456789', consent: unknown, groupIds: [aGroup.id] })
      .expect(400);
  });
});

describe('Contact imports (e2e)', () => {
  const csv =
    'Sr No,Customer Name,Mobile Number,Course\n1,Aarav,98765 43210,NEET\n2,Diya,12345,JEE\n';

  it('uploads a CSV, previews with suggested mapping, and queues it on commit', async () => {
    const t = await tenant();
    importQueue.add.mockClear();
    const up = await t.agent
      .post('/api/v1/contacts/imports')
      .attach('file', Buffer.from(csv), 'students.csv')
      .expect(201);
    expect(up.body).toMatchObject({
      fileName: 'students.csv',
      headers: ['Sr No', 'Customer Name', 'Mobile Number', 'Course'],
      rowCount: 2,
      suggestedMapping: ['ignore', 'firstName', 'phone', 'ignore'],
    });
    expect(up.body.previewRows[0]).toEqual(['1', 'Aarav', '98765 43210', 'NEET']);

    const body = {
      columnMapping: ['ignore', 'firstName', 'phone', 'attribute'],
      consent: {
        status: 'opted_in',
        categories: ['marketing'],
        source: 'paper_form',
        confirmed: true,
      },
    };
    const committed = await t.agent
      .post(`/api/v1/contacts/imports/${up.body.id}/commit`)
      .send(body)
      .expect(202);
    expect(committed.body).toMatchObject({ id: up.body.id, status: 'queued' });
    expect(importQueue.add).toHaveBeenCalledWith(
      'import',
      { importId: up.body.id, businessId: t.businessId },
      { jobId: `import-${up.body.id}` },
    );

    // Double submit is rejected.
    await t.agent.post(`/api/v1/contacts/imports/${up.body.id}/commit`).send(body).expect(409);

    const recent = await t.agent.get('/api/v1/contacts/imports').expect(200);
    expect(recent.body.map((i: { id: string }) => i.id)).toEqual([up.body.id]);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'contact_import.commit', entityId: up.body.id },
    });
    expect(audit?.metadata).toMatchObject({
      consent: 'opted_in',
      consentSource: 'paper_form',
      consentCategories: ['marketing'],
    });
  });

  it('validates the commit: consent declaration and column count', async () => {
    const t = await tenant();
    const up = await t.agent
      .post('/api/v1/contacts/imports')
      .attach('file', Buffer.from(csv), 'c.csv')
      .expect(201);
    await t.agent
      .post(`/api/v1/contacts/imports/${up.body.id}/commit`)
      .send({
        columnMapping: ['ignore', 'firstName', 'phone', 'ignore'],
        consent: { status: 'opted_in' },
      })
      .expect(400);
    const mismatch = await t.agent
      .post(`/api/v1/contacts/imports/${up.body.id}/commit`)
      .send({ columnMapping: ['phone'], consent: { status: 'unknown' } })
      .expect(400);
    expect(mismatch.body.message).toMatch(/does not match/);
  });

  it('rejects unsupported or disguised files', async () => {
    const t = await tenant();
    const notExcel = await t.agent
      .post('/api/v1/contacts/imports')
      .attach('file', Buffer.from('a,b\n1,2'), 'x.xlsx')
      .expect(400);
    expect(notExcel.body.message).toMatch(/not a valid Excel/);
    await t.agent
      .post('/api/v1/contacts/imports')
      .attach('file', Buffer.from('x'), 'x.pdf')
      .expect(400);
    await t.agent.post('/api/v1/contacts/imports').expect(400);
  });

  it('rejects files over the size limit with 413', async () => {
    const t = await tenant();
    const big = Buffer.alloc(5 * 1024 * 1024 + 10, 'a');
    await t.agent.post('/api/v1/contacts/imports').attach('file', big, 'big.csv').expect(413);
  });

  it('isolates tenants', async () => {
    const a = await tenant();
    const b = await tenant();
    const up = await a.agent
      .post('/api/v1/contacts/imports')
      .attach('file', Buffer.from(csv), 'c.csv')
      .expect(201);
    await b.agent.get(`/api/v1/contacts/imports/${up.body.id}`).expect(404);
    await b.agent
      .post(`/api/v1/contacts/imports/${up.body.id}/commit`)
      .send({
        columnMapping: ['ignore', 'firstName', 'phone', 'ignore'],
        consent: { status: 'unknown' },
      })
      .expect(404);
  });
});

describe('Dashboard & profile (e2e)', () => {
  it('summarises contacts by consent and groups', async () => {
    const t = await tenant();
    await addContact(t, '9876543210', { consent: optIn });
    await addContact(t, '9123456789');
    const c = await addContact(t, '9988776655');
    await t.agent
      .post(`/api/v1/contacts/${c.id}/consents`)
      .send({ status: 'opted_out', categories: ['marketing'], source: 'customer_request' })
      .expect(201);
    await t.agent.post('/api/v1/contact-groups').send({ name: 'G' }).expect(201);

    const res = await t.agent.get('/api/v1/dashboard/summary').expect(200);
    expect(res.body).toEqual({
      contacts: {
        total: 3,
        addedLast7Days: 3,
        consent: {
          marketing: { optedIn: 1, optedOut: 1, unknown: 1 },
          utility: { optedIn: 1, optedOut: 0, unknown: 2 },
        },
      },
      groups: 1,
      campaigns: { total: 0 },
      messages: { sent: 0, delivered: 0, failed: 0 },
      recentCampaigns: [],
      whatsapp: {
        status: 'not_connected',
        displayPhoneNumber: null,
        isSimulated: false,
        approvedTemplates: 0,
      },
    });
  });

  it('updates the profile', async () => {
    const t = await tenant();
    const res = await t.agent
      .patch('/api/v1/users/me')
      .send({ fullName: 'Ramesh Kumar', phone: '+91 98765 43210' })
      .expect(200);
    expect(res.body).toMatchObject({ fullName: 'Ramesh Kumar', phone: '+919876543210' });
  });

  it('changes the password, keeping this session and revoking others', async () => {
    const t = await tenant();
    const other = request.agent(app.getHttpServer());
    await other
      .post('/api/v1/auth/login')
      .send({ email: t.email, password: 'secret123' })
      .expect(200);

    const wrong = await t.agent
      .post('/api/v1/users/me/password')
      .send({ currentPassword: 'nope1234', newPassword: 'newpass123' })
      .expect(400);
    expect(wrong.body.fieldErrors.currentPassword).toBeDefined();
    await t.agent
      .post('/api/v1/users/me/password')
      .send({ currentPassword: 'secret123', newPassword: 'secret123' })
      .expect(400);

    await t.agent
      .post('/api/v1/users/me/password')
      .send({ currentPassword: 'secret123', newPassword: 'newpass123' })
      .expect(204);
    await t.agent.post('/api/v1/auth/refresh').expect(200);
    await other.post('/api/v1/auth/refresh').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: t.email, password: 'newpass123' })
      .expect(200);
  });
});
