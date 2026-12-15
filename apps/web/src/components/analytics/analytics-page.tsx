'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ANALYTICS_PERIODS, type AnalyticsOverviewDto } from '@wa/shared';
import { BarChart3 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { CampaignStatusBadge } from '@/components/campaigns/campaign-badges';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { apiFetch, qs } from '@/lib/api';
import { formatDate, formatNumber, formatPercent } from '@/lib/format';
import { cn } from '@/lib/utils';
import { DailyChart } from './daily-chart';

export function AnalyticsPage() {
  const [days, setDays] = useState<number>(30);
  const overview = useQuery({
    queryKey: ['analytics', 'overview', days],
    queryFn: () => apiFetch<AnalyticsOverviewDto>(`/analytics/overview${qs({ days })}`),
    placeholderData: keepPreviousData,
  });
  const o = overview.data;
  const t = o?.totals;

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Messages are grouped by the day they were sent. “Sent” means WhatsApp accepted the message; delivery is only counted once WhatsApp confirms it."
        actions={
          <div className="flex rounded-md border p-0.5" role="group" aria-label="Period">
            {ANALYTICS_PERIODS.map((d) => (
              <Button
                key={d}
                size="sm"
                variant="ghost"
                className={cn(d === days && 'bg-muted font-semibold')}
                aria-pressed={d === days}
                onClick={() => setDays(d)}
              >
                {d} days
              </Button>
            ))}
          </div>
        }
      />

      {overview.isError && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          Could not load analytics: {overview.error.message}
        </p>
      )}

      <div
        className={cn(
          'grid gap-4 sm:grid-cols-3 lg:grid-cols-6',
          overview.isFetching && 'opacity-80',
        )}
      >
        <Tile
          label="Sent"
          value={t?.submitted}
          hint={t ? `${formatNumber(t.campaigns)} campaigns` : undefined}
        />
        <Tile
          label="Delivered"
          value={t?.delivered}
          hint={t ? `${formatPercent(t.delivered, t.submitted)} of sent` : undefined}
        />
        <Tile
          label="Read"
          value={t?.read}
          hint={t ? `${formatPercent(t.read, t.delivered)} of delivered` : undefined}
        />
        <Tile
          label="Replies"
          value={t?.replied}
          hint={t ? `${formatPercent(t.replied, t.delivered)} of delivered` : undefined}
        />
        <Tile
          label="Failed"
          value={t ? t.undelivered + t.sendFailed : undefined}
          hint={
            t
              ? `${formatNumber(t.sendFailed)} refused · ${formatNumber(t.undelivered)} not delivered`
              : undefined
          }
        />
        <Tile label="Opted out (STOP)" value={t?.optedOut} />
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Delivery by day</CardTitle>
          <CardDescription>
            {t && t.awaitingReport > 0
              ? `${formatNumber(t.awaitingReport)} sent messages have no delivery report yet.`
              : 'Where each day’s messages ended up.'}
            {o && ` Days in ${o.timezone}.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!o ? (
            <Skeleton className="h-56" />
          ) : t!.submitted === 0 ? (
            <EmptyState
              icon={BarChart3}
              title="No messages sent in this period"
              description="Send a campaign to see delivery, reads and replies here."
              action={
                <Button asChild>
                  <Link href="/campaigns/new">Create a campaign</Link>
                </Button>
              }
            />
          ) : (
            <DailyChart daily={o.daily} />
          )}
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Campaigns in this period</CardTitle>
          <CardDescription>
            The five largest campaigns started in the last {days} days.
          </CardDescription>
        </CardHeader>
        {o && o.topCampaigns.length === 0 ? (
          <CardContent>
            <p className="text-sm text-muted-foreground">No campaigns started in this period.</p>
          </CardContent>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Campaign</TH>
                <TH className="text-right">Sent</TH>
                <TH className="text-right">Delivered</TH>
                <TH className="text-right">Read</TH>
                <TH className="text-right">Replies</TH>
              </TR>
            </THead>
            <TBody>
              {o?.topCampaigns.map((c) => (
                <TR key={c.id}>
                  <TD>
                    <Link href={`/campaigns/${c.id}`} className="font-medium hover:underline">
                      {c.name}
                    </Link>
                    <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                      <CampaignStatusBadge status={c.status} />
                      {c.startedAt && formatDate(c.startedAt)}
                    </div>
                  </TD>
                  <TD className="text-right tabular-nums">{formatNumber(c.submitted)}</TD>
                  <TD className="text-right tabular-nums">
                    {formatNumber(c.delivered)}
                    <div className="text-xs text-muted-foreground">
                      {formatPercent(c.delivered, c.submitted)}
                    </div>
                  </TD>
                  <TD className="text-right tabular-nums">{formatNumber(c.read)}</TD>
                  <TD className="text-right tabular-nums">{formatNumber(c.replied)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <p className="mt-4 text-xs text-muted-foreground">
        Delivery reports come from WhatsApp for numbers connected directly through Meta, and are
        simulated for demo numbers. Campaigns sent through Wati show as sent only.
      </p>
    </>
  );
}

function Tile({ label, value, hint }: { label: string; value: number | undefined; hint?: string }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      {value === undefined ? (
        <Skeleton className="mt-2 h-8 w-16" />
      ) : (
        <p className="mt-1 text-2xl font-semibold">{formatNumber(value)}</p>
      )}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}
