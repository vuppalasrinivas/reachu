import {
  ALL_CONSENT_CATEGORIES,
  consentColumns,
  consentFor,
  type ConsentCategory,
  type Prisma,
  type PrismaClient,
} from '@wa/db';
import { PLANS, effectivePlan, type CommitImportInput, type ImportIssue } from '@wa/shared';
import { prepareRows, type Candidate } from './prepare';

const CHUNK = 500;
const MAX_ISSUES = 1000;

/**
 * Applies a committed import. Safe to re-run: contacts are keyed by (business, phone),
 * creates skip duplicates and group membership uses skipDuplicates.
 *
 * Consent rules:
 * - New contacts are opted in to the categories the business declared and nothing more;
 *   other categories stay unknown.
 * - A number on the opt-out list is always imported as opted out of every category.
 * - An existing contact is only ever upgraded from unknown → opted_in, per declared category,
 *   never overridden.
 */
export async function processContactImport(
  prisma: PrismaClient,
  importId: string,
  businessId: string,
): Promise<void> {
  const record = await prisma.contactImport.findFirst({ where: { id: importId, businessId } });
  if (!record || record.status === 'completed') return;
  if (!record.rows || !record.options) throw new Error(`Import ${importId} has no rows or options`);

  await prisma.contactImport.update({
    where: { id: importId },
    data: { status: 'processing', startedAt: new Date(), processedCount: 0, failureReason: null },
  });

  const options = record.options as unknown as CommitImportInput;
  const headers = record.headers as string[];
  const rows = record.rows as string[][];
  const prepared = prepareRows(headers, rows, options.columnMapping, options.defaultCountry);
  const issues: ImportIssue[] = [...prepared.issues];
  const counts = { created: 0, updated: 0, skipped: prepared.duplicateCount };
  // The categories the business declared opt-in for; none when it declared no consent.
  const declared: ConsentCategory[] =
    options.consent.status === 'opted_in' ? (options.consent.categories ?? []) : [];
  const consentSource = options.consent.source ?? 'import';
  const consentProof = options.consent.proof || `Imported from ${record.fileName}`;

  for (let i = 0; i < prepared.candidates.length; i += CHUNK) {
    const chunk = prepared.candidates.slice(i, i + CHUNK);
    await applyChunk(prisma, {
      businessId,
      chunk,
      options,
      declared,
      consentSource,
      consentProof,
      userId: record.createdByUserId,
      counts,
      issues,
    });
    await prisma.contactImport.update({
      where: { id: importId },
      data: { processedCount: prepared.invalidCount + prepared.duplicateCount + i + chunk.length },
    });
  }

  issues.sort((a, b) => a.row - b.row);
  await prisma.contactImport.update({
    where: { id: importId },
    data: {
      status: 'completed',
      completedAt: new Date(),
      processedCount: rows.length,
      createdCount: counts.created,
      updatedCount: counts.updated,
      skippedCount: counts.skipped,
      invalidCount: prepared.invalidCount,
      issues: issues.slice(0, MAX_ISSUES) as unknown as Prisma.InputJsonArray,
      rows: null as unknown as Prisma.InputJsonValue, // data minimisation: raw rows are no longer needed
    },
  });
}

interface ChunkContext {
  businessId: string;
  chunk: Candidate[];
  options: CommitImportInput;
  declared: ConsentCategory[];
  consentSource: string;
  consentProof: string;
  userId: string | null;
  counts: { created: number; updated: number; skipped: number };
  issues: ImportIssue[];
}

