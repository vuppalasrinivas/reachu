'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  RECIPIENT_STATUSES,
  RECIPIENT_STATUS_LABELS,
  SKIP_REASON_LABELS,
  SKIP_REASONS,
  type CampaignDto,
  type CampaignReportDto,
  type CampaignRecipientDto,
  type CampaignStatus,
  type ContactGroupDto,
  type Paginated,
} from '@wa/shared';
import {
  AlertTriangle,
  ArrowLeft,
  Copy,
  IndianRupee,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { languageLabel } from '@/components/templates/template-badges';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Pagination } from '@/components/ui/pagination';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { SimulatedBadge } from '@/components/whatsapp/badges';
import { ApiError, apiFetch, qs } from '@/lib/api';
import {
  formatDateTime,
  formatMoney,
  formatNumber,
  formatPercent,
  formatPhone,
  formatRupees,
} from '@/lib/format';
import { CampaignStatusBadge, RecipientStatusBadge } from './campaign-badges';

const LIVE: CampaignStatus[] = ['queued', 'sending'];
/** Delivery reports keep arriving after sending ends; refresh slowly for a day. */
const REPORT_WINDOW_MS = 24 * 3_600_000;

function refreshMs(c: CampaignDto | undefined): number | false {
  if (!c) return false;
  if (LIVE.includes(c.status)) return 3000;
  if (c.startedAt && Date.now() - new Date(c.startedAt).getTime() < REPORT_WINDOW_MS) return 15_000;
  return false;
}

export function CampaignDetail({ id }: { id: string }) {
  const campaign = useQuery({
    queryKey: ['campaigns', id],
    queryFn: () => apiFetch<CampaignDto>(`/campaigns/${id}`),
    refetchInterval: (q) => refreshMs(q.state.data),
  });
  if (campaign.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load this campaign: {campaign.error.message}
      </p>
    );
  }
  if (!campaign.data) return <Skeleton className="h-96" />;
  return <CampaignView c={campaign.data} />;
}

type Action = 'pause' | 'resume' | 'cancel' | 'delete' | 'duplicate' | 'refresh';

