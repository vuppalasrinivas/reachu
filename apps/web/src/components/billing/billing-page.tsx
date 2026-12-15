'use client';

import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { BILLING_PERIODS, TEMPLATE_CATEGORY_LABELS, type BillingOverviewDto } from '@wa/shared';
import { Download, IndianRupee, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { CampaignStatusBadge } from '@/components/campaigns/campaign-badges';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { apiFetch, qs } from '@/lib/api';
import {
  formatBps,
  formatDate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatRate,
} from '@/lib/format';
import { cn } from '@/lib/utils';
import { ActualsStatus, EstimateNotice, META_REPORTED_HINT } from './billing-notes';
import { CATEGORY_COLORS, MonthlySpendChart } from './monthly-spend-chart';

export function BillingPage() {
  const { session } = useSession();
  const isAdmin = session.role !== 'member';
  const [months, setMonths] = useState<number>(6);
  const overview = useQuery({
    queryKey: ['billing', 'overview', months],
    queryFn: () => apiFetch<BillingOverviewDto>(`/billing/overview${qs({ months })}`),
    placeholderData: keepPreviousData,
  });
  const sync = useMutation({
    mutationFn: () => apiFetch<{ queued: number }>('/billing/sync', { method: 'POST' }),
  });
  const o = overview.data;
  const t = o?.totals;
  const money = (n: number) => formatMoney(n, o?.currency);
  const metaSupported = o?.actualsSources.some((s) => s.supported) ?? false;

  return (
    <>
      <PageHeader
        title="Usage & Billing"
        description="What your WhatsApp messages are estimated to cost, by month, category and campaign."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border p-0.5" role="group" aria-label="Period">
              {BILLING_PERIODS.map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant="ghost"
                  className={cn(m === months && 'bg-muted font-semibold')}
                  aria-pressed={m === months}
                  onClick={() => setMonths(m)}
                >
                  {m} months
                </Button>
              ))}
            </div>
            <Button variant="outline" asChild>
              {/* A plain link: the browser downloads the file with the session cookie. */}
              <a href={`/api/v1/billing/export${qs({ months })}`} download>
                <Download aria-hidden /> Export CSV
              </a>
            </Button>
          </div>
        }
      />
      <EstimateNotice>
        {' '}
        Months follow your business timezone{o ? ` (${o.timezone})` : ''}; a message counts in the
        month it was delivered.
      </EstimateNotice>

      {overview.isError && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          Could not load usage: {overview.error.message}
        </p>
      )}

      <div
        className={cn(
          'grid gap-4 sm:grid-cols-2 lg:grid-cols-4',
          overview.isFetching && 'opacity-80',
        )}
      >
        <Tile
          label="Estimated spend"
          value={t && money(t.estimated)}
          hint={t && `${formatNumber(t.chargedMessages)} delivered messages · excl. GST`}
        />
        <Tile
          label={o?.gstRateBps ? `GST ${formatBps(o.gstRateBps)} (estimated)` : 'GST'}
          value={t && (t.gst === null ? 'Not applicable' : money(t.gst))}
          hint={
            t &&
            (t.gst === null
              ? 'Business registered outside India'
              : `Total with GST ≈ ${money(t.estimatedWithGst)}`)
          }
        />
        <Tile
          label="Awaiting delivery"
          value={t && formatNumber(t.pendingMessages)}
          hint={
            t &&
            (t.pendingMessages > 0
              ? `Up to ${money(t.pendingUpTo)} more if delivered`
              : 'Nothing waiting')
          }
        />
        <Tile
          label="Meta-reported"
          value={t && (t.metaReported === null ? 'Not available' : money(t.metaReported))}
          hint={
            t &&
            (t.metaReported === null
              ? metaSupported
                ? 'Not fetched from Meta yet'
                : 'Only for numbers connected directly to Meta'
              : 'All messages on your numbers, incl. ones sent outside Reachu')
          }
          title={META_REPORTED_HINT}
        />
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Monthly spend</CardTitle>
          <CardDescription>Estimated charges for delivered messages, by category.</CardDescription>
        </CardHeader>
        <CardContent>
          {!o ? (
            <Skeleton className="h-56" />
          ) : t!.chargedMessages === 0 ? (
            <EmptyState
              icon={IndianRupee}
              title="No charges in this period"
              description="Meta charges for delivered campaign messages. Simulated messages cost nothing."
            />
          ) : (
            <MonthlySpendChart monthly={o.monthly} currency={o.currency} />
          )}
        </CardContent>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card className="self-start">
          <CardHeader>
            <CardTitle>By category</CardTitle>
            <CardDescription>Marketing messages cost the most.</CardDescription>
          </CardHeader>
          <CardContent>
            {!o ? (
              <Skeleton className="h-24" />
            ) : (
              <ul className="grid gap-3 text-sm">
                {o.categories.map((c) => (
                  <li key={c.category}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="size-2.5 rounded-[2px]"
                          style={{ background: CATEGORY_COLORS[c.category] }}
                          aria-hidden
                        />
                        {TEMPLATE_CATEGORY_LABELS[c.category]}
                      </span>
                      <strong className="tabular-nums">{money(c.estimated)}</strong>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatNumber(c.chargedMessages)} messages ·{' '}
                      {formatPercent(c.estimated, t!.estimated)} of spend
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>By campaign</CardTitle>
            <CardDescription>
              Campaigns with charges in the last {months} months, highest first. The CSV export has
              all of them.
            </CardDescription>
          </CardHeader>
          {o && o.campaigns.length === 0 ? (
            <CardContent>
              <p className="text-sm text-muted-foreground">No campaign charges in this period.</p>
            </CardContent>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Campaign</TH>
                  <TH className="text-right">Charged</TH>
                  <TH className="text-right">Estimated</TH>
                  <TH className="text-right">Meta-reported</TH>
                </TR>
              </THead>
              <TBody>
                {o?.campaigns.map((c) => (
                  <TR key={c.id}>
                    <TD>
                      <Link
                        href={`/campaigns/${c.id}/cost`}
                        className="font-medium hover:underline"
                      >
                        {c.name}
                      </Link>
                      <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                        <CampaignStatusBadge status={c.status} />
                        {c.startedAt && (
                          <span className="whitespace-nowrap">{formatDate(c.startedAt)}</span>
                        )}
                      </div>
                    </TD>
                    <TD className="text-right tabular-nums">{formatNumber(c.chargedMessages)}</TD>
                    <TD className="text-right tabular-nums">{money(c.estimated)}</TD>
                    <TD className="text-right tabular-nums">
                      {c.actual === null ? '—' : money(c.actual)}
                      {c.actual !== null && c.reconciledMessages < c.chargedMessages && (
                        <div className="text-xs text-muted-foreground">
                          for {formatNumber(c.reconciledMessages)} of{' '}
                          {formatNumber(c.chargedMessages)}
                        </div>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card className="self-start">
          <CardHeader>
            <CardTitle>Meta’s figures</CardTitle>
            <CardDescription>
              Fetched from Meta a few times a day and matched with the estimates. Meta says these
              figures are approximate, too.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            {o?.actualsSources.length === 0 && (
              <p className="text-muted-foreground">No WhatsApp numbers connected.</p>
            )}
            {o?.actualsSources.map((s) => (
              <div key={s.accountId}>
                <p className="font-medium">{s.displayPhoneNumber}</p>
                <p className="text-xs">
                  <ActualsStatus source={s} />
                </p>
              </div>
            ))}
            {isAdmin && metaSupported && (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => sync.mutate()}
                  loading={sync.isPending}
                >
                  <RefreshCw aria-hidden /> Fetch from Meta now
                </Button>
                {sync.isSuccess && (
                  <p role="status" className="mt-2 text-xs text-muted-foreground">
                    Requested. Refresh this page in a minute to see the results.
                  </p>
                )}
                {sync.isError && (
                  <p role="alert" className="mt-2 text-xs text-destructive">
                    {sync.error.message}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="self-start">
          <CardHeader>
            <CardTitle>Rates in effect</CardTitle>
            <CardDescription>
              Meta’s list price per delivered message, before GST and volume discounts.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            {o?.rateCards.length === 0 && (
              <p className="text-muted-foreground">No rate card is configured.</p>
            )}
            {o?.rateCards.map((r) => (
              <div key={r.version}>
                <p className="font-medium">
                  Messages to {r.market === 'IN' ? 'India' : r.market}{' '}
                  <span className="text-xs font-normal text-muted-foreground">
                    · {r.version}, from {formatDate(r.effectiveFrom)}
                  </span>
                </p>
                <dl className="mt-1 grid grid-cols-3 gap-2 text-xs">
                  {(['marketing', 'utility', 'authentication'] as const).map((c) => (
                    <div key={c}>
                      <dt className="text-muted-foreground">{TEMPLATE_CATEGORY_LABELS[c]}</dt>
                      <dd className="tabular-nums">{formatRate(r.rates[c], r.currency)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Tile({
  label,
  value,
  hint,
  title,
}: {
  label: string;
  value: string | undefined;
  hint?: string;
  title?: string;
}) {
  return (
    <Card className="p-4" title={title}>
      <p className="text-sm text-muted-foreground">{label}</p>
      {value === undefined ? (
        <Skeleton className="mt-2 h-8 w-20" />
      ) : (
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      )}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}
