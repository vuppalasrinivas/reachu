import { PLANS as PLANS_BY_ID, formatPlanPrice } from '@wa/shared';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { SITE } from '@/lib/site';
import { cn } from '@/lib/utils';
import { PLANS } from './content';
import { SectionHeading } from './section-heading';

export function Pricing() {
  return (
    <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          id="pricing-title"
          eyebrow="Pricing"
          title="Simple plans for every stage"
          description="Start free. Upgrade when you need more contacts or numbers, and cancel any time."
        />
        <ul className="mx-auto mt-14 grid max-w-5xl gap-6 lg:grid-cols-3">
          {PLANS.map((plan) => (
            <li
              key={plan.id}
              className={cn(
                'relative flex flex-col rounded-3xl border bg-white p-7 shadow-sm',
                plan.highlighted &&
                  'border-primary/40 shadow-xl shadow-emerald-900/10 ring-1 ring-primary/30 lg:-my-3 lg:py-10',
              )}
            >
              {plan.highlighted && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">
                  Recommended
                </span>
              )}
              <h3 className="text-lg font-semibold">{PLANS_BY_ID[plan.id].name}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{plan.audience}</p>
              <p className="mt-6 text-3xl font-bold tracking-tight">{formatPlanPrice(plan.id)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {plan.id === 'starter' ? 'No card needed' : 'per month, billed monthly'}
              </p>
              <ul className="mt-6 grid gap-3 text-sm">
                {plan.features.map((f) => (
                  <li key={f} className="flex gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                    {f}
                  </li>
                ))}
              </ul>
              <Button
                asChild
                size="lg"
                variant={plan.highlighted ? 'default' : 'outline'}
                className="mt-8 rounded-full"
              >
                {plan.cta.href === 'register' ? (
                  <Link href="/register">{plan.cta.label}</Link>
                ) : (
                  <a
                    href={`mailto:${SITE.contactEmail}?subject=${encodeURIComponent(`Reachu ${PLANS_BY_ID[plan.id].name} plan`)}`}
                  >
                    {plan.cta.label}
                  </a>
                )}
              </Button>
            </li>
          ))}
        </ul>
        <p className="mx-auto mt-10 max-w-2xl text-center text-sm text-muted-foreground">
          WhatsApp message charges are set and billed by Meta, separately from Reachu. You see an
          estimate before every campaign.
        </p>
      </div>
    </section>
  );
}
