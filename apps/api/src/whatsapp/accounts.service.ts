import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes, randomInt } from 'node:crypto';
import { Prisma, type WhatsAppAccount } from '@wa/db';
import type {
  EmbeddedSignupInput,
  ManualConnectInput,
  TemplateSyncJob,
  WatiConnectInput,
  WhatsAppAccountDto,
  WhatsAppConfigDto,
} from '@wa/shared';
import { parseWatiBaseUrl } from '@wa/shared';
import {
  MetaCloudProvider,
  WhatsAppApiError,
  createProviderForAccount,
  type PhoneNumberInfo,
  type TokenCipher,
  type WhatsAppProvider,
} from '@wa/whatsapp';
import type { Queue } from 'bullmq';
import { AuditService } from '../audit/audit.service';
import { PlansService } from '../plans/plans.service';
import type { AuthUser, RequestContext } from '../common/types';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { TEMPLATE_SYNC_QUEUE } from '../queue/queue.module';
import { toAccountDto } from './whatsapp.mapper';
import { TOKEN_CIPHER, WATI_PROVIDER_FACTORY, WHATSAPP_PROVIDER } from './whatsapp.tokens';

const withCount = {
  _count: { select: { templates: { where: { status: { not: 'deleted' } } } } },
} as const;

/** A business's own Meta app, when it connects with that app's token instead of ours. */
interface OwnApp {
  appId: string;
  appSecret: string;
}

function fieldError(field: string, message: string): BadRequestException {
  return new BadRequestException({ message, fieldErrors: { [field]: [message] } });
}

@Injectable()
export class WhatsAppAccountsService {
  private readonly logger = new Logger(WhatsAppAccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(WHATSAPP_PROVIDER) private readonly provider: WhatsAppProvider,
    @Inject(TOKEN_CIPHER) private readonly cipher: TokenCipher,
    @Inject(TEMPLATE_SYNC_QUEUE) private readonly syncQueue: Queue<TemplateSyncJob>,
    @Inject(ENV) private readonly env: Env,
    @Inject(WATI_PROVIDER_FACTORY) private readonly wati: (host: string) => WhatsAppProvider,
    private readonly plans: PlansService,
  ) {}

  config(): WhatsAppConfigDto {
    const { WHATSAPP_APP_ID, WHATSAPP_APP_SECRET, WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID } = this.env;
    const embedded =
      this.provider.kind === 'meta' &&
      WHATSAPP_APP_ID &&
      WHATSAPP_APP_SECRET &&
      WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID;
    return {
      provider: this.provider.kind === 'meta' ? 'meta' : 'mock',
      embeddedSignup: embedded
        ? {
            appId: WHATSAPP_APP_ID,
            configId: WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID,
            graphVersion: this.env.WHATSAPP_GRAPH_VERSION,
          }
        : null,
    };
  }

  async list(businessId: string): Promise<WhatsAppAccountDto[]> {
    const rows = await this.prisma.whatsAppAccount.findMany({
      where: { businessId },
      include: withCount,
      orderBy: [{ disconnectedAt: { sort: 'desc', nulls: 'first' } }, { connectedAt: 'desc' }],
    });
    return rows.map((r) => toAccountDto(r, this.env.WEB_APP_URL));
  }

  connectManual(
    actor: AuthUser,
    input: ManualConnectInput,
    ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    const { appId, appSecret, ...rest } = input;
    const ownApp = appId && appSecret ? { appId, appSecret } : null;
    return this.connect(actor, { ...rest, ownApp, expiresAt: null, method: 'manual' }, ctx);
  }

  async connectEmbedded(
    actor: AuthUser,
    input: EmbeddedSignupInput,
    ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    if (!this.config().embeddedSignup)
      throw new BadRequestException('Embedded Signup is not configured on this server');
    const { accessToken, expiresAt } = await this.call(
      () => this.provider.exchangeCode(input.code),
      {
        tokenField: 'code',
      },
    );
    return this.connect(
      actor,
      {
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        accessToken,
        expiresAt,
        ownApp: null,
        method: 'embedded_signup',
      },
      ctx,
    );
  }

