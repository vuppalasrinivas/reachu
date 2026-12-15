import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import {
  IMPORT_LIMITS,
  commitImportSchema,
  type CommitImportInput,
  type ContactImportDto,
  type ImportPreviewDto,
} from '@wa/shared';
import { memoryStorage } from 'multer';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { ImportsService } from './imports.service';

const UUID = new ParseUUIDPipe({ version: '7' });

@Controller('contacts/imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: IMPORT_LIMITS.maxFileBytes, files: 1, fields: 5 },
    }),
  )
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @ReqContext() ctx: RequestContext,
  ): Promise<ImportPreviewDto> {
    return this.imports.upload(user, file, ctx);
  }

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<ContactImportDto[]> {
    return this.imports.listRecent(user.businessId);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<ContactImportDto> {
    return this.imports.get(user.businessId, id);
  }

  @Post(':id/commit')
  @HttpCode(202)
  commit(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(commitImportSchema)) body: CommitImportInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<ContactImportDto> {
    return this.imports.commit(user, id, body, ctx);
  }
}