function CampaignView({ c }: { c: CampaignDto }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { session } = useSession();
  const isAdmin = session.role !== 'member';
  const [confirm, setConfirm] = useState<'cancel' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const live = LIVE.includes(c.status);

  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => apiFetch<ContactGroupDto[]>('/contact-groups'),
    enabled: c.audience.type === 'groups',
  });

  async function act(action: Action) {
    setBusy(action);
    setError(null);
    try {
      if (action === 'delete') {
        await apiFetch(`/campaigns/${c.id}`, { method: 'DELETE' });
        await qc.invalidateQueries({ queryKey: ['campaigns'] });
        router.push('/campaigns');
        return;
      }
      const res = await apiFetch<CampaignDto>(`/campaigns/${c.id}/${action}`, { method: 'POST' });
      if (action === 'duplicate') {
        router.push(`/campaigns/${res.id}/edit`);
        return;
      }
      qc.setQueryData(['campaigns', c.id], res);
      await qc.invalidateQueries({ queryKey: ['campaigns'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(null);
    }
  }

  /** Reload the counts, delivery report and recipients now, without waiting for auto-refresh. */
  async function refresh() {
    setBusy('refresh');
    await qc.refetchQueries({ queryKey: ['campaigns', c.id], type: 'active' });
    setBusy(null);
  }

  const n = c.counts;
  const done = n.submitted + n.failed + n.skipped + n.cancelled;
  const progress = n.recipients ? Math.round((done / n.recipients) * 100) : 0;
  const audience =
    c.audience.type === 'all'
      ? 'All contacts'
      : (groups.data
          ?.filter((g) => c.audience.type === 'groups' && c.audience.groupIds.includes(g.id))
          .map((g) => g.name)
          .join(', ') ?? 'Selected groups');

  const actions = (
    <div className="flex flex-wrap gap-2">
      {c.status === 'draft' && (
        <>
          <Button asChild>
            <Link href={`/campaigns/${c.id}/edit`}>
              <Pencil aria-hidden /> Edit and send
            </Link>
          </Button>
          <Button variant="outline" onClick={() => setConfirm('delete')}>
            <Trash2 aria-hidden /> Delete
          </Button>
        </>
      )}
      {c.status === 'sending' && (
        <Button variant="outline" onClick={() => act('pause')} loading={busy === 'pause'}>
          <Pause aria-hidden /> Pause
        </Button>
      )}
      {c.status === 'paused' && isAdmin && (
        <Button onClick={() => act('resume')} loading={busy === 'resume'}>
          <Play aria-hidden /> Resume
        </Button>
      )}
      {['scheduled', 'queued', 'sending', 'paused'].includes(c.status) && isAdmin && (
        <Button variant="outline" onClick={() => setConfirm('cancel')}>
          <X aria-hidden /> Cancel campaign
        </Button>
      )}
      {c.status !== 'draft' && c.status !== 'scheduled' && (
        <>
          <Button variant="ghost" onClick={refresh} loading={busy === 'refresh'}>
            <RefreshCw aria-hidden /> Refresh
          </Button>
          <Button variant="ghost" asChild>
            <Link href={`/campaigns/${c.id}/cost`}>
              <IndianRupee aria-hidden /> Cost
            </Link>
          </Button>
        </>
      )}
      <Button variant="ghost" onClick={() => act('duplicate')} loading={busy === 'duplicate'}>
        <Copy aria-hidden /> Duplicate
      </Button>
    </div>
  );

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-2 -ml-2" asChild>
        <Link href="/campaigns">
          <ArrowLeft aria-hidden /> Campaigns
        </Link>
      </Button>
      <PageHeader
        title={c.name}
        description={`${c.template.name} · ${languageLabel(c.template.language)} · ${c.account.displayPhoneNumber}`}
        actions={actions}
      />
      <div className="mb-6 -mt-3 flex flex-wrap items-center gap-2">
        <CampaignStatusBadge status={c.status} />
        {c.account.isSimulated && <SimulatedBadge />}
        {c.account.provider === 'wati' && (
          <span className="text-xs text-muted-foreground">via Wati</span>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {c.failureReason && (
        <p className="mb-6 flex max-w-3xl gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-950">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {c.failureReason}
            {c.status === 'paused' && ' Fix the problem, then resume.'}
          </span>
        </p>
      )}
      {c.status === 'scheduled' && c.scheduledAt && (
        <p className="mb-6 text-sm">
          Scheduled for <strong>{formatDateTime(c.scheduledAt)}</strong>. Contacts are checked again
          for opt-in when it starts.
        </p>
      )}

      {c.status !== 'draft' && c.status !== 'scheduled' && (
        <Card className="mb-6">
          <CardContent className="grid gap-4 pt-6">
            <div>
              <div className="mb-1 flex justify-between text-sm">
                <span>{live ? 'Sending…' : 'Progress'}</span>
                <span>{progress}%</span>
              </div>
              <div
                className="h-2 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Campaign progress"
              >
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">
              <Stat label="Audience" value={n.recipients} />
              <Stat label="Accepted by WhatsApp" value={n.submitted} />
              <Stat label="Delivered" value={n.delivered} />
              <Stat label="Read" value={n.read} />
              <Stat label="Replies" value={n.replied} />
              <Stat label="Failed" value={n.failed + n.undelivered} />
              <Stat label="Not sent" value={n.skipped} />
              <Stat label="Opted out" value={n.optedOut} />
            </dl>
            <p className="text-xs text-muted-foreground">
              {live && n.pending > 0 && `${formatNumber(n.pending)} still waiting to send. `}
              “Accepted” means WhatsApp received the message; it counts as delivered only when
              WhatsApp confirms delivery to the phone.
              {c.account.provider === 'wati' &&
                ' Wati does not report delivery to this app yet, so these stay at accepted.'}
              {n.cancelled > 0 && ` ${formatNumber(n.cancelled)} were cancelled before sending.`}
            </p>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <Card className="self-start">
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-y-2 text-sm">
              <Row label="Audience" value={audience} />
              <Row
                label={c.startedAt ? 'Estimate before sending' : 'Estimated cost'}
                value={
                  c.estimatedCostPaise !== null ? `≈ ${formatRupees(c.estimatedCostPaise)}` : '—'
                }
              />
              {c.startedAt && (
                <Row
                  label="Estimated spend so far"
                  value={
                    <Link href={`/campaigns/${c.id}/cost`} className="hover:underline">
                      ≈ {formatMoney(c.cost.estimated, c.cost.currency)} excl. GST
                    </Link>
                  }
                />
              )}
              <Row
                label="Created"
                value={`${formatDateTime(c.createdAt)}${c.createdBy ? ` by ${c.createdBy.fullName}` : ''}`}
              />
              {c.startedAt && <Row label="Started" value={formatDateTime(c.startedAt)} />}
              {c.completedAt && <Row label="Finished" value={formatDateTime(c.completedAt)} />}
            </dl>
          </CardContent>
        </Card>
        {c.status !== 'draft' && c.status !== 'scheduled' && (
          <div className="grid min-w-0 gap-6">
            <DeliveryReport c={c} />
            <Recipients campaignId={c.id} live={live} />
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Cancel this campaign?"
        description="Messages not yet sent will not go out. Messages WhatsApp already accepted cannot be recalled."
        confirmLabel="Cancel campaign"
        onConfirm={() => act('cancel')}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this draft?"
        description="The draft is removed. Nothing has been sent."
        onConfirm={() => act('delete')}
      />
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold">{formatNumber(value)}</dd>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/**
 * Funnel as ranked horizontal bars in one hue (each stage is a subset of the one above), with the
 * value at the bar tip and the share of accepted messages beside it. Then why messages were not
 * sent or not delivered.
 */
function DeliveryReport({ c }: { c: CampaignDto }) {
  const report = useQuery({
    queryKey: ['campaigns', c.id, 'report', c.counts],
    queryFn: () => apiFetch<CampaignReportDto>(`/analytics/campaigns/${c.id}`),
    placeholderData: keepPreviousData,
  });
  const n = c.counts;
  const stages = [
    { label: 'Accepted by WhatsApp', value: n.submitted },
    { label: 'Delivered', value: n.delivered },
    { label: 'Read', value: n.read },
    { label: 'Replied', value: n.replied },
  ];
  const r = report.data;
  const skipped = r ? SKIP_REASONS.filter((k) => r.skipped[k] > 0) : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Delivery</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6">
        <dl className="grid gap-3">
          {stages.map((s) => (
            <div
              key={s.label}
              className="grid grid-cols-[9rem_minmax(0,1fr)] items-center gap-3 text-sm"
            >
              <dt className="text-muted-foreground">{s.label}</dt>
              <dd className="flex items-center gap-2">
                <div className="h-4 min-w-0 flex-1">
                  <div
                    className="h-full rounded-r-[4px]"
                    style={{
                      width: `${n.submitted ? (s.value / n.submitted) * 100 : 0}%`,
                      minWidth: s.value > 0 ? 2 : 0,
                      background: '#257de0',
                    }}
                  />
                </div>
                <span className="w-24 shrink-0 text-right tabular-nums">
                  <strong>{formatNumber(s.value)}</strong>{' '}
                  <span className="text-xs text-muted-foreground">
                    {formatPercent(s.value, n.submitted)}
                  </span>
                </span>
              </dd>
            </div>
          ))}
        </dl>

        {r && (r.failures.length > 0 || skipped.length > 0) && (
          <div className="grid gap-4 sm:grid-cols-2">
            {r.failures.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-medium">Why messages failed</h3>
                <ul className="grid gap-1.5 text-sm">
                  {r.failures.map((f) => (
                    <li key={`${f.stage}-${f.code}`} className="flex justify-between gap-3">
                      <span>
                        {f.title}
                        <span className="block text-xs text-muted-foreground">
                          {f.stage === 'send' ? 'WhatsApp refused it' : 'Not delivered'}
                          {f.code && ` · code ${f.code}`}
                        </span>
                      </span>
                      <strong className="tabular-nums">{formatNumber(f.count)}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {skipped.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-medium">Why contacts were not messaged</h3>
                <ul className="grid gap-1.5 text-sm">
                  {skipped.map((k) => (
                    <li key={k} className="flex justify-between gap-3">
                      <span>{SKIP_REASON_LABELS[k]}</span>
                      <strong className="tabular-nums">{formatNumber(r.skipped[k])}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        {c.cost.chargedMessages > 0 && (
          <p className="text-xs text-muted-foreground">
            Estimated Meta charges for delivered messages:{' '}
            {formatMoney(c.cost.estimated, c.cost.currency)} excl. GST (your invoice from Meta
            {c.account.provider === 'wati' ? ' or Wati' : ''} is final).{' '}
            <Link href={`/campaigns/${c.id}/cost`} className="underline">
              See the cost breakdown
            </Link>
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Recipients({ campaignId, live }: { campaignId: string; live: boolean }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const filters = { status: status || undefined, page, pageSize: 50 };
  const recipients = useQuery({
    queryKey: ['campaigns', campaignId, 'recipients', filters],
    queryFn: () =>
      apiFetch<Paginated<CampaignRecipientDto>>(
        `/campaigns/${campaignId}/recipients${qs(filters)}`,
      ),
    placeholderData: keepPreviousData,
    refetchInterval: live ? 3000 : false,
  });

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>Recipients</CardTitle>
        <NativeSelect
          aria-label="Recipient status"
          className="w-48"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          {RECIPIENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {RECIPIENT_STATUS_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
      </CardHeader>
      {recipients.data && recipients.data.data.length === 0 ? (
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {live ? 'Preparing recipients…' : 'No recipients match.'}
          </p>
        </CardContent>
      ) : (
        <>
          <Table>
            <THead>
              <TR>
                <TH>Contact</TH>
                <TH>Status</TH>
                <TH>Details</TH>
              </TR>
            </THead>
            <TBody>
              {recipients.data?.data.map((r) => (
                <TR key={r.id}>
                  <TD>
                    <Link className="font-medium hover:underline" href={`/contacts/${r.contactId}`}>
                      {r.name || formatPhone(r.phone)}
                    </Link>
                    {r.name && (
                      <div className="text-xs text-muted-foreground">{formatPhone(r.phone)}</div>
                    )}
                  </TD>
                  <TD>
                    <div className="flex flex-wrap gap-1">
                      <RecipientStatusBadge
                        status={r.status}
                        skipReason={r.skipReason}
                        delivery={r.delivery?.status}
                      />
                      {r.repliedAt && (
                        <span className="rounded-full border px-2 py-0.5 text-xs">Replied</span>
                      )}
                    </div>
                  </TD>
                  <TD className="text-xs text-muted-foreground">
                    {recipientDetail(r)}
                    {r.lastReply && (
                      <p className="mt-1 line-clamp-2 text-foreground" title={r.lastReply.text}>
                        Replied {formatDateTime(r.lastReply.at)}: “{r.lastReply.text}”
                      </p>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {recipients.data && (
            <Pagination
              page={page}
              pageSize={50}
              total={recipients.data.meta.total}
              onPage={setPage}
            />
          )}
        </>
      )}
    </Card>
  );
}

function recipientDetail(r: CampaignRecipientDto): string {
  const d = r.delivery;
  if (d?.status === 'failed')
    return `${d.errorTitle ?? 'Not delivered'}${d.errorCode ? ` (${d.errorCode})` : ''}`;
  if (d?.readAt) return `Read ${formatDateTime(d.readAt)}`;
  if (d?.deliveredAt) return `Delivered ${formatDateTime(d.deliveredAt)}`;
  if (r.errorMessage) return `${r.errorMessage}${r.errorCode ? ` (${r.errorCode})` : ''}`;
  return r.submittedAt ? `Accepted ${formatDateTime(r.submittedAt)}` : '';
}
