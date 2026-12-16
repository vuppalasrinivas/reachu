import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@wa/db';
import type { CommitImportInput, ImportIssue } from '@wa/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processContactImport } from './import.processor';

config({ path: resolve(__dirname, '../../../../.env'), quiet: true });
let prisma: PrismaClient;
let businessId: string;
let otherBusinessId: string;
let userId: string;

const headers = ['Name', 'Mobile', 'Course'];
const optIn: CommitImportInput['consent'] = {
  status: 'opted_in',
  categories: ['marketing'],
  source: 'paper_form',
  confirmed: true,
};

async function createImport(
  rows: string[][],
  options: Partial<CommitImportInput> = {},
  bid = businessId,
) {
  return prisma.contactImport.create({
    data: {
      businessId: bid,
      createdByUserId: userId,
      fileName: 'students.csv',
      status: 'queued',
      headers,
      rows,
      rowCount: rows.length,
      options: {
        columnMapping: ['firstName', 'phone', 'attribute'],
        defaultCountry: 'IN',
        consent: { status: 'unknown' },
        duplicatePolicy: 'skip',
        ...options,
      },
    },
  });
}

beforeAll(async () => {
  prisma = createPrismaClient(process.env.DATABASE_URL_TEST!);
  const user = await prisma.user.create({
    data: { email: `worker-${Date.now()}@example.com`, fullName: 'Worker Test', passwordHash: 'x' },
  });
  userId = user.id;
});

beforeEach(async () => {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  businessId = (
    await prisma.business.create({ data: { name: 'Coaching', slug: `coaching-${stamp}` } })
  ).id;
  otherBusinessId = (
    await prisma.business.create({ data: { name: 'Other', slug: `other-${stamp}` } })
  ).id;
});

afterAll(async () => {
  await prisma.business.deleteMany({ where: { name: { in: ['Coaching', 'Other'] } } });
  await prisma.user.delete({ where: { id: userId } });
  await prisma.$disconnect();
});