  /**
   * Validates the credentials against WhatsApp, stores the token encrypted and queues a
   * template sync. A number connected to another business is refused. With ownApp, the token
   * belongs to the business's own Meta app: it is inspected with that app's credentials, and
   * that app is subscribed to the WABA so its webhooks start.
   */
  private async connect(
    actor: AuthUser,
    input: {
      wabaId: string;
      phoneNumberId: string;
      accessToken: string;
      expiresAt: Date | null;
      ownApp: OwnApp | null;
      method: 'manual' | 'embedded_signup';
    },
    ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    const { businessId } = actor;
    const { wabaId, phoneNumberId, accessToken, ownApp } = input;
    const existing = await this.prisma.whatsAppAccount.findUnique({ where: { phoneNumberId } });
    if (existing && existing.businessId !== businessId) throw this.takenError('phoneNumberId');

    const provider = ownApp ? this.ownAppProvider(ownApp) : this.provider;
    const tokenInfo = await this.call(
      () => provider.inspectToken(accessToken),
      ownApp ? { tokenField: 'appSecret' } : {},
    );
    if (tokenInfo && !tokenInfo.valid)
      throw fieldError('accessToken', 'This access token is invalid or has expired');
    if (ownApp && tokenInfo?.appId && tokenInfo.appId !== ownApp.appId)
      throw fieldError('appId', 'This access token was made for a different Meta app');
    const phone = await this.call(() => provider.getPhoneNumber(accessToken, phoneNumberId), {
      notFound: ['phoneNumberId', 'No phone number with this ID is visible to this token'],
    });
    const belongs = await this.call(
      () => provider.wabaHasPhoneNumber(accessToken, wabaId, phoneNumberId),
      {
        notFound: ['wabaId', 'No WhatsApp Business Account with this ID is visible to this token'],
      },
    );
    if (belongs === null) {
      // Meta doesn't list numbers for some accounts (its developer test account). The token can
      // see the number and numbers are unique per business, so connect; template sync uses the
      // WABA id and fails visibly if it is wrong.
      this.logger.warn(`Could not confirm that number ${phoneNumberId} belongs to WABA ${wabaId}`);
    } else if (!belongs)
      throw fieldError(
        'wabaId',
        'This phone number does not belong to that WhatsApp Business Account',
      );

    if (input.method === 'embedded_signup') {
      // Receive webhooks for this WABA, and register the number for the Cloud API if needed.
      // The two-step verification PIN is not stored; the business can reset it in WhatsApp Manager.
      await this.call(() => this.provider.subscribeApp(accessToken, wabaId));
      if (!phone.isCloudApiRegistered) {
        const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
        await this.call(() => this.provider.registerPhoneNumber(accessToken, phoneNumberId, pin));
      }
    } else if (ownApp) {
      // The token's app (theirs) must be subscribed to the WABA to send its webhooks.
      await this.call(() => provider.subscribeApp(accessToken, wabaId));
    }

    return this.save(
      actor,
      existing,
      {
        provider: this.provider.kind === 'mock' ? 'mock' : 'meta',
        apiBaseUrl: null,
        wabaId,
        phoneNumberId,
        phone,
        accessToken,
        tokenExpiresAt: tokenInfo?.expiresAt ?? input.expiresAt,
        ownApp,
        method: input.method,
        takenField: 'phoneNumberId',
      },
      ctx,
    );
  }

  /**
   * Connects a Wati workspace (its default WhatsApp channel). The key is checked by reading the
   * workspace's channels; only hosts under wati.io are ever called.
   */
  async connectWati(
    actor: AuthUser,
    input: WatiConnectInput,
    ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    const parsed = parseWatiBaseUrl(input.baseUrl);
    if (!parsed) throw fieldError('baseUrl', 'Paste the Base URL from Wati');
    const phoneNumberId = `wati:${parsed.tenantId}`;
    const existing = await this.prisma.whatsAppAccount.findUnique({ where: { phoneNumberId } });
    if (existing && existing.businessId !== actor.businessId) throw this.takenError('baseUrl');

    const phone = await this.call(
      () => this.wati(parsed.host).getPhoneNumber(input.apiKey, phoneNumberId),
      { tokenField: 'apiKey' },
    );
    return this.save(
      actor,
      existing,
      {
        provider: 'wati',
        apiBaseUrl: parsed.host,
        wabaId: parsed.tenantId,
        phoneNumberId,
        phone,
        accessToken: input.apiKey,
        tokenExpiresAt: null,
        ownApp: null,
        method: 'wati',
        takenField: 'baseUrl',
      },
      ctx,
    );
  }

