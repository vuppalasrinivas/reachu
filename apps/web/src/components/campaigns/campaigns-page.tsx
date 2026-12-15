'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  CAMPAIGN_STATUSES,
  CAMPAIGN_STATUS_LABELS,
  type CampaignDto,
  type Paginated,
} from '@wa/shared';
import { CalendarClock, Megaphone, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Pagination } from '@/components/ui/pagination';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { SimulatedBadge } from '@/components/whatsapp/badges';
import { apiFetch, qs } from '@/lib/api';
import { formatDateTime, formatMoney, formatNumber } from '@/lib/format';
import { CampaignStatusBadge } from './campaign-badges';

const PAGE_SIZE = 25;

/** All campaigns, or (with `scheduledOnly`) the upcoming ones, soonest first. */
export function CampaignsPage({ scheduledOnly = false }: { scheduledOnly?: boolean }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const filters = {
    status: scheduledOnly ? 'scheduled' : status || undefined,
    page,
    pageSize: PAGE_SIZE,
  };
  const campaigns = useQuery({
    queryKey: ['campaigns', 'list', filters],
    queryFn: () => apiFetch<Paginated<CampaignDto>>(`/campaigns${qs(filters)}`),
    placeholderData: keepPreviousData,
    // Keep progress fresh while anything on the page is sending.
    refetchInterval: (q) =>
      q.state.data?.data.some((c) => c.status === 'sending' || c.status === 'queued')
        ? 5000
        : false,
  });

  const title = scheduledOnly ? 'Scheduled Campaigns' : 'Campaigns';
  const newButton = (
    <Button asChild>
      <Link href="/campaigns/new">
        <Plus aria-hidden /> New campaign
      </Link>
    </Button>
  );
  const list = campaigns.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={title}
        description={
          scheduledOnly
            ? 'Campaigns waiting to go out. Open one to cancel it.'
            : 'Send an approved template to contacts who opted in.'
        }
        actions={newButton}
      />
      {!scheduledOnly && (
        <div className="mb-4">
          <NativeSelect
            aria-label="Status"
            className="w-44"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {CAMPAIGN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {CAMPAIGN_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <Card>
        {campaigns.isError && (
          <p role="alert" className="p-4 text-sm text-destructive">
            Could not load campaigns: {campaigns.error.message}
          </p>
        )}
        {!campaigns.data && !campaigns.isError && <Skeleton className="m-4 h-40" />}
        {campaigns.data && list.length === 0 && (
          <EmptyState
            icon={scheduledOnly ? CalendarClock : Megaphone}
            title={
              scheduledOnly
                ? 'Nothing scheduled'
                : status
                  ? 'No campaigns with this status'
                  : 'No campaigns yet'
            }
            description={
              scheduledOnly
                ? 'Schedule a campaign from its review step to send it later.'
                : 'Create a campaign, choose who gets it, check the cost, then send or schedule it.'
            }
            action={status ? undefined : newButton}
          />
        )}
        {list.length > 0 && (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Name</TH>
                  <TH>Status</TH>
                  <TH>Template</TH>
                  <TH className="text-right">Accepted</TH>
                  <TH className="text-right">Failed</TH>
                  <TH className="text-right">Replies</TH>
                  {!scheduledOnly && (
                    <TH className="text-right" title="Estimated Meta charges, excluding GST">
                      Cost (est.)
                    </TH>
                  )}
                  <TH>{scheduledOnly ? 'Scheduled for' : 'Created'}</TH>
                </TR>
              </THead>
              <TBody>
                {list.map((c) => (
                  <TR key={c.id}>
                    <TD>
                      <Link className="font-medium hover:underline" href={`/campaigns/${c.id}`}>
                        {c.name}
                      </Link>
                      {c.account.isSimulated && (
                        <span className="ml-2 align-middle">
                          <SimulatedBadge />
                        </span>
                      )}
                    </TD>
                    <TD>
                      <CampaignStatusBadge status={c.status} />
                    </TD>
                    <TD className="text-muted-foreground">{c.template.name}</TD>
                    <TD className="text-right tabular-nums">
                      {c.counts.recipients ? formatNumber(c.counts.submitted) : '—'}
                    </TD>
                    <TD className="text-right tabular-nums">
                      {c.counts.recipients ? formatNumber(c.counts.failed) : '—'}
                    </TD>
                    <TD className="text-right tabular-nums">
                      {c.counts.recipients ? formatNumber(c.counts.replied) : '—'}
                    </TD>
                    {!scheduledOnly && (
                      <TD className="text-right tabular-nums">
                        <CostCell c={c} />
                      </TD>
                    )}
                    <TD className="text-muted-foreground">
                      {formatDateTime(scheduledOnly && c.scheduledAt ? c.scheduledAt : c.createdAt)}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={campaigns.data!.meta.total}
              onPage={setPage}
            />
          </>
        )}
      </Card>
    </>
  );
}

/** Estimated spend so far; links to the cost breakdown. */
function CostCell({ c }: { c: CampaignDto }) {
  const k = c.cost;
  if (k.chargedMessages === 0 && k.pendingMessages === 0) return <>—</>;
  return (
    <>
      <Link
        href={`/campaigns/${c.id}/cost`}
        className="hover:underline"
        title="Estimated from Meta’s published rates, excluding GST. Not a Meta invoice."
      >
        ≈ {formatMoney(k.estimated, k.currency)}
      </Link>
      {k.actual !== null && (
        <div className="text-xs text-muted-foreground">
          Meta: {formatMoney(k.actual, k.currency)}
          {k.reconciledMessages < k.chargedMessages &&
            ` for ${formatNumber(k.reconciledMessages)} of ${formatNumber(k.chargedMessages)}`}
        </div>
      )}
      {k.pendingMessages > 0 && (
        <div className="text-xs text-muted-foreground">
          +{formatNumber(k.pendingMessages)} awaiting delivery
        </div>
      )}
    </>
  );
}
