import { z } from 'zod';
import { AUDIT_AREAS } from '../audit';

const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

/** Filters shared by the audit log list and its CSV export. */
export const auditLogFiltersSchema = z
  .object({
    area: z.enum(AUDIT_AREAS).optional(),
    userId: z.uuid().optional(),
    /** Inclusive start, as an ISO timestamp (the browser sends the start of the chosen day). */
    from: instant.optional(),
    /** Exclusive end. */
    to: instant.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from < v.to, {
    path: ['to'],
    error: 'The end must be after the start',
  });
export type AuditLogFilters = z.infer<typeof auditLogFiltersSchema>;

export const listAuditLogsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .and(auditLogFiltersSchema);
export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;
