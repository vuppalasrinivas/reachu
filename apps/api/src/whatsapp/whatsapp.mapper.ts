import type { MessageTemplate, WhatsAppAccount } from '@wa/db';
import type { MessageTemplateDto, TemplateComponent, WhatsAppAccountDto } from '@wa/shared';

/** Where a business's own Meta app sends its webhooks (see WebhooksController). */
export function ownAppWebhookUrl(appUrl: string, accountId: string): string {
  return `${appUrl.replace(/\/+$/, '')}/api/v1/webhooks/whatsapp/accounts/${accountId}`;
}

/**
 * The encrypted token and app secret are deliberately absent: they never leave the server.
 * appUrl is the public app URL (WEB_APP_URL), which also serves the API.
 */
export function toAccountDto(
  a: WhatsAppAccount & { _count?: { templates: number } },
  appUrl: string,
): WhatsAppAccountDto {
  return {
    id: a.id,
    provider: a.provider,
    apiHost: a.apiBaseUrl,
    wabaId: a.wabaId,
    phoneNumberId: a.phoneNumberId,
    displayPhoneNumber: a.displayPhoneNumber,
    verifiedName: a.verifiedName,
    status: a.status,
    qualityRating: a.qualityRating,
    messagingLimitTier: a.messagingLimitTier,
    isSimulated: a.isSimulated,
    lastError: a.lastError,
    tokenExpiresAt: a.tokenExpiresAt?.toISOString() ?? null,
    connectedAt: a.connectedAt.toISOString(),
    lastVerifiedAt: a.lastVerifiedAt?.toISOString() ?? null,
    templatesSyncedAt: a.templatesSyncedAt?.toISOString() ?? null,
    templateCount: a._count?.templates ?? 0,
    templatesNotListable: a.templatesNotListable,
    ownApp:
      a.ownAppId && a.webhookVerifyToken
        ? {
            appId: a.ownAppId,
            webhookUrl: ownAppWebhookUrl(appUrl, a.id),
            verifyToken: a.webhookVerifyToken,
          }
        : null,
  };
}

/** providerTemplateId of hand-added templates (Meta's ids are digits). */
export const MANUAL_TEMPLATE_PREFIX = 'manual-';

export const templateInclude = {
  account: { select: { displayPhoneNumber: true, isSimulated: true } },
} as const;

export function toTemplateDto(
  t: MessageTemplate & { account: { displayPhoneNumber: string; isSimulated: boolean } },
): MessageTemplateDto {
  return {
    id: t.id,
    accountId: t.whatsappAccountId,
    displayPhoneNumber: t.account.displayPhoneNumber,
    isSimulated: t.account.isSimulated,
    name: t.name,
    language: t.language,
    category: t.category,
    status: t.status,
    providerStatus: t.providerStatus,
    parameterFormat: t.parameterFormat === 'named' ? 'named' : 'positional',
    headerFormat: t.headerFormat,
    components: t.components as unknown as TemplateComponent[],
    variables: t.variables,
    rejectedReason: t.rejectedReason,
    lastSyncedAt: t.lastSyncedAt.toISOString(),
    isManual: t.providerTemplateId.startsWith(MANUAL_TEMPLATE_PREFIX),
    submittedAt: t.submittedAt?.toISOString() ?? null,
  };
}
