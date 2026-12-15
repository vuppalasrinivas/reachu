import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import {
  TEMPLATE_HEADER_MEDIA,
  createTemplateSchema,
  deleteTemplatesSchema,
  embeddedSignupSchema,
  listTemplatesQuerySchema,
  manualConnectSchema,
  manualTemplateSchema,
  watiConnectSchema,
  type CreateTemplateInput,
  type DeleteTemplatesInput,
  type DeleteTemplatesResultDto,
  type EmbeddedSignupInput,
  type WatiConnectInput,
  type ListTemplatesQuery,
  type ManualConnectInput,
  type ManualTemplateInput,
  type MessageTemplateDto,
  type WhatsAppAccountDto,
  type WhatsAppConfigDto,
} from '@wa/shared';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { MinRole } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { memoryStorage } from 'multer';
import { WhatsAppAccountsService } from './accounts.service';
import { TemplatesService } from './templates.service';

const UUID = new ParseUUIDPipe({ version: '7' });
const MAX_SAMPLE_BYTES = Math.max(...Object.values(TEMPLATE_HEADER_MEDIA).map((m) => m.maxBytes));

/** The builder sends its form as JSON in a `definition` field, beside an optional sample file. */
function parseDefinition(body: { definition?: unknown }): unknown {
  if (typeof body?.definition !== 'string') return {};
  try {
    return JSON.parse(body.definition) as unknown;
  } catch {
    return {};
  }
}

@Controller('whatsapp')
export class WhatsAppController {
  constructor(
    private readonly accounts: WhatsAppAccountsService,
    private readonly templates: TemplatesService,
  ) {}

  @Get('config')
  config(): WhatsAppConfigDto {
    return this.accounts.config();
  }

  @Get('accounts')
  list(@CurrentUser() user: AuthUser): Promise<WhatsAppAccountDto[]> {
    return this.accounts.list(user.businessId);
  }

  @Post('accounts/manual')
  @MinRole('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  connectManual(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(manualConnectSchema)) body: ManualConnectInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    return this.accounts.connectManual(user, body, ctx);
  }

  @Post('accounts/wati')
  @MinRole('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  connectWati(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(watiConnectSchema)) body: WatiConnectInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    return this.accounts.connectWati(user, body, ctx);
  }

  @Post('accounts/embedded-signup')
  @MinRole('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  connectEmbedded(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(embeddedSignupSchema)) body: EmbeddedSignupInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    return this.accounts.connectEmbedded(user, body, ctx);
  }

  @Post('accounts/:id/verify')
  @HttpCode(200)
  @MinRole('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  verify(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<WhatsAppAccountDto> {
    return this.accounts.verify(user, id, ctx);
  }

  @Post('accounts/:id/sync-templates')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async sync(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<{ queued: true }> {
    await this.accounts.syncTemplates(user, id, ctx);
    return { queued: true };
  }

  /** Only for numbers whose templates WhatsApp won't list (409 otherwise). */
  @Post('accounts/:id/templates')
  @MinRole('admin')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  addTemplate(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(manualTemplateSchema)) body: ManualTemplateInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<MessageTemplateDto> {
    return this.templates.addManual(user, id, body, ctx);
  }

  @Delete('accounts/:id')
  @HttpCode(204)
  @MinRole('admin')
  disconnect(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<void> {
    return this.accounts.disconnect(user, id, ctx);
  }
}

@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listTemplatesQuerySchema)) q: ListTemplatesQuery,
  ): Promise<MessageTemplateDto[]> {
    return this.templates.list(user.businessId, q);
  }

  /** Creates a template in Meta for review (multipart: `definition` JSON + `headerSample`). */
  @Post()
  @MinRole('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('headerSample', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_SAMPLE_BYTES, files: 1, fields: 2 },
    }),
  )
  create(
    @CurrentUser() user: AuthUser,
    @Body() body: { definition?: unknown },
    @UploadedFile() file: Express.Multer.File | undefined,
    @ReqContext() ctx: RequestContext,
  ): Promise<MessageTemplateDto> {
    const input: CreateTemplateInput = new ZodValidationPipe(createTemplateSchema).transform(
      parseDefinition(body),
    );
    return this.templates.create(user, input, file, ctx);
  }

  /** Bulk delete; `200` with what was deleted and what was kept (and why). */
  @Post('delete')
  @HttpCode(200)
  @MinRole('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  remove(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(deleteTemplatesSchema)) body: DeleteTemplatesInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<DeleteTemplatesResultDto> {
    return this.templates.deleteMany(user, body.ids, ctx);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<MessageTemplateDto> {
    return this.templates.get(user.businessId, id);
  }
}
