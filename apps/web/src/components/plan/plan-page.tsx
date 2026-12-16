'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CANCELLED_SUBSCRIPTION_STATES,
  PAID_PLAN_IDS,
  PLANS,
  PLAN_IDS,
  PLAN_LIMIT_LABELS,
  formatLimit,
  formatPlanPrice,
  type CheckoutSessionDto,
  type PaidPlanId,
  type PlanLimits,
  type PlanOverviewDto,
  type SubscriptionStatus,
} from '@wa/shared';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, apiFetch } from '@/lib/api';
import { openSubscriptionCheckout } from '@/lib/cashfree';
import { formatDate, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

const PLAN_KEY = ['billing', 'plan'];
const LIMIT_KINDS = Object.keys(PLAN_LIMIT_LABELS) as (keyof PlanLimits)[];

/** A mandate that can still charge, or may again: the owner can cancel it. */
const CANCELLABLE: readonly SubscriptionStatus[] = [
  'active',
  'bank_approval_pending',
  'on_hold',
  'paused',
  'customer_paused',
];

/** One line on where the subscription stands, or null when there is nothing to say. */
function statusLine(o: PlanOverviewDto): string | null {
  const s = o.subscription;
  if (!s) return null;
  const name = PLANS[s.plan].name;
  const end = s.currentPeriodEnd ? formatDate(s.currentPeriodEnd) : null;
  switch (s.status) {
    case 'initialized':
      return `Waiting for payment for the ${name} plan. Closed the payment page? Choose the plan again.`;
    case 'active':
      return end ? `Next payment on ${end}.` : 'Active.';
    case 'bank_approval_pending':
      return 'Your bank is approving the auto-pay mandate, which can take a few days. The plan is active meanwhile.';
    case 'on_hold':
      return 'The last payment failed, so Starter limits apply. Cancel the plan and choose it again to pay another way.';
    case 'paused':
    case 'customer_paused':
      return 'Payments are paused from your bank or UPI app, so Starter limits apply until they resume.';
    default:
      if (CANCELLED_SUBSCRIPTION_STATES.includes(s.status) && o.plan !== 'starter') {
        return `Cancelled. You keep ${name} until ${end ?? 'the end of this period'}, then move to Starter.`;
      }
      return null;
  }
}

export function PlanPage() {
  const { session } = useSession();
  const isOwner = session.role === 'owner';
  const queryClient = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const overview = useQuery({
    queryKey: PLAN_KEY,
    queryFn: () => apiFetch<PlanOverviewDto>('/billing/plan'),
    // While a checkout is open, look again so a finished payment shows up by itself.
    refetchInterval: (q) => (q.state.data?.subscription?.status === 'initialized' ? 10_000 : false),
  });
  const start = useMutation({
    mutationFn: async (plan: PaidPlanId) => {
      const session = await apiFetch<CheckoutSessionDto>('/billing/subscription', {
        method: 'POST',
        body: { plan },
      });
      // Leaves for Cashfree's checkout; Cashfree returns to this page afterwards.
      await openSubscriptionCheckout(session.sessionId, session.mode);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Could not start payment'),
  });
  const cancel = useMutation({
    mutationFn: () => apiFetch<PlanOverviewDto>('/billing/subscription/cancel', { method: 'POST' }),
    onSuccess: (data) => {
      queryClient.setQueryData(PLAN_KEY, data);
      toast.success(
        data.plan === 'starter'
          ? 'Plan cancelled. No monthly payment had been taken, so Starter applies now.'
          : 'Plan cancelled. It stays active until the end of the period you paid for.',
      );
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Could not cancel'),
  });

  const o = overview.data;
  const sub = o?.subscription;
  const cancellable = sub ? CANCELLABLE.includes(sub.status) : false;
  // A new plan can be chosen on Starter with no live mandate (not mid-way through a paid period).
  const canChoosePlan = isOwner && o?.paymentsMode != null && o.plan === 'starter' && !cancellable;
  const line = o ? statusLine(o) : null;

  return (
    <>
      <PageHeader
        title="Plan"
        description="Your Reachu plan and its limits. WhatsApp message charges are billed by Meta separately."
      />
      {!o ? (
        <Skeleton className="h-48 w-full max-w-3xl" />
      ) : (
        <div className="grid max-w-5xl gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {PLANS[o.plan].name}
                <Badge variant="muted">
                  {formatPlanPrice(o.plan)}
                  {o.plan !== 'starter' && ' / month'}
                </Badge>
              </CardTitle>
              {line && <CardDescription>{line}</CardDescription>}
            </CardHeader>
            <CardContent className="grid gap-5">
              <dl className="grid gap-4 sm:grid-cols-2">
                {LIMIT_KINDS.map((kind) => {
                  const used = o.usage[kind];
                  const limit = o.limits[kind];
                  const pct = Math.min(100, Math.round((used / limit) * 100));
                  return (
                    <div key={kind}>
                      <dt className="text-sm text-muted-foreground">{PLAN_LIMIT_LABELS[kind]}</dt>
                      <dd className="mt-1 text-sm font-medium">
                        {formatNumber(used)} of {formatNumber(limit)}
                      </dd>
                      <div
                        className="mt-2 h-2 rounded-full bg-muted"
                        role="progressbar"
                        aria-label={`${PLAN_LIMIT_LABELS[kind]} used`}
                        aria-valuenow={used}
                        aria-valuemin={0}
                        aria-valuemax={limit}
                      >
                        <div
                          className={cn(
                            'h-2 rounded-full bg-primary',
                            used >= limit && 'bg-destructive',
                          )}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </dl>
              {isOwner && cancellable && (
                <Button variant="outline" className="w-fit" onClick={() => setConfirmCancel(true)}>
                  Cancel plan
                </Button>
              )}
            </CardContent>
          </Card>

          {!o.paymentsMode ? (
            <p className="text-sm text-muted-foreground">Paid plans open soon.</p>
          ) : !isOwner ? (
            <p className="text-sm text-muted-foreground">
              Only the business owner can change the plan.
            </p>
          ) : o.paymentsMode === 'sandbox' ? (
            <p className="text-sm text-muted-foreground">
              Test mode: payments go to Cashfree’s sandbox and no real money is charged.
            </p>
          ) : null}

          <ul className="grid gap-4 md:grid-cols-3" aria-label="Plans">
            {PLAN_IDS.map((id) => {
              const plan = PLANS[id];
              const current = id === o.plan;
              const paid = (PAID_PLAN_IDS as readonly string[]).includes(id);
              const canChoose = paid && canChoosePlan;
              return (
                <li key={id}>
                  <Card
                    className={cn('h-full', current && 'border-primary ring-1 ring-primary/30')}
                  >
                    <CardHeader>
                      <CardTitle>{plan.name}</CardTitle>
                      <CardDescription>
                        <span className="text-2xl font-bold text-foreground">
                          {formatPlanPrice(id)}
                        </span>
                        {paid && ' / month'}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="grid gap-4">
                      <ul className="grid gap-2 text-sm">
                        {LIMIT_KINDS.map((kind) => (
                          <li key={kind} className="flex gap-2">
                            <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                            {formatLimit(kind, plan.limits[kind])}
                          </li>
                        ))}
                      </ul>
                      {current ? (
                        <Badge className="w-fit">Current plan</Badge>
                      ) : canChoose ? (
                        <Button
                          className="w-fit"
                          loading={start.isPending && start.variables === id}
                          disabled={start.isPending}
                          onClick={() => start.mutate(id as PaidPlanId)}
                        >
                          Choose {plan.name}
                        </Button>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
          {o.plan !== 'starter' && (
            <p className="text-sm text-muted-foreground">
              To switch plans, cancel this one and choose the new plan when the paid period ends.
            </p>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel your plan?"
        description="No more payments will be taken. If a monthly payment has been taken, you keep the plan until the end of that month; if not, Starter limits apply straight away. Nothing is deleted."
        confirmLabel="Cancel plan"
        onConfirm={() =>
          cancel.mutateAsync().then(
            () => undefined,
            () => undefined, // already shown as a toast
          )
        }
      />
    </>
  );
}