  /** Stores (or refreshes) the account with its encrypted credential and queues a template sync. */
  private async save(
    actor: AuthUser,
    existing: WhatsAppAccount | null,
    input: {
      provider: 'meta' | 'mock' | 'wati';
      apiBaseUrl: string | null;
      wabaId: string;
      phoneNumberId: string;
      phone: PhoneNumberInfo;
      accessToken: string;
      tokenExpiresAt: Date | null;
      ownApp: OwnApp | null;
      method: string;
      takenField: string;
    },
    ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    const { businessId } = actor;
    const { phone, phoneNumberId, wabaId } = input;
    const now = new Date();
    const data = {
      provider: input.provider,
      apiBaseUrl: input.apiBaseUrl,
      wabaId,
      displayPhoneNumber: phone.displayPhoneNumber,
      verifiedName: phone.verifiedName,
      qualityRating: phone.qualityRating,
      messagingLimitTier: phone.messagingLimitTier,
      accessTokenEncrypted: this.cipher.encrypt(input.accessToken),
      tokenExpiresAt: input.tokenExpiresAt,
      ownAppId: input.ownApp?.appId ?? null,
      ownAppSecretEncrypted: input.ownApp ? this.cipher.encrypt(input.ownApp.appSecret) : null,
      // Kept across reconnects, so the business doesn't have to update its Meta app.
      webhookVerifyToken: input.ownApp
        ? (existing?.webhookVerifyToken ?? randomBytes(24).toString('base64url'))
        : (existing?.webhookVerifyToken ?? null),
      status: 'connected' as const,
      isSimulated: input.provider === 'mock',
      lastError: null,
      connectedAt: now,
      disconnectedAt: null,
      lastVerifiedAt: now,
    };

    // Simulated (demo) numbers are free; refreshing a connected number adds nothing.
    if (input.provider !== 'mock' && (!existing || existing.status === 'disconnected')) {
      await this.plans.assertCanAdd(businessId, 'whatsappNumbers');
    }

    let account: WhatsAppAccount;
    if (existing) {
      // Reconnect / token refresh. Scoped by business so a race can't take another tenant's row.
      const { count } = await this.prisma.whatsAppAccount.updateMany({
        where: { id: existing.id, businessId },
        data,
      });
      if (count === 0) throw this.takenError(input.takenField);
      account = await this.prisma.whatsAppAccount.findUniqueOrThrow({ where: { id: existing.id } });
    } else {
      try {
        account = await this.prisma.whatsAppAccount.create({
          data: { ...data, businessId, phoneNumberId },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
          throw this.takenError(input.takenField);
        throw err;
      }
    }

    await this.enqueueSync(account);
    await this.audit.record({
      action: 'whatsapp.connect',
      businessId,
      userId: actor.userId,
      entityType: 'whatsapp_account',
      entityId: account.id,
      metadata: {
        method: input.method,
        provider: input.provider,
        wabaId,
        phoneNumberId,
        simulated: account.isSimulated,
        reconnect: Boolean(existing),
        ownApp: Boolean(input.ownApp),
      },
      context: ctx,
    });
    return this.get(businessId, account.id);
  }

  /** Re-checks the token and refreshes the number's details from WhatsApp. */
  async verify(actor: AuthUser, id: string, ctx: RequestContext): Promise<WhatsAppAccountDto> {
    const account = await this.find(actor.businessId, id);
    const token = this.tokenOf(account);
    const provider = this.providerFor(account);
    let update: Prisma.WhatsAppAccountUpdateManyMutationInput;
    try {
      const info = await provider.inspectToken(token);
      if (info && !info.valid) {
        update = {
          status: 'token_expired',
          lastError: 'The access token is no longer valid. Reconnect this number.',
        };
      } else {
        const phone = await provider.getPhoneNumber(token, account.phoneNumberId);
        update = {
          status: 'connected',
          lastError: null,
          displayPhoneNumber: phone.displayPhoneNumber,
          verifiedName: phone.verifiedName,
          qualityRating: phone.qualityRating,
          messagingLimitTier: phone.messagingLimitTier,
          tokenExpiresAt: info?.expiresAt ?? account.tokenExpiresAt,
        };
      }
    } catch (err) {
      if (!(err instanceof WhatsAppApiError)) throw err;
      // Provider unreachable: report it, but don't flag the account for a temporary outage.
      if (err.isRetryable) throw new BadGatewayException(err.message);
      update = { status: err.isTokenError ? 'token_expired' : 'error', lastError: err.message };
    }
    await this.prisma.whatsAppAccount.updateMany({
      where: { id, businessId: actor.businessId },
      data: { ...update, lastVerifiedAt: new Date() },
    });
    await this.audit.record({
      action: 'whatsapp.verify',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'whatsapp_account',
      entityId: id,
      metadata: { status: update.status as string },
      context: ctx,
    });
    return this.get(actor.businessId, id);
  }

  async syncTemplates(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    const account = await this.find(actor.businessId, id);
    if (account.status !== 'connected' && account.status !== 'error') {
      throw new ConflictException('Reconnect this number before syncing templates');
    }
    await this.enqueueSync(account);
    await this.audit.record({
      action: 'whatsapp.template_sync',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'whatsapp_account',
      entityId: id,
      context: ctx,
    });
  }

  /** Wipes the stored token. Templates are kept for campaign history. */
  async disconnect(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    await this.find(actor.businessId, id);
    await this.prisma.whatsAppAccount.updateMany({
      where: { id, businessId: actor.businessId },
      data: {
        status: 'disconnected',
        accessTokenEncrypted: null,
        ownAppSecretEncrypted: null,
        tokenExpiresAt: null,
        lastError: null,
        disconnectedAt: new Date(),
      },
    });
    await this.audit.record({
      action: 'whatsapp.disconnect',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'whatsapp_account',
      entityId: id,
      context: ctx,
    });
  }

  async get(businessId: string, id: string): Promise<WhatsAppAccountDto> {
    const row = await this.prisma.whatsAppAccount.findFirst({
      where: { id, businessId },
      include: withCount,
    });
    if (!row) throw new NotFoundException('WhatsApp number not found');
    return toAccountDto(row, this.env.WEB_APP_URL);
  }

  private async find(businessId: string, id: string): Promise<WhatsAppAccount> {
    const row = await this.prisma.whatsAppAccount.findFirst({ where: { id, businessId } });
    if (!row) throw new NotFoundException('WhatsApp number not found');
    return row;
  }

  /**
   * Each account uses the provider it was connected with; one connected through its own Meta
   * app uses that app's credentials (token inspection, media uploads).
   */
  providerFor(account: WhatsAppAccount): WhatsAppProvider {
    if (account.provider === 'wati') return this.wati(account.apiBaseUrl ?? '');
    if (account.provider === 'meta' && account.ownAppId && account.ownAppSecretEncrypted) {
      return this.ownAppProvider({
        appId: account.ownAppId,
        appSecret: this.cipher.decrypt(account.ownAppSecretEncrypted),
      });
    }
    if (account.provider === this.provider.kind) return this.provider;
    return createProviderForAccount(account, this.env);
  }

  /** Meta's API with the business's own app credentials. Demo (mock) servers stay simulated. */
  private ownAppProvider(app: OwnApp): WhatsAppProvider {
    if (this.provider.kind !== 'meta') return this.provider;
    return new MetaCloudProvider({
      graphVersion: this.env.WHATSAPP_GRAPH_VERSION,
      appId: app.appId,
      appSecret: app.appSecret,
    });
  }

  tokenOf(account: WhatsAppAccount): string {
    if (account.status === 'disconnected' || !account.accessTokenEncrypted) {
      throw new ConflictException('This number is disconnected. Connect it again first.');
    }
    return this.cipher.decrypt(account.accessTokenEncrypted);
  }

  private async enqueueSync(account: WhatsAppAccount): Promise<void> {
    await this.syncQueue.add(
      'sync',
      { accountId: account.id, businessId: account.businessId },
      { deduplication: { id: `template-sync-${account.id}` } },
    );
  }

  private takenError(field: string): ConflictException {
    const message = 'This number is already connected to another business on this platform';
    return new ConflictException({ message, fieldErrors: { [field]: [message] } });
  }

  /** Runs a provider call during connect, turning WhatsApp errors into form-friendly responses. */
  private async call<T>(
    fn: () => Promise<T>,
    opts: { tokenField?: string; notFound?: [field: string, message: string] } = {},
  ): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof WhatsAppApiError)) throw err;
      // Provider error text is safe to log (never contains the token) and is the only way to
      // tell, e.g., a wrong id from missing access: both are Graph code 100.
      const d = err.details;
      this.logger.warn(
        `Provider error during connect: code=${d.code ?? '-'} subcode=${d.subcode ?? '-'} http=${d.httpStatus ?? '-'} trace=${d.fbtraceId ?? '-'}: ${err.message}`,
      );
      if (err.isTokenError) {
        const field = opts.tokenField ?? 'accessToken';
        const messages: Record<string, string> = {
          code: 'The signup session expired. Please try again.',
          appSecret:
            'Meta did not accept this App ID and App secret. Copy both from App settings → Basic.',
          apiKey: 'Wati did not accept this API key. Copy a current key from Wati → Developers.',
        };
        throw fieldError(field, messages[field] ?? 'This access token is invalid or has expired');
      }
      if (err.isNotFound && opts.notFound) throw fieldError(...opts.notFound);
      if (err.isRetryable) throw new BadGatewayException(err.message);
      throw new BadRequestException(`Could not connect: ${err.message}`);
    }
  }
}
