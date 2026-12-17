'use client';

import { useQuery } from '@tanstack/react-query';
import type { PlatformStatusDto, StatusSection } from '@wa/shared';
import { AlertTriangle } from 'lucide-react';
import { PageHeader } from '@/components/app/app-shell';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

const DAY_MS = 86_400_000;

export const formatBytes = (n: number) => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
};

const usd = (amount: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);

/** What to do about the errors the collector reports, in plain words. */
function hint(error: string): string | null {
  if (/not authorized|AccessDenied/i.test(error)) {
    return 'The server’s IAM role is missing a read permission: see “Server & AWS page” in infrastructure/aws-ec2/README.md.';
  }
  if (error === 'Not collected') {
    return 'The server writes this every hour; it appears after the next deploy or run.';
  }
  return null;
}

function Problem({ error }: { error: string }) {
  const h = hint(error);
  return (
    <div role="alert" className="flex gap-2 text-sm text-muted-foreground">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
      <div>
        <p>{h ?? 'Could not read this.'}</p>
        {error !== 'Not collected' && <p className="mt-1 text-xs break-all">{error}</p>}
      </div>
    </div>
  );
}

function Section<T>({
  title,
  description,
  section,
  children,
}: {
  title: string;
  description?: string;
  section: StatusSection<T>;
  children: (data: T) => React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        {section.ok ? children(section.data) : <Problem error={section.error} />}
      </CardContent>
    </Card>
  );
}

