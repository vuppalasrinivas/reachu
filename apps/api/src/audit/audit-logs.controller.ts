import { Controller, Get, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  auditActionLabel,
  auditLogFiltersSchema,
  listAuditLogsQuerySchema,
  type AuditLogDto,
  type AuditLogFilters,
  type ListAuditLogsQuery,
  type Paginated,
} from '@wa/shared';
import type { Response } from 'express';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { MinRole } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { csvRow } from '../common/utils/csv';
import { AuditLogsService } from './audit-logs.service';
import { AuditService } from './audit.service';

/** The business's audit log: admins and owners only (it shows every member's activity). */
@Controller('audit-logs')
@MinRole('admin')
export class AuditLogsController {
  constructor(
    private readonly logs: AuditLogsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listAuditLogsQuerySchema)) q: ListAuditLogsQuery,
  ): Promise<Paginated<AuditLogDto>> {
    return this.logs.list(user.businessId, q);
  }

  @Get('export')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async export(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(auditLogFiltersSchema)) filters: AuditLogFilters,
    @ReqContext() ctx: RequestContext,
    @Res() res: Response,
  ): Promise<void> {
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="audit-log-${date}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.write('﻿');
    res.write(
      csvRow([
        'time',
        'action',
        'description',
        'user_name',
        'user_email',
        'entity_type',
        'entity_id',
        'details',
        'ip',
        'user_agent',
      ]),
    );
    let count = 0;
    for await (const batch of this.logs.iterate(user.businessId, filters)) {
      for (const r of batch) {
        res.write(
          csvRow([
            r.createdAt,
            r.action,
            auditActionLabel(r.action),
            r.user?.fullName,
            r.user?.email,
            r.entityType,
            r.entityId,
            Object.keys(r.metadata).length ? JSON.stringify(r.metadata) : '',
            r.ip,
            r.userAgent,
          ]),
        );
      }
      count += batch.length;
    }
    // Audited before the response ends, so the record exists once the download has finished
    // (record() never throws).
    await this.audit.record({
      action: 'audit_log.export',
      businessId: user.businessId,
      userId: user.userId,
      metadata: {
        rows: count,
        ...(filters.area ? { area: filters.area } : {}),
        ...(filters.userId ? { filteredUserId: filters.userId } : {}),
        ...(filters.from ? { from: filters.from.toISOString() } : {}),
        ...(filters.to ? { to: filters.to.toISOString() } : {}),
      },
      context: ctx,
    });
    res.end();
  }
}
