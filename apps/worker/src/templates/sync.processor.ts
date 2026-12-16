import type { Prisma, PrismaClient, WhatsAppAccount } from '@wa/db';
import {
  templateCategoryFromProvider,
  templateDecisionNotice,
  templateStatusFromProvider,
  type Notice,
  type TemplateStatus,
} from '@wa/shared';
import {
  WhatsAppApiError,
  type ProviderTemplate,
  type TokenCipher,
  type WhatsAppProvider,
} from '@wa/whatsapp';
import { noNotify, type Notify } from '../notify';
import { toTemplateRow } from './map';

export type SyncResult =
  | { outcome: 'synced'; templates: number; removed: number }
  | { outcome: 'skipped'; reason: string };

/**
 * Pulls the WABA's templates from WhatsApp and mirrors them locally. Templates missing
 * from the response are marked `deleted` (kept for campaign history, never sendable).
 * Templates created in this app are also checked one by one when the listing leaves them
 * out, which is how accounts that can't list templates (Meta's test accounts) learn of
 * Meta's review decision. Token problems flag the account instead of retrying; outages
 * throw so BullMQ retries.
 */
export async function syncTemplates(
  prisma: PrismaClient,
  /** Returns the client for the account's provider (Meta, mock or Wati). */
  providerFor: (account: WhatsAppAccount) => WhatsAppProvider,
  cipher: TokenCipher,
  accountId: string,
  businessId: string,
  notify: Notify = noNotify,
): Promise<SyncResult> {
  const account = await prisma.whatsAppAccount.findFirst({ where: { id: accountId, businessId } });
  if (!account) return { outcome: 'skipped', reason: 'account not found' };
  if (account.status === 'disconnected' || !account.accessTokenEncrypted) {
    return { outcome: 'skipped', reason: 'account disconnected' };
  }
  const provider = providerFor(account);
  const token = cipher.decrypt(account.accessTokenEncrypted);

  const fail = async (err: unknown): Promise<SyncResult> => {
    if (!(err instanceof WhatsAppApiError) || err.isRetryable) throw err;
    await prisma.whatsAppAccount.updateMany({
      where: { id: accountId, businessId },
      data: { status: err.isTokenError ? 'token_expired' : 'error', lastError: err.message },
    });
    return { outcome: 'skipped', reason: err.isTokenError ? 'token expired' : err.message };
  };

  // NULL: Meta's developer test accounts can send but won't list templates. The number stays
  // connected; admins add templates by hand or create them here.
  let listed: ProviderTemplate[] | null;
  try {
    listed = await provider.listTemplates(token, account.wabaId);
  } catch (err) {
    if (!(err instanceof WhatsAppApiError && err.isUnsupportedForAccount)) return fail(err);
    listed = null;
  }

  const now = new Date();
  // Review decisions seen by this sync are emailed (templates new to us are not).
  const notices: Notice[] = [];
  const decided = (
    before: TemplateStatus | undefined,
    after: TemplateStatus,
    t: { name: string; language: string; rejectedReason: string | null },
  ) => {
    if (before && before !== after && (after === 'approved' || after === 'rejected')) {
      notices.push(
        templateDecisionNotice({ ...t, approved: after === 'approved', reason: t.rejectedReason }),
      );
    }
  };
  const known = new Map(
    (
      await prisma.messageTemplate.findMany({
        where: { whatsappAccountId: accountId },
        select: { name: true, language: true, status: true },
      })
    ).map((t) => [`${t.name}|${t.language}`, t.status]),
  );
  if (listed) {
    const templates = listed;
    await prisma.$transaction(
      async (tx) => {
        for (const t of templates) {
          const row = {
            ...toTemplateRow(t),
            components: t.components as unknown as Prisma.InputJsonArray,
            lastSyncedAt: now,
          };
          await tx.messageTemplate.upsert({
            where: {
              whatsappAccountId_name_language: {
                whatsappAccountId: accountId,
                name: t.name,
                language: t.language,
              },
            },
            create: { ...row, businessId, whatsappAccountId: accountId },
            update: row,
          });
          decided(known.get(`${t.name}|${t.language}`), row.status, row);
        }
      },
      { timeout: 30_000 },
    );
  }

  let refreshed = 0;
  const gone: string[] = [];
  const unlisted = provider.getTemplateStatus
    ? await prisma.messageTemplate.findMany({
        where: {
          whatsappAccountId: accountId,
          submittedAt: { not: null },
          lastSyncedAt: { lt: now },
          status: { not: 'deleted' },
        },
        select: { id: true, providerTemplateId: true, name: true, language: true, status: true },
      })
    : [];
  for (const t of unlisted) {
    try {
      const s = await provider.getTemplateStatus!(token, t.providerTemplateId);
      const status = templateStatusFromProvider(s.status);
      await prisma.messageTemplate.update({
        where: { id: t.id },
        data: {
          status,
          providerStatus: s.status.toUpperCase(),
          category: templateCategoryFromProvider(s.category),
          rejectedReason: s.rejectedReason,
          lastSyncedAt: now,
        },
      });
      refreshed += 1;
      decided(t.status, status, { ...t, rejectedReason: s.rejectedReason });
    } catch (err) {
      if (err instanceof WhatsAppApiError && err.isNotFound) gone.push(t.id);
      // Meta won't look templates up by id here either: leave them as they are.
      else if (err instanceof WhatsAppApiError && err.isUnsupportedForAccount) break;
      else return fail(err);
    }
  }

  const removed = await prisma.$transaction(async (tx) => {
    // Unlisted templates created here are only removed once Meta says they no longer exist.
    const { count } = await tx.messageTemplate.updateMany({
      where: {
        whatsappAccountId: accountId,
        lastSyncedAt: { lt: now },
        status: { not: 'deleted' },
        OR: [...(listed ? [{ submittedAt: null }] : []), { id: { in: gone } }],
      },
      data: { status: 'deleted', providerStatus: 'DELETED' },
    });
    // A successful call proves the token works, so clear a previous error.
    await tx.whatsAppAccount.update({
      where: { id: accountId },
      data: {
        templatesSyncedAt: now,
        templatesNotListable: listed === null,
        ...(account.status === 'error' ? { status: 'connected', lastError: null } : {}),
      },
    });
    return count;
  });
  for (const notice of notices) await notify(businessId, notice);
  return { outcome: 'synced', templates: (listed?.length ?? 0) + refreshed, removed };
}
