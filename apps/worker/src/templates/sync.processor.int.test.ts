import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@wa/db';
import {
  MockWhatsAppProvider,
  WatiProvider,
  WhatsAppApiError,
  createTokenCipher,
  type ProviderTemplate,
  type WhatsAppProvider,
} from '@wa/whatsapp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syncTemplates } from './sync.processor';

config({ path: resolve(__dirname, '../../../../.env'), quiet: true });
const cipher = createTokenCipher(Buffer.alloc(32, 9).toString('base64'));
const mock = new MockWhatsAppProvider();
let prisma: PrismaClient;
let businessId: string;

beforeAll(async () => {
  prisma = createPrismaClient(process.env.DATABASE_URL_TEST!);
  const biz = await prisma.business.create({
    data: { name: 'Sync Test', slug: `sync-test-${Date.now()}`, category: 'retail' },
  });
  businessId = biz.id;
});

afterAll(async () => {
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

let n = 0;
async function account(
  token = 'EAA-valid-token',
  status: 'connected' | 'error' | 'disconnected' = 'connected',
) {
  n += 1;
  return prisma.whatsAppAccount.create({
    data: {
      businessId,
      wabaId: `9${Date.now()}${n}`,
      phoneNumberId: `8${Date.now()}${n}`,
      displayPhoneNumber: '+91 90000 00001',
      accessTokenEncrypted: status === 'disconnected' ? null : cipher.encrypt(token),
      status,
      isSimulated: true,
    },
  });
}

/** A provider whose template list is scripted per call. */
function scripted(...responses: Array<ProviderTemplate[] | Error>): WhatsAppProvider {
  return Object.assign(Object.create(mock) as WhatsAppProvider, {
    listTemplates: async () => {
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next ?? [];
    },
  });
}

describe('syncTemplates', () => {
  it('mirrors templates with mapped status, category and variables', async () => {
    const acc = await account();
    const result = await syncTemplates(prisma, () => mock, cipher, acc.id, businessId);
    expect(result).toEqual({ outcome: 'synced', templates: 6, removed: 0 });

    const rows = await prisma.messageTemplate.findMany({
      where: { whatsappAccountId: acc.id },
      orderBy: { name: 'asc' },
    });
    expect(rows.map((r) => [r.name, r.status, r.category])).toEqual([
      ['appointment_reminder', 'paused', 'utility'],
      ['festival_offer', 'approved', 'marketing'],
      ['festive_greeting', 'pending', 'marketing'],
      ['flash_sale_today', 'rejected', 'marketing'],
      ['new_batch_admissions', 'approved', 'marketing'],
      ['order_ready', 'approved', 'utility'],
    ]);
    const offer = rows.find((r) => r.name === 'festival_offer')!;
    expect(offer).toMatchObject({
      businessId,
      headerFormat: 'TEXT',
      variables: ['header.1', 'body.1', 'body.2', 'body.3', 'button.1.1'],
    });
    expect(rows.find((r) => r.name === 'order_ready')).toMatchObject({
      parameterFormat: 'named',
      variables: ['body.customer_name', 'body.order_id'],
    });
    expect(rows.find((r) => r.name === 'flash_sale_today')?.rejectedReason).toBe('INVALID_FORMAT');
    expect(
      (await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: acc.id } })).templatesSyncedAt,
    ).not.toBeNull();
  });

  it('updates changed templates and marks vanished ones deleted; re-sync is idempotent', async () => {
    const acc = await account();
    const [first, second] = await mock.listTemplates('t', acc.wabaId);
    const provider = scripted(
      [first!, second!],
      [{ ...first!, status: 'PAUSED' }],
      [{ ...first!, status: 'PAUSED' }],
    );

    await syncTemplates(prisma, () => provider, cipher, acc.id, businessId);
    expect(await syncTemplates(prisma, () => provider, cipher, acc.id, businessId)).toEqual({
      outcome: 'synced',
      templates: 1,
      removed: 1,
    });
    expect(await syncTemplates(prisma, () => provider, cipher, acc.id, businessId)).toEqual({
      outcome: 'synced',
      templates: 1,
      removed: 0,
    });

    const rows = await prisma.messageTemplate.findMany({
      where: { whatsappAccountId: acc.id },
      orderBy: { name: 'asc' },
    });
    expect(rows.map((r) => [r.name, r.status, r.providerStatus])).toEqual([
      [first!.name, 'paused', 'PAUSED'],
      [second!.name, 'deleted', 'DELETED'],
    ]);
  });

  it('emails review decisions it finds, but not templates seen for the first time', async () => {
    const acc = await account();
    const [t] = await mock.listTemplates('t', acc.wabaId);
    const pending = { ...t!, status: 'PENDING', rejectedReason: null };
    const provider = scripted(
      [pending, { ...t!, name: 'already_approved', status: 'APPROVED' }],
      [{ ...pending, status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' }],
    );
    const subjects: string[] = [];
    const notify = async (_b: string, n: { subject: string; lines: string[] }) => {
      subjects.push(n.subject);
      expect(n.lines).toContain('Reason given: INVALID_FORMAT');
    };
    await syncTemplates(prisma, () => provider, cipher, acc.id, businessId, notify);
    expect(subjects).toEqual([]);
    await syncTemplates(prisma, () => provider, cipher, acc.id, businessId, notify);
    expect(subjects).toEqual([`Template rejected: ${t!.name}`]);
  });

  it('flags an expired token instead of retrying', async () => {
    const acc = await account('EAA-expired-token');
    expect(await syncTemplates(prisma, () => mock, cipher, acc.id, businessId)).toEqual({
      outcome: 'skipped',
      reason: 'token expired',
    });
    expect(await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: acc.id } })).toMatchObject(
      {
        status: 'token_expired',
        lastError: expect.stringMatching(/expired/),
      },
    );
  });

  it('throws on outages so the job is retried, without touching the account', async () => {
    const acc = await account();
    const provider = scripted(new WhatsAppApiError('Could not reach WhatsApp.', { network: true }));
    await expect(syncTemplates(prisma, () => provider, cipher, acc.id, businessId)).rejects.toThrow(
      'Could not reach',
    );
    expect((await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: acc.id } })).status).toBe(
      'connected',
    );
  });

  it('clears a previous error after a successful sync', async () => {
    const acc = await account('EAA-valid-token', 'error');
    await syncTemplates(prisma, () => scripted([]), cipher, acc.id, businessId);
    expect(await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: acc.id } })).toMatchObject(
      { status: 'connected', lastError: null },
    );
  });

  it("keeps the number connected when WhatsApp won't list its templates, until a sync works", async () => {
    const acc = await account('EAA-valid-token', 'error');
    const unsupported = new WhatsAppApiError(
      'This API is not supported for this WhatsApp Business Account.',
      { httpStatus: 400, code: 100, subcode: 2388339 },
    );
    expect(
      await syncTemplates(prisma, () => scripted(unsupported), cipher, acc.id, businessId),
    ).toEqual({ outcome: 'synced', templates: 0, removed: 0 });
    expect(await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: acc.id } })).toMatchObject(
      {
        status: 'connected',
        lastError: null,
        templatesNotListable: true,
        templatesSyncedAt: expect.any(Date),
      },
    );
    await syncTemplates(prisma, () => scripted([]), cipher, acc.id, businessId);
    expect(
      (await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: acc.id } }))
        .templatesNotListable,
    ).toBe(false);
  });

  it('syncs a Wati account through its own provider', async () => {
    const acc = await account();
    await prisma.whatsAppAccount.update({
      where: { id: acc.id },
      data: { provider: 'wati', apiBaseUrl: 'https://live-mt-server.wati.io' },
    });
    const wati = new WatiProvider({
      host: 'https://live-mt-server.wati.io',
      fetch: (async () =>
        new Response(
          JSON.stringify({
            templates: [
              {
                id: 'w1',
                name: 'welcome',
                status: 'APPROVED',
                category: 'UTILITY',
                language_option: { value: 'en_US' },
                body: 'Hi {{name}}',
              },
            ],
            total: 1,
          }),
        )) as unknown as typeof fetch,
    });
    const seen: string[] = [];
    const result = await syncTemplates(
      prisma,
      (a) => (seen.push(a.provider), a.provider === 'wati' ? wati : mock),
      cipher,
      acc.id,
      businessId,
    );
    expect(result).toEqual({ outcome: 'synced', templates: 1, removed: 0 });
    expect(seen).toEqual(['wati']);
    expect(
      await prisma.messageTemplate.findFirst({ where: { whatsappAccountId: acc.id } }),
    ).toMatchObject({
      name: 'welcome',
      language: 'en_US',
      status: 'approved',
      category: 'utility',
      parameterFormat: 'named',
      variables: ['body.name'],
    });
  });

  it('skips disconnected and foreign accounts', async () => {
    const acc = await account('x', 'disconnected');
    expect(await syncTemplates(prisma, () => mock, cipher, acc.id, businessId)).toEqual({
      outcome: 'skipped',
      reason: 'account disconnected',
    });
    const live = await account();
    const other = await prisma.business.create({
      data: { name: 'Other', slug: `sync-other-${Date.now()}`, category: 'retail' },
    });
    try {
      expect(await syncTemplates(prisma, () => mock, cipher, live.id, other.id)).toEqual({
        outcome: 'skipped',
        reason: 'account not found',
      });
      expect(await prisma.messageTemplate.count({ where: { whatsappAccountId: live.id } })).toBe(0);
    } finally {
      await prisma.business.delete({ where: { id: other.id } });
    }
  });
  describe('templates created in the app', () => {
    const unsupported = () =>
      new WhatsAppApiError('This API is not supported for this WhatsApp Business Account.', {
        httpStatus: 400,
        code: 100,
        subcode: 2388339,
      });

    /** A template as the API stores it right after sending it to Meta for review. */
    async function submitted(accountId: string, name: string, providerTemplateId?: string) {
      const id =
        providerTemplateId ??
        (
          await mock.createTemplate('t', 'w', {
            name,
            language: 'en',
            category: 'UTILITY',
            components: [],
          })
        ).id;
      return prisma.messageTemplate.create({
        data: {
          businessId,
          whatsappAccountId: accountId,
          providerTemplateId: id,
          name,
          language: 'en',
          category: 'utility',
          status: 'pending',
          providerStatus: 'PENDING',
          components: [{ type: 'BODY', text: 'Hello' }],
          variables: [],
          lastSyncedAt: new Date(Date.now() - 60_000),
          submittedAt: new Date(Date.now() - 60_000),
        },
      });
    }
    const statusOf = async (id: string) =>
      (await prisma.messageTemplate.findUniqueOrThrow({ where: { id } })).status;

    it('checks templates the listing leaves out by id and records Meta’s decision', async () => {
      const acc = await account();
      const approved = await submitted(acc.id, 'order_update');
      const rejected = await submitted(acc.id, 'please_reject_me');
      expect(await syncTemplates(prisma, () => mock, cipher, acc.id, businessId)).toEqual({
        outcome: 'synced',
        templates: 8,
        removed: 0,
      });
      expect(await statusOf(approved.id)).toBe('approved');
      expect(
        await prisma.messageTemplate.findUniqueOrThrow({ where: { id: rejected.id } }),
      ).toMatchObject({
        status: 'rejected',
        providerStatus: 'REJECTED',
        rejectedReason: 'INVALID_FORMAT',
      });
    });

    it('refreshes them on accounts that cannot list templates, removing ones Meta no longer has', async () => {
      const acc = await account();
      const approved = await submitted(acc.id, 'welcome_note');
      const lost = await submitted(acc.id, 'lost_one', '424242');
      const manual = await prisma.messageTemplate.create({
        data: {
          businessId,
          whatsappAccountId: acc.id,
          providerTemplateId: `manual-${Date.now()}`,
          name: 'hello_world',
          language: 'en_US',
          category: 'utility',
          status: 'approved',
          providerStatus: 'APPROVED',
          components: [],
          variables: [],
          lastSyncedAt: new Date(Date.now() - 60_000),
        },
      });
      expect(
        await syncTemplates(prisma, () => scripted(unsupported()), cipher, acc.id, businessId),
      ).toEqual({ outcome: 'synced', templates: 1, removed: 1 });
      expect(await statusOf(approved.id)).toBe('approved');
      expect(await statusOf(lost.id)).toBe('deleted');
      expect(await statusOf(manual.id)).toBe('approved');
    });

    it('leaves them alone when Meta will not look templates up by id either', async () => {
      const acc = await account();
      const t = await submitted(acc.id, 'still_pending');
      const provider = Object.assign(scripted(unsupported()), {
        getTemplateStatus: async () => {
          throw unsupported();
        },
      });
      expect(await syncTemplates(prisma, () => provider, cipher, acc.id, businessId)).toEqual({
        outcome: 'synced',
        templates: 0,
        removed: 0,
      });
      expect(await statusOf(t.id)).toBe('pending');
      expect(
        (await prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: acc.id } })).status,
      ).toBe('connected');
    });
  });
});
