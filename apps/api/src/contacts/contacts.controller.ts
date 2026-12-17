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
  Res,
} from '@nestjs/common';
import {
  contactFiltersSchema,
  createContactSchema,
  listContactsQuerySchema,
  recordConsentSchema,
  updateContactSchema,
  type ContactDetailDto,
  type ContactDto,
  type ContactFilters,
  type CreateContactInput,
  type ListContactsQuery,
  type Paginated,
  type RecordConsentInput,
  type UpdateContactInput,
} from '@wa/shared';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { csvRow } from '../common/utils/csv';
import { ContactsService } from './contacts.service';

const UUID = new ParseUUIDPipe({ version: '7' });

@Controller('contacts')
export class ContactsController {
  constructor(
    private readonly contacts: ContactsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listContactsQuerySchema)) query: ListContactsQuery,
  ): Promise<Paginated<ContactDto>> {
    return this.contacts.list(user.businessId, query);
  }

  /** Streams matching contacts as CSV; declared before :id so "export" is not read as an id. */
  @Get('export')
  async export(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(contactFiltersSchema)) filters: ContactFilters,
    @ReqContext() ctx: RequestContext,
    @Res() res: Response,
  ): Promise<void> {
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="contacts-${date}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.write('\uFEFF'); // lets Excel detect UTF-8 (names in Hindi etc.)
    res.write(
      csvRow([
        'phone',
        'first_name',
        'last_name',
        'email',
        'marketing_consent',
        'marketing_consent_at',
        'utility_consent',
        'utility_consent_at',
        'source',
        'groups',
        'custom_fields',
        'created_at',
      ]),
    );
    let count = 0;
    for await (const batch of this.contacts.iterate(user.businessId, filters)) {
      for (const c of batch) {
        res.write(
          csvRow([
            c.phone,
            c.firstName,
            c.lastName,
            c.email,
            c.consent.marketing.status,
            c.consent.marketing.updatedAt,
            c.consent.utility.status,
            c.consent.utility.updatedAt,
            c.source,
            c.groups.map((g) => g.name).join('; '),
            Object.keys(c.attributes).length ? JSON.stringify(c.attributes) : '',
            c.createdAt,
          ]),
        );
      }
      count += batch.length;
    }
    // Audited before the response ends, so the record exists once the download has finished
    // (record() never throws).
    await this.audit.record({
      action: 'contact.export',
      businessId: user.businessId,
      userId: user.userId,
      metadata: { count, filters: { ...filters } },
      context: ctx,
    });
    res.end();
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createContactSchema)) body: CreateContactInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<ContactDto> {
    return this.contacts.create(user, body, ctx);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<ContactDetailDto> {
    return this.contacts.get(user.businessId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(updateContactSchema)) body: UpdateContactInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<ContactDto> {
    return this.contacts.update(user, id, body, ctx);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<void> {
    return this.contacts.remove(user, id, ctx);
  }

  @Post(':id/consents')
  recordConsent(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(recordConsentSchema)) body: RecordConsentInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<ContactDetailDto> {
    return this.contacts.recordConsent(user, id, body, ctx);
  }
}