async function applyChunk(prisma: PrismaClient, ctx: ChunkContext): Promise<void> {
  const { businessId, chunk, options, declared, counts, issues } = ctx;
  const phones = chunk.map((c) => c.e164);
  const [existingRows, suppressedRows] = await Promise.all([
    prisma.contact.findMany({
      where: { businessId, phoneE164: { in: phones } },
      select: {
        id: true,
        phoneE164: true,
        marketingConsent: true,
        utilityConsent: true,
        attributes: true,
      },
    }),
    prisma.suppressionEntry.findMany({
      where: { businessId, phoneE164: { in: phones } },
      select: { phoneE164: true },
    }),
  ]);
  const existing = new Map(existingRows.map((c) => [c.phoneE164, c]));
  const suppressed = new Set(suppressedRows.map((s) => s.phoneE164));

  const toCreate: (Candidate & { suppressed: boolean })[] = [];
  const toUpdate: {
    id: string;
    c: Candidate;
    /** Declared categories in which the contact had no consent yet. */
    upgrade: ConsentCategory[];
    attributes: Record<string, string>;
  }[] = [];
  const groupContactIds: string[] = [];

  for (const c of chunk) {
    const found = existing.get(c.e164);
    if (found) {
      groupContactIds.push(found.id);
      if (options.duplicatePolicy === 'skip') {
        counts.skipped++;
        issues.push({
          row: c.row,
          value: c.e164,
          reason: 'Already in your contacts, left unchanged',
          kind: 'skipped',
        });
      } else {
        const upgrade = suppressed.has(c.e164)
          ? []
          : declared.filter((cat) => consentFor(found, cat) === 'unknown');
        toUpdate.push({
          id: found.id,
          c,
          upgrade,
          attributes: { ...(found.attributes as Record<string, string>), ...c.attributes },
        });
      }
      continue;
    }
    const isSuppressed = suppressed.has(c.e164);
    if (isSuppressed) {
      issues.push({
        row: c.row,
        value: c.e164,
        reason: 'On your opt-out list, imported as opted out',
        kind: 'warning',
      });
    }
    toCreate.push({ ...c, suppressed: isSuppressed });
  }

  // New contacts past the plan's limit are left out and reported; updates are unaffected.
  const room = await contactRoom(prisma, businessId);
  for (const c of toCreate.splice(room)) {
    counts.skipped++;
    issues.push({
      row: c.row,
      value: c.e164,
      reason: 'Not imported: your plan’s contact limit is reached. Upgrade to add more.',
      kind: 'skipped',
    });
  }

  await prisma.$transaction(async (tx) => {
    const now = new Date();
    const created = toCreate.length
      ? await tx.contact.createManyAndReturn({
          data: toCreate.map((c) => ({
            businessId,
            phoneE164: c.e164,
            countryCode: c.country,
            firstName: c.firstName,
            lastName: c.lastName,
            email: c.email,
            attributes: c.attributes,
            ...(c.suppressed
              ? consentColumns(ALL_CONSENT_CATEGORIES, 'opted_out', now)
              : consentColumns(declared, 'opted_in', now)),
            source: 'import' as const,
          })),
          skipDuplicates: true, // another import may have created the same number meanwhile
          select: { id: true, phoneE164: true },
        })
      : [];
    const suppressedNew = new Set(toCreate.filter((c) => c.suppressed).map((c) => c.e164));
    counts.created += created.length;
    counts.skipped += toCreate.length - created.length;
    groupContactIds.push(...created.map((c) => c.id));

    const consents: Prisma.ContactConsentCreateManyInput[] = created
      .filter((c) => suppressedNew.has(c.phoneE164) || declared.length > 0)
      .map((c) =>
        suppressedNew.has(c.phoneE164)
          ? {
              businessId,
              contactId: c.id,
              status: 'opted_out' as const,
              categories: ALL_CONSENT_CATEGORIES,
              source: 'suppression_list',
              proof: null,
              recordedByUserId: ctx.userId,
              recordedAt: now,
            }
          : {
              businessId,
              contactId: c.id,
              status: 'opted_in' as const,
              categories: declared,
              source: ctx.consentSource,
              proof: ctx.consentProof,
              recordedByUserId: ctx.userId,
              recordedAt: now,
            },
      );

    for (const u of toUpdate) {
      await tx.contact.update({
        where: { id: u.id },
        data: {
          ...(u.c.firstName ? { firstName: u.c.firstName } : {}),
          ...(u.c.lastName ? { lastName: u.c.lastName } : {}),
          ...(u.c.email ? { email: u.c.email } : {}),
          attributes: u.attributes,
          ...consentColumns(u.upgrade, 'opted_in', now),
        },
      });
      if (u.upgrade.length) {
        consents.push({
          businessId,
          contactId: u.id,
          status: 'opted_in',
          categories: u.upgrade,
          source: ctx.consentSource,
          proof: ctx.consentProof,
          recordedByUserId: ctx.userId,
          recordedAt: now,
        });
      }
    }
    counts.updated += toUpdate.length;

    if (consents.length) await tx.contactConsent.createMany({ data: consents });
    if (options.groupId && groupContactIds.length) {
      await tx.contactGroupMember.createMany({
        data: groupContactIds.map((contactId) => ({
          groupId: options.groupId!,
          contactId,
          businessId,
        })),
        skipDuplicates: true,
      });
    }
  });
}

/** Called when the job has failed for the last time. */
export async function markImportFailed(prisma: PrismaClient, importId: string): Promise<void> {
  await prisma.contactImport.updateMany({
    where: { id: importId, status: { not: 'completed' } },
    data: {
      status: 'failed',
      completedAt: new Date(),
      failureReason: 'The import could not be completed. Please try again or contact support.',
    },
  });
}

/** How many more contacts the business's plan allows. */
async function contactRoom(prisma: PrismaClient, businessId: string): Promise<number> {
  const [subscription, used] = await Promise.all([
    prisma.subscription.findUnique({
      where: { businessId },
      select: { plan: true, status: true, currentPeriodEnd: true },
    }),
    prisma.contact.count({ where: { businessId } }),
  ]);
  return Math.max(0, PLANS[effectivePlan(subscription)].limits.contacts - used);
}
