import { ArrowDown, ArrowRight, BadgeCheck, LockKeyhole, UserCheck } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ProductPreview } from './product-preview';

const ASSURANCES = [
  { label: 'Official WhatsApp Business Platform', icon: BadgeCheck },
  { label: 'Opt-in and STOP handled for you', icon: UserCheck },
  { label: 'Encrypted credentials', icon: LockKeyhole },
];

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative overflow-hidden">
      {/* Soft brand glow behind the preview. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60rem_30rem_at_85%_-10%,rgba(16,185,129,0.12),transparent_60%),radial-gradient(40rem_24rem_at_100%_40%,rgba(147,51,234,0.08),transparent_60%)]"
      />
      <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] items-center gap-16 px-4 pb-20 pt-12 sm:px-6 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-12 lg:px-8 lg:pb-16 lg:pt-16">
        <div className="max-w-xl">
          <p className="inline-flex items-center gap-2 rounded-full bg-accent px-3.5 py-1.5 text-sm font-medium text-accent-foreground">
            <span className="size-2 rounded-full bg-primary" aria-hidden />
            Business marketing made simple
          </p>
          <h1
            id="hero-title"
            className="mt-6 text-4xl font-extrabold tracking-tight sm:text-5xl xl:text-[3.1rem] xl:leading-[1.1]"
          >
            <span className="block">Reach more customers.</span>{' '}
            <span className="block text-primary">
              Grow your{' '}
              <span className="relative whitespace-nowrap">
                business.
                <svg
                  aria-hidden
                  viewBox="0 0 220 14"
                  preserveAspectRatio="none"
                  className="absolute -bottom-2 left-0 h-3 w-full text-amber-400"
                >
                  <path
                    d="M3 10 C 60 2, 160 2, 217 9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="5"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
            </span>
          </h1>
          <p className="mt-7 text-lg text-pretty text-muted-foreground sm:text-xl">
            Connect with your customers through WhatsApp and more, all from one simple platform.
          </p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row">
            <Button asChild size="lg" className="h-12 rounded-full px-7 text-base">
              <Link href="/register">
                Get Started Free <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="lg"
              className="h-12 rounded-full px-7 text-base"
            >
              <a href="#features">
                Explore Features <ArrowDown aria-hidden />
              </a>
            </Button>
          </div>
          <ul className="mt-9 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
            {ASSURANCES.map(({ label, icon: Icon }) => (
              <li key={label} className="flex items-center gap-1.5">
                <Icon className="size-4 text-primary" aria-hidden />
                {label}
              </li>
            ))}
          </ul>
        </div>
        <ProductPreview className="mx-auto w-full max-w-2xl" />
      </div>
    </section>
  );
}
