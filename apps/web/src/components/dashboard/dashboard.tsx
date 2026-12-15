'use client';

import { useQuery } from '@tanstack/react-query';
import {
  CONSENT_CATEGORIES,
  CONSENT_CATEGORY_LABELS,
  type ConsentCategory,
  type DashboardSummaryDto,
} from '@wa/shared';
import { CheckCircle2, Circle, Megaphone, Smartphone, Users } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/app/app-shell';
import { CampaignStatusBadge } from '@/components/campaigns/campaign-badges';
import { useSession } from '@/components/app/session-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { AccountStatusBadge, SimulatedBadge } from '@/components/whatsapp/badges';
import { apiFetch } from '@/lib/api';
import { formatDate, formatNumber } from '@/lib/format';

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | undefined;
  hint?: string;
}) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      {value === undefined ? (
        <Skeleton className="mt-2 h-8 w-16" />
      ) : (
        <p className="mt-1 text-2xl font-semibold tabular-nums">{formatNumber(value)}</p>
      )}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}

export function Dashboard() {
  const { session } = useSession();
  const summary = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiFetch<DashboardSummaryDto>('/dashboard/summary'),
  });
  const s = summary.data;

  const steps = [
    { done: true, label: 'Create your business account', href: '/settings' },
    {
      done: (s?.contacts.total ?? 0) > 0,
      label: 'Import contacts who agreed to hear from you',
      href: '/contacts/import',
    },
    { done: (s?.groups ?? 0) > 0, label: 'Organise contacts into groups', href: '/contact-groups' },
    {
      done: s?.whatsapp.status === 'connected',
      label: 'Connect your WhatsApp Business number',
      href: '/whatsapp-accounts',
    },
    {
      done: (s?.campaigns.total ?? 0) > 0,
      label: 'Send your first campaign',
      href: '/campaigns',
      soon: true,
    },
  ];
  const allDone = steps.every((x) => x.done);

  return (
    <>
      <PageHeader
        title={`Namaste, ${session.user.fullName.split(' ')[0]}`}
        description={`Here's how ${session.business.name} is getting on.`}
      />
      {summary.isError && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          Could not load your dashboard: {summary.error.message}
        </p>
      )}

      <section aria-label="Key numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          label="Total contacts"
          value={s?.contacts.total}
          hint={s ? `+${formatNumber(s.contacts.addedLast7Days)} in the last 7 days` : undefined}
        />
        <StatCard label="Campaigns" value={s?.campaigns.total} />
        <StatCard label="Messages sent" value={s?.messages.sent} />
        <StatCard label="Delivered" value={s?.messages.delivered} />
        <StatCard label="Failed" value={s?.messages.failed} />
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Recent campaigns</CardTitle>
          </CardHeader>
          <CardContent>
            {s && s.recentCampaigns.length === 0 && (
              <EmptyState
                icon={Megaphone}
                title="No campaigns yet"
                description="Once your WhatsApp number is connected, you can send approved template messages to contacts who opted in."
              />
            )}
            {s && s.recentCampaigns.length > 0 && (
              <ul className="divide-y">
                {s.recentCampaigns.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                    <Link href={`/campaigns/${c.id}`} className="font-medium hover:underline">
                      {c.name}
                    </Link>
                    <span className="flex items-center gap-3 text-sm text-muted-foreground">
                      {formatDate(c.createdAt)}
                      <CampaignStatusBadge status={c.status} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Smartphone className="size-4" aria-hidden /> WhatsApp account
              </CardTitle>
              <CardDescription>
                {s?.whatsapp.displayPhoneNumber ?? 'No number connected yet.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3">
              {s ? (
                <div className="flex flex-wrap items-center gap-2">
                  {s.whatsapp.status === 'not_connected' ? (
                    <Badge variant="muted">Not connected</Badge>
                  ) : (
                    <AccountStatusBadge status={s.whatsapp.status} />
                  )}
                  {s.whatsapp.isSimulated && <SimulatedBadge />}
                </div>
              ) : (
                <Skeleton className="h-6 w-28" />
              )}
              {s && s.whatsapp.status !== 'not_connected' && (
                <p className="text-sm text-muted-foreground">
                  <Link href="/templates?status=approved" className="text-primary hover:underline">
                    {formatNumber(s.whatsapp.approvedTemplates)} approved{' '}
                    {s.whatsapp.approvedTemplates === 1 ? 'template' : 'templates'}
                  </Link>
                </p>
              )}
              <Button variant="outline" size="sm" className="justify-self-start" asChild>
                <Link href="/whatsapp-accounts">
                  {s?.whatsapp.status === 'not_connected' ? 'Connect WhatsApp' : 'Manage'}
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="size-4" aria-hidden /> Consent
              </CardTitle>
              <CardDescription>
                Campaigns reach only contacts opted in to the template&apos;s type of message.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!s ? (
                <Skeleton className="h-16" />
              ) : s.contacts.total === 0 ? (
                <Button asChild variant="outline" size="sm">
                  <Link href="/contacts/import">Import contacts</Link>
                </Button>
              ) : (
                <div className="grid gap-5">
                  {CONSENT_CATEGORIES.map((cat) => (
                    <ConsentBar
                      key={cat}
                      category={cat}
                      total={s.contacts.total}
                      {...s.contacts.consent[cat]}
                    />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {!allDone && (
        <Card className="mt-6 max-w-2xl">
          <CardHeader>
            <CardTitle>Get started</CardTitle>
            <CardDescription>Steps to your first WhatsApp campaign.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-1">
              {steps.map(({ done, label, href, soon }) => (
                <li key={label}>
                  <Link
                    href={href}
                    className="flex items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-muted"
                  >
                    {done ? (
                      <CheckCircle2 className="size-5 text-primary" aria-label="Done" />
                    ) : (
                      <Circle className="size-5 text-muted-foreground" aria-label="To do" />
                    )}
                    <span className={done ? 'text-muted-foreground line-through' : ''}>
                      {label}
                    </span>
                    {soon && !done && (
                      <Badge variant="muted" className="ml-auto">
                        Soon
                      </Badge>
                    )}
                  </Link>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function ConsentBar({
  category,
  total,
  optedIn,
  unknown,
  optedOut,
}: DashboardSummaryDto['contacts']['consent'][ConsentCategory] & {
  category: ConsentCategory;
  total: number;
}) {
  const param = `${category}Consent`;
  const pct = (n: number) => `${(n / total) * 100}%`;
  const rows = [
    {
      label: 'Opted in',
      value: optedIn,
      color: 'bg-primary',
      href: `/contacts?${param}=opted_in`,
    },
    {
      label: 'No consent recorded',
      value: unknown,
      color: 'bg-amber-400',
      href: `/contacts?${param}=unknown`,
    },
    {
      label: 'Opted out',
      value: optedOut,
      color: 'bg-red-400',
      href: `/contacts?${param}=opted_out`,
    },
  ];
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-medium">{CONSENT_CATEGORY_LABELS[category]}</h3>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {rows.map((r) => (
          <div key={r.label} className={r.color} style={{ width: pct(r.value) }} />
        ))}
      </div>
      <ul className="grid gap-1 text-sm">
        {rows.map((r) => (
          <li key={r.label}>
            <Link href={r.href} className="flex items-center gap-2 rounded px-1 hover:bg-muted">
              <span className={`size-2.5 rounded-full ${r.color}`} aria-hidden />
              <span className="flex-1">{r.label}</span>
              <span className="tabular-nums">{formatNumber(r.value)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
