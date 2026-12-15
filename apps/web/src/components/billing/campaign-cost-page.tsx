'use client';

import { useQuery } from '@tanstack/react-query';
import { TEMPLATE_CATEGORY_LABELS, type CampaignCostDto } from '@wa/shared';
import { ArrowLeft, Download } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/app/app-shell';
import { CampaignStatusBadge } from '@/components/campaigns/campaign-badges';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { formatBps, formatDateTime, formatMoney, formatNumber, formatRate } from '@/lib/format';
import { ActualsStatus, EstimateNotice, META_REPORTED_HINT } from './billing-notes';

export function CampaignCostPage({ id }: { id: string }) {
  const cost = useQuery({
    queryKey: ['billing', 'campaign', id],
    queryFn: () => apiFetch<CampaignCostDto>(`/billing/campaigns/${id}`),
  });
  const d = cost.data;

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-2 -ml-2" asChild>
        <Link href={`/campaigns/${id}`}>
          <ArrowLeft aria-hidden /> Campaign
        </Link>
      </Button>
      <PageHeader
        title={d ? `Cost: ${d.campaign.name}` : 'Campaign cost'}
        description={
          d
            ? `${d.campaign.templateName}${d.campaign.startedAt ? ` · started ${formatDateTime(d.campaign.startedAt)}` : ''}`
            : undefined
        }
        actions={
          <Button variant="outline" asChild>
            {/* A plain link: the browser downloads the file with the session cookie. */}
            <a href={`/api/v1/billing/campaigns/${id}/export`} download>
              <Download aria-hidden /> Export CSV
            </a>
          </Button>
        }
      />
      {d && (
        <div className="mb-6 -mt-3">
          <CampaignStatusBadge status={d.campaign.status} />
        </div>
      )}
      <EstimateNotice />

      {cost.isError && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          Could not load the cost: {cost.error.message}
        </p>
      )}
      {!d && !cost.isError && <Skeleton className="h-64" />}
      {d && <CostBody d={d} />}
    </>
  );
}

function CostBody({ d }: { d: CampaignCostDto }) {
  const t = d.totals;
  const money = (n: number) => formatMoney(n, d.currency);
  const sentAnything = d.lines.length > 0;

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          label="Estimated charge"
          value={money(t.estimated)}
          hint={`${formatNumber(t.chargedMessages)} delivered messages · excl. GST`}
        />
        {d.gstRateBps !== null && t.gst !== null ? (
          <Tile
            label={`GST ${formatBps(d.gstRateBps)} (estimated)`}
            value={money(t.gst)}
            hint={`Total with GST ≈ ${money(t.estimatedWithGst)}`}
          />
        ) : (
          <Tile label="GST" value="Not applicable" hint="Business registered outside India" />
        )}
        <Tile
          label="Awaiting delivery"
          value={formatNumber(t.pendingMessages)}
          hint={
            t.pendingMessages > 0
              ? `Up to ${money(t.pendingUpTo)} more if all are delivered`
              : 'No messages waiting for a delivery report'
          }
        />
        <Tile
          label="Meta-reported"
          value={t.actual === null ? 'Not available' : money(t.actual)}
          hint={
            t.actual === null
              ? 'No messages matched with Meta’s figures yet'
              : `${formatNumber(t.reconciledMessages)} of ${formatNumber(t.chargedMessages)} messages matched · difference ${t.variance! >= 0 ? '+' : '−'}${money(Math.abs(t.variance!))}`
          }
          title={META_REPORTED_HINT}
        />
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Messages</CardTitle>
          <CardDescription>
            Meta charges when a message is delivered. Messages that fail are not charged.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Sent (accepted by WhatsApp)" value={d.messages.sent} />
            <Stat label="Delivered (charged)" value={d.messages.delivered} />
            <Stat label="Read" value={d.messages.read} />
            <Stat label="Failed (not charged)" value={d.messages.failed} />
          </dl>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Breakdown by category and rate</CardTitle>
          <CardDescription>
            Rates come from the Meta rate card in effect when each message was sent. Meta’s own
            category from delivery reports is used when it differs from the template’s.
          </CardDescription>
        </CardHeader>
        {!sentAnything ? (
          <CardContent>
            <p className="text-sm text-muted-foreground">No messages have been sent yet.</p>
          </CardContent>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Category</TH>
                <TH>Rate per message</TH>
                <TH className="text-right">Charged</TH>
                <TH className="text-right">Free</TH>
                <TH className="text-right">Not charged</TH>
                <TH className="text-right">Awaiting</TH>
                <TH className="text-right">Estimated</TH>
                <TH className="text-right">Meta-reported</TH>
              </TR>
            </THead>
            <TBody>
              {d.lines.map((l) => (
                <TR key={`${l.category}-${l.version}-${l.rate}`}>
                  <TD className="font-medium">{TEMPLATE_CATEGORY_LABELS[l.category]}</TD>
                  <TD>
                    {l.rate === null ? '—' : formatRate(l.rate, d.currency)}
                    <div className="text-xs text-muted-foreground">
                      {l.version ?? 'No rate card for this country'}
                    </div>
                  </TD>
                  <TD className="text-right tabular-nums">{formatNumber(l.charged)}</TD>
                  <TD className="text-right tabular-nums">{formatNumber(l.free)}</TD>
                  <TD className="text-right tabular-nums">{formatNumber(l.notCharged)}</TD>
                  <TD className="text-right tabular-nums">{formatNumber(l.pending)}</TD>
                  <TD className="text-right tabular-nums">{money(l.estimated)}</TD>
                  <TD className="text-right tabular-nums">
                    {l.actual === null ? '—' : money(l.actual)}
                    {l.actual !== null && l.reconciled < l.charged && (
                      <div className="text-xs text-muted-foreground">
                        {formatNumber(l.reconciled)} of {formatNumber(l.charged)} matched
                      </div>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <div className="mt-4 grid gap-1 text-xs text-muted-foreground">
        {d.lines.some((l) => l.simulated > 0) && (
          <p>Simulated messages never reached WhatsApp and cost nothing.</p>
        )}
        {t.unpricedMessages > 0 && (
          <p>
            {formatNumber(t.unpricedMessages)} delivered messages went to countries without a rate
            card and are not in the estimate.
          </p>
        )}
        <p>
          Meta’s figures for {d.actualsSource.displayPhoneNumber}:{' '}
          <ActualsStatus source={d.actualsSource} /> A message gets a Meta-reported cost only when
          Meta’s count for that day and category matches ours exactly.
        </p>
        <p>
          Estimates use Meta’s list rates. Volume discounts on utility and authentication messages,
          and fees from a provider such as Wati, are not included.
        </p>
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
  value: string;
  hint?: string;
  title?: string;
}) {
  return (
    <Card className="p-4" title={title}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{formatNumber(value)}</dd>
    </div>
  );
}
