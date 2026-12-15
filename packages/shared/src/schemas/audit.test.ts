import { describe, expect, it } from 'vitest';
import { AUDIT_AREAS, auditActionLabel } from '../audit';
import { listAuditLogsQuerySchema } from './audit';

describe('listAuditLogsQuerySchema', () => {
  it('defaults paging and converts timestamps', () => {
    const q = listAuditLogsQuerySchema.parse({
      area: 'campaign',
      from: '2026-12-01T00:00:00+05:30',
      to: '2026-12-02T00:00:00+05:30',
    });
    expect(q).toMatchObject({ page: 1, pageSize: 50, area: 'campaign' });
    expect(q.from?.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });

  it('rejects unknown areas, oversized pages and an end before the start', () => {
    expect(listAuditLogsQuerySchema.safeParse({ area: 'secrets' }).success).toBe(false);
    expect(listAuditLogsQuerySchema.safeParse({ pageSize: '500' }).success).toBe(false);
    expect(
      listAuditLogsQuerySchema.safeParse({
        from: '2026-12-02T00:00:00Z',
        to: '2026-12-01T00:00:00Z',
      }).success,
    ).toBe(false);
  });
});

describe('auditActionLabel', () => {
  it('describes known actions and falls back to the raw action', () => {
    expect(auditActionLabel('campaign.start')).toBe('Started a campaign');
    expect(auditActionLabel('something.new')).toBe('something.new');
    expect(AUDIT_AREAS).toContain('contact_import');
  });
});