function Meter({ label, used, total }: { label: string; used: number; total: number }) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className="h-2 overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn('h-full rounded-full', pct >= 85 ? 'bg-destructive' : 'bg-primary')}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tracking-tight">{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export function PlatformPage() {
  const status = useQuery({
    queryKey: ['platform-status'],
    queryFn: () => apiFetch<PlatformStatusDto>('/platform/status'),
    refetchInterval: 5 * 60_000,
  });
  const s = status.data;
  const now = Date.now();

  return (
    <>
      <PageHeader
        title="Server & AWS"
        description={
          s?.collectedAt
            ? `Only you can see this page. Updated ${formatDateTime(s.collectedAt)}; the server refreshes it every hour, using only free AWS APIs.`
            : 'Only you can see this page. The server refreshes it every hour, using only free AWS APIs.'
        }
      />
      {status.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load the status.
        </p>
      )}
      {status.isPending && (
        <div className="grid gap-4 md:grid-cols-2" aria-busy="true">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      )}
      {s && (
        <div className="grid max-w-5xl gap-4 md:grid-cols-2">
          <Section title="Free plan credits" section={s.plan}>
            {(plan) => {
              const days = plan.expiresAt
                ? Math.ceil((new Date(plan.expiresAt).getTime() - now) / DAY_MS)
                : null;
              const lowCredits = plan.remainingCredits && plan.remainingCredits.amount < 20;
              const ending = days !== null && days <= 30;
              return (
                <div className="grid gap-3">
                  <div className="grid grid-cols-2 gap-4">
                    <Stat
                      label="Credits left"
                      value={
                        plan.remainingCredits
                          ? usd(plan.remainingCredits.amount, plan.remainingCredits.currency)
                          : '—'
                      }
                    />
                    <Stat
                      label="Plan ends"
                      value={plan.expiresAt ? formatDate(plan.expiresAt) : '—'}
                      note={days !== null ? `${days} days left` : undefined}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {plan.type === 'FREE'
                      ? `AWS Free plan (${plan.status.toLowerCase()}): usage is paid from these credits and your card is not charged. When the credits run out or the plan ends, upgrade to a paid plan to keep the server running.`
                      : `Plan: ${plan.type.toLowerCase()} (${plan.status.toLowerCase()}).`}
                  </p>
                  {(lowCredits || ending) && (
                    <p role="status" className="text-sm font-medium text-destructive">
                      {ending
                        ? 'The Free plan ends within 30 days: decide whether to upgrade.'
                        : 'Credits are running low.'}
                    </p>
                  )}
                </div>
              );
            }}
          </Section>

          <Section
            title="This month’s AWS charges"
            description={`Billing period ${formatDate(s.billingPeriod.start)} – ${formatDate(s.billingPeriod.end)}. AWS issues the bill around ${formatDate(s.billingPeriod.nextInvoiceAround)}.`}
            section={s.charges}
          >
            {(charges) =>
              charges ? (
                <Stat
                  label="Estimated so far"
                  value={usd(charges.amount, charges.currency)}
                  note={`AWS estimate as of ${formatDateTime(charges.asOf)}, before credits`}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  AWS has not published an estimate yet. Turn on “Receive CloudWatch billing alerts”
                  in Billing preferences; the first figure appears within a day.
                </p>
              )
            }
          </Section>

          <Section title="Server disk" section={s.disk}>
            {(d) => (
              <div className="grid gap-2">
                <Stat
                  label="Free"
                  value={formatBytes(d.freeBytes)}
                  note={`${formatBytes(d.usedBytes)} used of ${formatBytes(d.totalBytes)}`}
                />
                <Meter label="Disk used" used={d.usedBytes} total={d.totalBytes} />
              </div>
            )}
          </Section>

          <Section title="Server memory" section={s.memory}>
            {(m) => (
              <div className="grid gap-2">
                <Stat
                  label="Available"
                  value={formatBytes(m.availableBytes)}
                  note={`of ${formatBytes(m.totalBytes)}`}
                />
                <Meter
                  label="Memory used"
                  used={m.totalBytes - m.availableBytes}
                  total={m.totalBytes}
                />
              </div>
            )}
          </Section>

          <Section
            title="S3 storage (backups)"
            description="S3 publishes bucket sizes once a day. Old backups are deleted after 30 days."
            section={s.s3}
          >
            {(buckets) =>
              buckets.length === 0 ? (
                <p className="text-sm text-muted-foreground">No bucket configured.</p>
              ) : (
                <ul className="grid gap-3">
                  {buckets.map((b) => (
                    <li key={b.bucket}>
                      <p className="truncate text-sm font-medium">{b.bucket}</p>
                      <p className="text-sm text-muted-foreground">
                        {b.sizeBytes === null
                          ? 'No daily figure from S3 yet.'
                          : `${formatBytes(b.sizeBytes)} in ${b.objects ?? '?'} files (as of ${formatDate(b.asOf!)})`}
                      </p>
                    </li>
                  ))}
                </ul>
              )
            }
          </Section>

          <div className="md:col-span-2">
            <Section
              title="Free tier usage this month"
              description="What AWS includes for free, how much is used, and its forecast for the month."
              section={s.freeTier}
            >
              {(usages) =>
                usages.length === 0 ? (
                  <p className="text-sm text-muted-foreground">AWS reports no free tier usage.</p>
                ) : (
                  <ul className="divide-y" aria-label="Free tier usage">
                    {usages.map((u, i) => (
                      <li key={i} className="grid gap-1.5 py-2.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <p className="text-sm font-medium">{u.service}</p>
                          <p
                            className={cn(
                              'text-sm tabular-nums',
                              u.forecast > u.limit ? 'text-destructive' : 'text-muted-foreground',
                            )}
                          >
                            {u.used.toLocaleString('en-US', { maximumFractionDigits: 2 })} of{' '}
                            {u.limit.toLocaleString('en-US')} {u.unit}
                            {u.forecast > u.limit && ' · forecast over the free amount'}
                          </p>
                        </div>
                        <p className="text-xs text-muted-foreground">{u.description}</p>
                        <Meter
                          label={`${u.service} free tier used`}
                          used={u.used}
                          total={u.limit}
                        />
                      </li>
                    ))}
                  </ul>
                )
              }
            </Section>
          </div>
        </div>
      )}
    </>
  );
}
