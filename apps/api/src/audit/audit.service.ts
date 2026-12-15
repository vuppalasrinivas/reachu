import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@wa/db';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestContext } from '../common/types';

export interface AuditEntry {
  action: string;
  businessId?: string | null;
  userId?: string | null;
  entityType?: string;
  entityId?: string;
  /** Never include secrets, tokens or passwords. */
  metadata?: Prisma.InputJsonObject;
  context?: RequestContext;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records an audit entry. Audit failures are logged rather than thrown so they never
   * break the user-facing operation; pass a transaction client to make the entry atomic.
   */
  async record(entry: AuditEntry, tx: Prisma.TransactionClient = this.prisma): Promise<void> {
    try {
      await tx.auditLog.create({
        data: {
          action: entry.action,
          businessId: entry.businessId ?? null,
          userId: entry.userId ?? null,
          entityType: entry.entityType,
          entityId: entry.entityId,
          metadata: entry.metadata ?? {},
          ip: entry.context?.ip,
          userAgent: entry.context?.userAgent,
        },
      });
    } catch (err) {
      this.logger.error(`Failed to write audit log "${entry.action}"`, err as Error);
    }
  }
}
