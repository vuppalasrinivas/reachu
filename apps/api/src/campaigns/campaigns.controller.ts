import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  createCampaignSchema,
  listCampaignsQuerySchema,
  listRecipientsQuerySchema,
  scheduleCampaignSchema,
  startCampaignSchema,
  updateCampaignSchema,
  type CampaignDto,
  type CampaignRecipientDto,
  type CampaignValidationDto,
  type CreateCampaignInput,
  type ListCampaignsQuery,
  type ListRecipientsQuery,
  type Paginated,
  type ScheduleCampaignInput,
  type UpdateCampaignInput,
} from '@wa/shared';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { MinRole } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { CampaignsService } from './campaigns.service';

const UUID = new ParseUUIDPipe({ version: '7' });

/**
 * Any member can prepare drafts and pause a sending campaign (a safety brake). Starting,
 * scheduling, resuming and cancelling spend money or change what is sent, so they need admin.
 */
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listCampaignsQuerySchema)) q: ListCampaignsQuery,
  ): Promise<Paginated<CampaignDto>> {
    return this.campaigns.list(user.businessId, q);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createCampaignSchema)) body: CreateCampaignInput,
  ): Promise<CampaignDto> {
    return this.campaigns.create(user, body);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<CampaignDto> {
    return this.campaigns.get(user.businessId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(updateCampaignSchema)) body: UpdateCampaignInput,
  ): Promise<CampaignDto> {
    return this.campaigns.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<void> {
    return this.campaigns.remove(user, id);
  }

  @Post(':id/validate')
  @HttpCode(200)
  validate(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
  ): Promise<CampaignValidationDto> {
    return this.campaigns.validate(user.businessId, id);
  }

  @Post(':id/start')
  @HttpCode(200)
  @MinRole('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  start(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(startCampaignSchema)) _body: { confirm: true },
    @ReqContext() ctx: RequestContext,
  ): Promise<CampaignDto> {
    return this.campaigns.start(user, id, ctx);
  }

  @Post(':id/schedule')
  @HttpCode(200)
  @MinRole('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  schedule(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(scheduleCampaignSchema)) body: ScheduleCampaignInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<CampaignDto> {
    return this.campaigns.schedule(user, id, body.scheduledAt, ctx);
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<CampaignDto> {
    return this.campaigns.pause(user, id, ctx);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @MinRole('admin')
  resume(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<CampaignDto> {
    return this.campaigns.resume(user, id, ctx);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @MinRole('admin')
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<CampaignDto> {
    return this.campaigns.cancel(user, id, ctx);
  }

  @Post(':id/duplicate')
  duplicate(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<CampaignDto> {
    return this.campaigns.duplicate(user, id);
  }

  @Get(':id/recipients')
  recipients(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Query(new ZodValidationPipe(listRecipientsQuerySchema)) q: ListRecipientsQuery,
  ): Promise<Paginated<CampaignRecipientDto>> {
    return this.campaigns.recipients(user.businessId, id, q);
  }
}
