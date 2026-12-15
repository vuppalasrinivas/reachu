import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  updateBusinessSchema,
  type BusinessDto,
  type BusinessMemberDto,
  type UpdateBusinessInput,
} from '@wa/shared';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { MinRole } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { BusinessesService } from './businesses.service';

@Controller('businesses/current')
export class BusinessesController {
  constructor(private readonly businesses: BusinessesService) {}

  @Get()
  get(@CurrentUser() user: AuthUser): Promise<BusinessDto> {
    return this.businesses.getCurrent(user.businessId);
  }

  @Patch()
  @MinRole('admin')
  update(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(updateBusinessSchema)) body: UpdateBusinessInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<BusinessDto> {
    return this.businesses.updateCurrent(user, body, ctx);
  }

  @Get('members')
  members(@CurrentUser() user: AuthUser): Promise<BusinessMemberDto[]> {
    return this.businesses.listMembers(user.businessId);
  }
}
