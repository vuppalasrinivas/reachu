import { ArrowRight, Mail } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { SITE } from '@/lib/site';

export function About() {
  return (
    <section id="about" aria-labelledby="about-title" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:items-center lg:px-8">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-primary">About</p>
          <h2
            id="about-title"
            className="mt-3 text-3xl font-bold tracking-tight text-balance sm:text-4xl"
          >
            Made for India’s small businesses
          </h2>
        </div>
        <div className="space-y-4 text-lg text-pretty text-muted-foreground">
          <p>
            Your customers already use WhatsApp every day. Reachu gives shops, restaurants, clinics
            and online stores a simple way to reach them there, without spreadsheets or risky
            automation tools.
          </p>
          <p>
            We start with WhatsApp campaigns done properly: only to people who said yes, with an
            easy way to say no, and clear reports on what happened.
          </p>
        </div>
      </div>
    </section>
  );
}

export function ContactCta() {
  return (
    <section
      id="contact"
      aria-labelledby="contact-title"
      className="scroll-mt-20 px-4 pb-20 sm:px-6 sm:pb-24 lg:px-8"
    >
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-700 via-emerald-600 to-teal-600 px-6 py-14 text-center text-white shadow-xl sm:px-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-20 -top-20 size-72 rounded-full bg-white/10 blur-2xl"
        />
        <h2
          id="contact-title"
          className="text-3xl font-bold tracking-tight text-balance sm:text-4xl"
        >
          Ready to reach more customers?
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-lg text-pretty text-emerald-50">
          Create your account in minutes, or write to us with any question.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Button
            asChild
            size="lg"
            className="h-12 rounded-full bg-white px-7 text-base text-emerald-800 hover:bg-emerald-50"
          >
            <Link href="/register">
              Get Started Free <ArrowRight aria-hidden />
            </Link>
          </Button>
          <Button
            asChild
            size="lg"
            variant="outline"
            className="h-12 rounded-full border-white/40 bg-transparent px-7 text-base text-white hover:bg-white/10"
          >
            <a href={`mailto:${SITE.contactEmail}`}>
              <Mail aria-hidden /> {SITE.contactEmail}
            </a>
          </Button>
        </div>
      </div>
    </section>
  );
}
