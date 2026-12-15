'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AUDIT_AREAS,
  AUDIT_AREA_LABELS,
  AUDIT_RETENTION_DAYS,
  auditActionLabel,
  type AuditLogDto,
  type BusinessMemberDto,
  type Paginated,
} from '@wa/shared';
import { Download, ScrollText } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { apiFetch, qs } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

const PAGE_SIZE = 50;

type Filters = { area: string; userId: string; fromDay: string; toDay: string };
const EMPTY: Filters = { area: '', userId: '', fromDay: '', toDay: '' };

/** Local calendar days → the API's [from, to) instants, so "to" includes the whole chosen day. */
function toQuery(f: Filters) {
  const startOf = (day: string, plusDays = 0) => {
    const d = new Date(`${day}T00:00:00`);
    d.setDate(d.getDate() + plusDays);
    return d.toISOString();
  };
  return {
    area: f.area || undefined,
    userId: f.userId || undefined,
    from: f.fromDay ? startOf(f.fromDay) : undefined,
    to: f.toDay ? startOf(f.toDay, 1) : undefined,
  };
}

/** A short, readable summary of an entry's metadata. */
function details(e: AuditLogDto): string {
  return Object.entries(e.metadata)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

export function AuditLogPage() {
  const { session } = useSession();
  const isAdmin = session.role !== 'member';
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(1);
  const query = toQuery(filters);

  const logs = useQuery({
    queryKey: ['audit-logs', query, page],
    queryFn: () =>
      apiFetch<Paginated<AuditLogDto>>(`/audit-logs${qs({ ...query, page, pageSize: PAGE_SIZE })}`),
    placeholderData: keepPreviousData,
    enabled: isAdmin,
  });
  const members = useQuery({
    queryKey: ['members'],
    queryFn: () => apiFetch<BusinessMemberDto[]>('/businesses/current/members'),
    enabled: isAdmin,
  });

  const update = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  const exportCsv = async () => {
    // Make sure the session is fresh so the download isn't an error page.
    await apiFetch('/auth/me').catch(() => undefined);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API file download, not a page
    window.location.href = `/api/v1/audit-logs/export${qs(query)}`;
  };

  const header = (
    <PageHeader
      title="Audit log"
      description={`Who did what in your business. Entries are kept for ${AUDIT_RETENTION_DAYS / 365 === 1 ? '1 year' : `${AUDIT_RETENTION_DAYS} days`}.`}
      actions={
        isAdmin && (
          <Button variant="outline" onClick={() => void exportCsv()}>
            <Download /> Export CSV
          </Button>
        )
      }
    />
  );

  if (!isAdmin) {
    return (
      <>
        {header}
        <Card>
          <EmptyState
            icon={ScrollText}
            title="Only admins can view the audit log"
            description="Ask an owner or admin of your business if you need to see it."
          />
        </Card>
      </>
    );
  }

  const rows = logs.data?.data ?? [];
  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <>
      {header}
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <NativeSelect
            aria-label="Filter by area"
            className="w-auto"
            value={filters.area}
            onChange={(e) => update({ area: e.target.value })}
          >
            <option value="">All areas</option>
            {AUDIT_AREAS.map((a) => (
              <option key={a} value={a}>
                {AUDIT_AREA_LABELS[a]}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Filter by person"
            className="w-auto"
            value={filters.userId}
            onChange={(e) => update({ userId: e.target.value })}
          >
            <option value="">Everyone</option>
            {members.data?.map((m) => (
              <option key={m.user.id} value={m.user.id}>
                {m.user.fullName}
              </option>
            ))}
          </NativeSelect>
          <Input
            type="date"
            aria-label="From"
            className="w-auto"
            value={filters.fromDay}
            onChange={(e) => update({ fromDay: e.target.value })}
          />
          <span className="text-sm text-muted-foreground">to</span>
          <Input
            type="date"
            aria-label="To"
            className="w-auto"
            value={filters.toDay}
            onChange={(e) => update({ toDay: e.target.value })}
          />
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={() => update(EMPTY)}>
              Clear
            </Button>
          )}
        </div>

        {logs.isError ? (
          <p role="alert" className="p-6 text-sm text-destructive">
            {logs.error.message}
          </p>
        ) : logs.isPending ? (
          <div className="grid gap-2 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title={hasFilters ? 'No entries match these filters' : 'No activity yet'}
            description="Actions like sign-ins, contact changes and campaign starts appear here."
          />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>When</TH>
                  <TH>Who</TH>
                  <TH>What</TH>
                  <TH className="hidden lg:table-cell">Details</TH>
                  <TH className="hidden md:table-cell">IP address</TH>
                </tr>
              </THead>
              <TBody>
                {rows.map((e) => (
                  <TR key={e.id}>
                    <TD className="whitespace-nowrap tabular-nums">
                      {formatDateTime(e.createdAt)}
                    </TD>
                    <TD>
                      {e.user ? (
                        <span title={e.user.email}>{e.user.fullName}</span>
                      ) : (
                        <span className="text-muted-foreground">System</span>
                      )}
                    </TD>
                    <TD>
                      {auditActionLabel(e.action)}
                      <span className="block text-xs text-muted-foreground">{e.action}</span>
                    </TD>
                    <TD className="hidden max-w-sm truncate text-xs text-muted-foreground lg:table-cell">
                      <span title={details(e)}>{details(e)}</span>
                    </TD>
                    <TD className="hidden text-xs text-muted-foreground tabular-nums md:table-cell">
                      {e.ip ?? '—'}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={logs.data?.meta.total ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </Card>
    </>
  );
}
