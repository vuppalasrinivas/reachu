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
} from '@nestjs/common';
import {
  contactGroupSchema,
  groupMembersSchema,
  updateContactGroupSchema,
  type ContactGroupDto,
  type ContactGroupInput,
  type GroupMembersInput,
} from '@wa/shared';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { GroupsService } from './groups.service';

const UUID = new ParseUUIDPipe({ version: '7' });

@Controller('contact-groups')
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<ContactGroupDto[]> {
    return this.groups.list(user.businessId);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(contactGroupSchema)) body: ContactGroupInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<ContactGroupDto> {
    return this.groups.create(user, body, ctx);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<ContactGroupDto> {
    return this.groups.get(user.businessId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(updateContactGroupSchema)) body: Partial<ContactGroupInput>,
    @ReqContext() ctx: RequestContext,
  ): Promise<ContactGroupDto> {
    return this.groups.update(user, id, body, ctx);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<void> {
    return this.groups.remove(user, id, ctx);
  }

  @Post(':id/members')
  addMembers(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(groupMembersSchema)) body: GroupMembersInput,
  ): Promise<{ added: number; ignored: number }> {
    return this.groups.addMembers(user, id, body.contactIds);
  }

  /** POST rather than DELETE-with-body: some proxies drop DELETE bodies. */
  @Post(':id/members/remove')
  @HttpCode(200)
  removeMembers(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(groupMembersSchema)) body: GroupMembersInput,
  ): Promise<{ removed: number }> {
    return this.groups.removeMembers(user, id, body.contactIds);
  }
}