describe('processContactImport', () => {
  it('creates contacts with declared consent evidence, reports issues and clears raw rows', async () => {
    const imp = await createImport(
      [
        ['Aarav', '98765 43210', 'NEET'],
        ['Diya', '+91 91234 56789', ''],
        ['Bad', '12345', ''],
        ['Aarav again', '09876543210', ''],
      ],
      { consent: { ...optIn, proof: 'Admission register 2026' } },
    );

    await processContactImport(prisma, imp.id, businessId);

    const done = await prisma.contactImport.findUniqueOrThrow({ where: { id: imp.id } });
    expect(done).toMatchObject({
      status: 'completed',
      rows: null,
      processedCount: 4,
      createdCount: 2,
      updatedCount: 0,
      skippedCount: 1,
      invalidCount: 1,
    });
    expect((done.issues as unknown as ImportIssue[]).map((i) => [i.row, i.kind])).toEqual([
      [4, 'invalid'],
      [5, 'duplicate'],
    ]);

    const aarav = await prisma.contact.findUniqueOrThrow({
      where: { businessId_phoneE164: { businessId, phoneE164: '+919876543210' } },
      include: { consents: true },
    });
    expect(aarav).toMatchObject({
      firstName: 'Aarav',
      source: 'import',
      marketingConsent: 'opted_in',
      utilityConsent: 'unknown', // only what was declared
      attributes: { course: 'NEET' },
    });
    expect(aarav.consents).toEqual([
      expect.objectContaining({
        status: 'opted_in',
        categories: ['marketing'],
        source: 'paper_form',
        proof: 'Admission register 2026',
        recordedByUserId: userId,
      }),
    ]);
  });

  it('never implies consent: "unknown" creates no consent records', async () => {
    const imp = await createImport([['A', '9876543210', '']]);
    await processContactImport(prisma, imp.id, businessId);
    const c = await prisma.contact.findFirstOrThrow({
      where: { businessId },
      include: { consents: true },
    });
    expect(c).toMatchObject({ marketingConsent: 'unknown', utilityConsent: 'unknown' });
    expect(c.consents).toEqual([]);
  });

  it('imports numbers on the opt-out list as opted out even when opt-in was declared', async () => {
    await prisma.suppressionEntry.create({
      data: { businessId, phoneE164: '+919876543210', reason: 'manual' },
    });
    const imp = await createImport([['A', '9876543210', '']], { consent: optIn });
    await processContactImport(prisma, imp.id, businessId);

    const c = await prisma.contact.findFirstOrThrow({ where: { businessId } });
    expect(c).toMatchObject({ marketingConsent: 'opted_out', utilityConsent: 'opted_out' });
    const done = await prisma.contactImport.findUniqueOrThrow({ where: { id: imp.id } });
    expect((done.issues as unknown as ImportIssue[])[0]).toMatchObject({ kind: 'warning' });
  });

  it('skip policy leaves existing contacts untouched but still adds them to the group', async () => {
    const existing = await prisma.contact.create({
      data: {
        businessId,
        phoneE164: '+919876543210',
        firstName: 'Original',
      },
    });
    const group = await prisma.contactGroup.create({ data: { businessId, name: 'Batch A' } });
    const imp = await createImport([['Changed', '9876543210', 'JEE']], {
      consent: optIn,
      groupId: group.id,
    });

    await processContactImport(prisma, imp.id, businessId);

    const after = await prisma.contact.findUniqueOrThrow({ where: { id: existing.id } });
    expect(after).toMatchObject({
      firstName: 'Original',
      marketingConsent: 'unknown',
      attributes: {},
    });
    expect(await prisma.contactGroupMember.count({ where: { groupId: group.id } })).toBe(1);
    expect(await prisma.contactImport.findUniqueOrThrow({ where: { id: imp.id } })).toMatchObject({
      skippedCount: 1,
      createdCount: 0,
    });
  });

  it('update policy fills in details and upgrades unknown → opted_in, but never overrides an opt-out', async () => {
    await prisma.contact.createMany({
      data: [
        {
          businessId,
          phoneE164: '+919876543210',
          firstName: 'Old',
          utilityConsent: 'opted_out',
          attributes: { city: 'Pune' },
        },
        {
          businessId,
          phoneE164: '+919123456789',
          marketingConsent: 'opted_out',
          utilityConsent: 'opted_out',
        },
      ],
    });
    const imp = await createImport(
      [
        ['New', '9876543210', 'NEET'],
        ['X', '9123456789', ''],
      ],
      { consent: { ...optIn, categories: ['marketing', 'utility'] }, duplicatePolicy: 'update' },
    );

    await processContactImport(prisma, imp.id, businessId);

    const upgraded = await prisma.contact.findUniqueOrThrow({
      where: { businessId_phoneE164: { businessId, phoneE164: '+919876543210' } },
      include: { consents: true },
    });
    expect(upgraded).toMatchObject({
      firstName: 'New',
      marketingConsent: 'opted_in',
      utilityConsent: 'opted_out', // an opt-out is never overridden by an import
      attributes: { city: 'Pune', course: 'NEET' },
    });
    expect(upgraded.consents).toEqual([
      expect.objectContaining({ status: 'opted_in', categories: ['marketing'] }),
    ]);

    const stillOut = await prisma.contact.findUniqueOrThrow({
      where: { businessId_phoneE164: { businessId, phoneE164: '+919123456789' } },
    });
    expect(stillOut).toMatchObject({ marketingConsent: 'opted_out', utilityConsent: 'opted_out' });
  });

  it('only touches the importing business (same number elsewhere is unaffected)', async () => {
    await prisma.contact.create({
      data: { businessId: otherBusinessId, phoneE164: '+919876543210', firstName: 'Theirs' },
    });
    const imp = await createImport([['Mine', '9876543210', '']]);
    await processContactImport(prisma, imp.id, businessId);

    expect(
      await prisma.contact.count({
        where: { phoneE164: '+919876543210', businessId: { in: [businessId, otherBusinessId] } },
      }),
    ).toBe(2);
    const theirs = await prisma.contact.findFirstOrThrow({
      where: { businessId: otherBusinessId },
    });
    expect(theirs.firstName).toBe('Theirs');
  });

  it('ignores an import id that belongs to another business', async () => {
    const imp = await createImport([['A', '9876543210', '']], {}, otherBusinessId);
    await processContactImport(prisma, imp.id, businessId);
    expect((await prisma.contactImport.findUniqueOrThrow({ where: { id: imp.id } })).status).toBe(
      'queued',
    );
  });

  it('stops at the plan’s contact limit and reports the rows left out', async () => {
    // Starter allows 500: fill 498, then import 4 new numbers.
    await prisma.contact.createMany({
      data: Array.from({ length: 498 }, (_, i) => ({
        businessId,
        phoneE164: `+9170000${String(i).padStart(5, '0')}`,
        countryCode: 'IN',
      })),
    });
    const rows = ['9876543210', '9876543211', '9876543212', '9876543213'].map((p) => ['A', p, '']);
    const imp = await createImport(rows);
    await processContactImport(prisma, imp.id, businessId);

    const done = await prisma.contactImport.findUniqueOrThrow({ where: { id: imp.id } });
    expect(done).toMatchObject({ status: 'completed', createdCount: 2, skippedCount: 2 });
    const limited = (done.issues as unknown as ImportIssue[]).filter((i) =>
      i.reason.includes('contact limit'),
    );
    expect(limited.map((i) => i.row)).toHaveLength(2);
    expect(await prisma.contact.count({ where: { businessId } })).toBe(500);
  });

  it('uses the paid plan’s limit while its subscription is active', async () => {
    await prisma.contact.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({
        businessId,
        phoneE164: `+9170000${String(i).padStart(5, '0')}`,
        countryCode: 'IN',
      })),
    });
    await prisma.subscription.create({
      data: {
        businessId,
        plan: 'growth',
        status: 'active',
        gatewaySubscriptionId: `reachu_test_${businessId}`,
      },
    });
    const imp = await createImport([['A', '9876543210', '']]);
    await processContactImport(prisma, imp.id, businessId);
    expect(await prisma.contact.count({ where: { businessId } })).toBe(501);
  });

  it('is idempotent: re-running a completed import does nothing', async () => {
    const imp = await createImport([['A', '9876543210', '']]);
    await processContactImport(prisma, imp.id, businessId);
    await processContactImport(prisma, imp.id, businessId);
    expect(await prisma.contact.count({ where: { businessId } })).toBe(1);
  });
});
