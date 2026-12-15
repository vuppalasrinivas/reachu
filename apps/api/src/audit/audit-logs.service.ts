import { Injectable } from '@nestjs/common';
import type { Prisma } from '@wa/db';
import type { AuditLogDto, AuditLogFilters, ListAuditLogsQuery, Paginated } from '@wa/shared';
import { pageArgs, paginated } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';

const include = { user: { select: { id: true, fullName: true, email: true } } } as const;
type Row = Prisma.AuditLogGetPayload<{ include: typeof include }>;

function toDto(r: Row): AuditLogDto {
  return {
    id: r.id,
    action: r.action,
    createdAt: r.createdAt.toISOString(),
    user: r.user,
    entityType: r.entityType,
    entityId: r.entityId,
    metadata: (r.metadata ?? {}) as Record<string, unknown>,
    ip: r.ip,
    userAgent: r.userAgent,
  };
}

/** Reads a business's audit log. Every query is scoped to the caller's business. */
@Injectable()
export class AuditLogsService {
  constructor(private readonly prisma: PrismaService) {}

  private where(businessId: string, f: AuditLogFilters): Prisma.AuditLogWhereInput {
    return {
      businessId,
      ...(f.area ? { action: { startsWith: `${f.area}.` } } : {}),
      ...(f.userId ? { userId: f.userId } : {}),
      ...(f.from || f.to
        ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } }
        : {}),
    };
  }

  async list(businessId: string, q: ListAuditLogsQuery): Promise<Paginated<AuditLogDto>> {
    const where = this.where(businessId, q);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q.page, q.pageSize),
      }),
    ]);
    return paginated(rows.map(toDto), total, q.page, q.pageSize);
  }

  /** Newest first, in batches, for streaming export (keyset on the time-ordered uuid v7 id). */
  async *iterate(businessId: string, filters: AuditLogFilters, batchSize = 1000) {
    const where = this.where(businessId, filters);
    let cursor: string | undefined;
    for (;;) {
      const batch = await this.prisma.auditLog.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        take: batchSize,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (batch.length === 0) return;
      yield batch.map(toDto);
      cursor = batch[batch.length - 1]!.id;
      if (batch.length < batchSize) return;
    }
  }
}
