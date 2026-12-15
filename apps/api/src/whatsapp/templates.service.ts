import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@wa/db';
import {
  TEMPLATE_HEADER_MEDIA,
  buildTemplateComponents,
  extractVariables,
  manualTemplateComponents,
  templateCategoryFromProvider,
  templateStatusFromProvider,
  type CreateTemplateInput,
  type DeleteTemplatesResultDto,
  type ListTemplatesQuery,
  type ManualTemplateInput,
  type MessageTemplateDto,
} from '@wa/shared';
import { WhatsAppApiError } from '@wa/whatsapp';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsAppAccountsService } from './accounts.service';
import { MANUAL_TEMPLATE_PREFIX, templateInclude, toTemplateDto } from './whatsapp.mapper';

@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounts: WhatsAppAccountsService,
  ) {}

  /**
   * Creates a template in Meta for review and mirrors it locally as pending. Media headers
   * first upload their sample file. Template sync later picks up Meta's decision.
   */
  async create(
    actor: AuthUser,
    input: CreateTemplateInput,
    sample: { buffer: Buffer; mimetype: string; originalname: string; size: number } | undefined,
    ctx: RequestContext,
  ): Promise<MessageTemplateDto> {
    const { businessId } = actor;
    const account = await this.prisma.whatsAppAccount.findFirst({
      where: { id: input.accountId, businessId, status: { not: 'disconnected' } },
    });
    if (!account) {
      throw new BadRequestException({
        message: 'WhatsApp number not found',
        fieldErrors: { accountId: ['Choose a connected WhatsApp number'] },
      });
    }
    const provider = this.accounts.providerFor(account);
    if (!provider.createTemplate || !provider.uploadTemplateMedia) {
      throw new ConflictException(
        'Templates for Wati numbers are created in Wati. Sync to bring them in.',
      );
    }
    const taken = await this.prisma.messageTemplate.findFirst({
      where: { whatsappAccountId: account.id, name: input.name, language: input.language },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException({
        message: 'This number already has a template with that name and language',
        fieldErrors: { name: ['Already used for this language. Choose another name.'] },
      });
    }

    const media =
      input.headerFormat === 'text' || input.headerFormat === 'none'
        ? null
        : TEMPLATE_HEADER_MEDIA[input.headerFormat];
    if (media) {
      const problem = !sample
        ? `Add a sample ${input.headerFormat} for the reviewers`
        : !(media.mimeTypes as readonly string[]).includes(sample.mimetype)
          ? `Use a ${media.hint.split(',')[0]} file`
          : sample.size > media.maxBytes
            ? `The file is too large (${media.hint})`
            : null;
      if (problem) {
        throw new BadRequestException({
          message: problem,
          fieldErrors: { headerSample: [problem] },
        });
      }
    }

    const token = this.accounts.tokenOf(account);
    const handle =
      media && sample
        ? await this.call(() =>
            provider.uploadTemplateMedia!(token, {
              bytes: sample.buffer,
              mimeType: sample.mimetype,
              fileName: sample.originalname || `sample.${input.headerFormat}`,
            }),
          )
        : undefined;
    const components = buildTemplateComponents(input, handle);
    const created = await this.call(() =>
      provider.createTemplate!(token, account.wabaId, {
        name: input.name,
        language: input.language,
        category: input.category === 'marketing' ? 'MARKETING' : 'UTILITY',
        components,
      }),
    );

    const now = new Date();
    const row = {
      providerTemplateId: created.id,
      // Meta may move a template to another category when it accepts it.
      category: templateCategoryFromProvider(created.category),
      status: templateStatusFromProvider(created.status),
      providerStatus: created.status.toUpperCase(),
      components: components as unknown as Prisma.InputJsonArray,
      parameterFormat: 'positional',
      variables: extractVariables(components).map((v) => v.key),
      headerFormat: input.headerFormat === 'none' ? null : input.headerFormat.toUpperCase(),
      rejectedReason: null,
      lastSyncedAt: now,
      submittedAt: now,
    };
    // Upsert: a sync running at this moment may already have brought the new template in.
    const saved = await this.prisma.messageTemplate.upsert({
      where: {
        whatsappAccountId_name_language: {
          whatsappAccountId: account.id,
          name: input.name,
          language: input.language,
        },
      },
      create: {
        ...row,
        businessId,
        whatsappAccountId: account.id,
        name: input.name,
        language: input.language,
      },
      update: row,
      include: templateInclude,
    });
    await this.audit.record({
      action: 'template.submit',
      businessId,
      userId: actor.userId,
      entityType: 'template',
      entityId: saved.id,
      metadata: {
        accountId: account.id,
        name: input.name,
        language: input.language,
        category: input.category,
      },
      context: ctx,
    });
    return toTemplateDto(saved);
  }

  /**
   * Deletes templates one by one and reports which were kept and why. Synced templates are
   * deleted in Meta, then marked deleted here (campaign history keeps them). Hand-added ones,
   * and those of Wati or disconnected numbers, are only removed here: outright unless a
   * campaign used them. Templates used by a campaign that may still send are always kept.
   */
  async deleteMany(
    actor: AuthUser,
    ids: string[],
    ctx: RequestContext,
  ): Promise<DeleteTemplatesResultDto> {
    const { businessId } = actor;
    const rows = await this.prisma.messageTemplate.findMany({
      where: { id: { in: ids }, businessId, status: { not: 'deleted' } },
      include: {
        account: true,
        _count: { select: { campaigns: true } },
        campaigns: {
          where: { status: { in: ['scheduled', 'queued', 'sending', 'paused'] } },
          select: { id: true },
          take: 1,
        },
      },
      orderBy: { name: 'asc' },
    });
    const result: DeleteTemplatesResultDto = { deleted: 0, removedLocally: 0, failed: [] };
    for (const t of rows) {
      const keep = (reason: string) => result.failed.push({ id: t.id, name: t.name, reason });
      if (t.campaigns.length) {
        keep('Used by a scheduled or running campaign');
        continue;
      }
      const isManual = t.providerTemplateId.startsWith(MANUAL_TEMPLATE_PREFIX);
      const provider = this.accounts.providerFor(t.account);
      // Reachu can't delete these at the source (Wati, or no token to call Meta with), so the
      // template is only removed from this app; it is still in Wati / WhatsApp.
      const elsewhere =
        !isManual &&
        (!provider.deleteTemplate ||
          t.account.status === 'disconnected' ||
          !t.account.accessTokenEncrypted);
      const localOnly = isManual || elsewhere;
      if (!localOnly) {
        try {
          await provider.deleteTemplate!(this.accounts.tokenOf(t.account), t.account.wabaId, {
            id: t.providerTemplateId,
            name: t.name,
          });
        } catch (err) {
          if (!(err instanceof WhatsAppApiError)) throw err;
          // Already gone in Meta: just catch up here.
          if (!err.isNotFound) {
            this.logger.warn(
              `Provider error deleting template: code=${err.details.code ?? '-'} subcode=${err.details.subcode ?? '-'}: ${err.message}`,
            );
            keep(
              err.isUnsupportedForAccount
                ? 'Meta does not allow deleting templates through the API for this number. Delete it in WhatsApp Manager.'
                : err.isTokenError
                  ? 'The access token for this number has expired. Reconnect it.'
                  : err.message,
            );
            continue;
          }
        }
      }
      if (localOnly && t._count.campaigns === 0) {
        await this.prisma.messageTemplate.delete({ where: { id: t.id } });
      } else {
        await this.prisma.messageTemplate.update({
          where: { id: t.id },
          data: { status: 'deleted', providerStatus: 'DELETED' },
        });
      }
      result.deleted += 1;
      if (elsewhere) result.removedLocally += 1;
      await this.audit.record({
        action: 'template.delete',
        businessId,
        userId: actor.userId,
        entityType: 'template',
        entityId: t.id,
        metadata: {
          accountId: t.whatsappAccountId,
          name: t.name,
          language: t.language,
          inMeta: !localOnly,
          removedLocally: elsewhere,
        },
        context: ctx,
      });
    }
    return result;
  }

  /** Turns WhatsApp errors from creating a template into responses the builder can show. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof WhatsAppApiError)) throw err;
      const d = err.details;
      this.logger.warn(
        `Provider error creating template: code=${d.code ?? '-'} subcode=${d.subcode ?? '-'} http=${d.httpStatus ?? '-'} trace=${d.fbtraceId ?? '-'}: ${err.message}`,
      );
      if (err.isUnsupportedForAccount) {
        throw new ConflictException(
          'WhatsApp does not allow creating templates through the API for this number (Meta’s developer test accounts). Create it in WhatsApp Manager, then add it here.',
        );
      }
      if (err.isTokenError) {
        throw new ConflictException(
          'The access token for this number has expired. Reconnect it first.',
        );
      }
      if (err.isRetryable) throw new BadGatewayException(err.message);
      throw new BadRequestException(`WhatsApp did not accept the template: ${err.message}`);
    }
  }

  /**
   * Adds a template by hand, only for numbers whose templates WhatsApp won't list (Meta's
   * developer test accounts). It is stored as approved; if it doesn't exist in Meta under this
   * name and language, the first send fails and the campaign pauses with WhatsApp's reason.
   */
  async addManual(
    actor: AuthUser,
    accountId: string,
    input: ManualTemplateInput,
    ctx: RequestContext,
  ): Promise<MessageTemplateDto> {
    const { businessId } = actor;
    const account = await this.prisma.whatsAppAccount.findFirst({
      where: { id: accountId, businessId, status: { not: 'disconnected' } },
    });
    if (!account) throw new NotFoundException('WhatsApp account not found');
    if (!account.templatesNotListable) {
      throw new ConflictException(
        'Templates for this number come from WhatsApp. Use Sync templates instead.',
      );
    }
    const components = manualTemplateComponents(input);
    const vars = extractVariables(components).map((v) => v.key);
    try {
      const row = await this.prisma.messageTemplate.create({
        data: {
          businessId,
          whatsappAccountId: account.id,
          providerTemplateId: `${MANUAL_TEMPLATE_PREFIX}${randomUUID()}`,
          name: input.name,
          language: input.language,
          category: input.category,
          status: 'approved',
          providerStatus: 'APPROVED',
          components: components as unknown as Prisma.InputJsonArray,
          // Named placeholders ({{first_name}}) make it a named template, as in Meta.
          parameterFormat: vars.some((k) => !/\.\d+$/.test(k)) ? 'named' : 'positional',
          variables: vars,
          headerFormat: input.headerText ? 'TEXT' : null,
          lastSyncedAt: new Date(),
        },
        include: templateInclude,
      });
      await this.audit.record({
        action: 'template.add_manual',
        businessId,
        userId: actor.userId,
        entityType: 'template',
        entityId: row.id,
        metadata: { accountId: account.id, name: input.name, language: input.language },
        context: ctx,
      });
      return toTemplateDto(row);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({
          message: 'This number already has a template with that name and language',
          fieldErrors: { name: ['Already added for this language'] },
        });
      }
      throw err;
    }
  }

  /** Templates removed in Meta are hidden unless asked for with status=deleted. */
  async list(businessId: string, q: ListTemplatesQuery): Promise<MessageTemplateDto[]> {
    const where: Prisma.MessageTemplateWhereInput = {
      businessId,
      status: q.status ?? { not: 'deleted' },
      ...(q.category ? { category: q.category } : {}),
      ...(q.accountId ? { whatsappAccountId: q.accountId } : {}),
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const rows = await this.prisma.messageTemplate.findMany({
      where,
      include: templateInclude,
      orderBy: [{ name: 'asc' }, { language: 'asc' }],
      take: 1000,
    });
    return rows.map(toTemplateDto);
  }

  async get(businessId: string, id: string): Promise<MessageTemplateDto> {
    const row = await this.prisma.messageTemplate.findFirst({
      where: { id, businessId },
      include: templateInclude,
    });
    if (!row) throw new NotFoundException('Template not found');
    return toTemplateDto(row);
  }
}
