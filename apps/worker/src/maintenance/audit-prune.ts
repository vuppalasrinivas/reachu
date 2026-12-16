import type { PrismaClient } from '@wa/db';
import { AUDIT_RETENTION_DAYS, NOTIFICATION_RETENTION_DAYS } from '@wa/shared';

const DAY_MS = 86_400_000;

/** Deletes audit log entries older than the retention period. Returns how many were removed. */
export async function pruneAuditLogs(prisma: PrismaClient, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - AUDIT_RETENTION_DAYS * DAY_MS);
  const { count } = await prisma.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
  return count;
}

/** Deletes in-app notifications older than their retention period, read or not. */
export async function pruneNotifications(prisma: PrismaClient, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * DAY_MS);
  const { count } = await prisma.notification.deleteMany({ where: { createdAt: { lt: cutoff } } });
  return count;
}
