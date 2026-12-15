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
} from '@nestjs/common';
import {
  addSuppressionSchema,
  listSuppressionQuerySchema,
  type AddSuppressionInput,
  type Paginated,
  type SuppressionEntryDto,
} from '@wa/shared';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { SuppressionService } from './suppression.service';

@Controller('suppression-list')
export class SuppressionController {
  constructor(private readonly suppression: SuppressionService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listSuppressionQuerySchema))
    query: { page: number; pageSize: number; q?: string },
  ): Promise<Paginated<SuppressionEntryDto>> {
    return this.suppression.list(user.businessId, query);
  }

  @Post()
  add(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(addSuppressionSchema)) body: AddSuppressionInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<SuppressionEntryDto> {
    return this.suppression.add(user, body, ctx);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '7' })) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<void> {
    return this.suppression.remove(user, id, ctx);
  }
}
