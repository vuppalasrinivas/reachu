import { cn } from '@/lib/utils';
import { FEATURES, INDUSTRIES } from './content';
import { SectionHeading } from './section-heading';

export function Features() {
  return (
    <section
      id="features"
      aria-labelledby="features-title"
      className="scroll-mt-20 pb-20 pt-24 sm:pb-24 sm:pt-28"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          id="features-title"
          eyebrow="Features"
          title="Everything you need to market on WhatsApp"
          description="From your contact list to the last reply, Reachu keeps campaigns simple and your customers’ choices respected."
        />
        <ul className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
          {FEATURES.map(({ title, description, icon: Icon, tone }) => (
            <li
              key={title}
              className="group rounded-2xl border bg-white p-6 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <span className={cn('flex size-11 items-center justify-center rounded-xl', tone)}>
                <Icon className="size-5" aria-hidden />
              </span>
              <h3 className="mt-5 font-semibold">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Industries() {
  return (
    <section
      aria-labelledby="industries-title"
      className="border-y bg-gradient-to-b from-emerald-50/70 to-white py-14"
    >
      <div className="mx-auto max-w-5xl px-4 text-center sm:px-6">
        <h2 id="industries-title" className="text-xl font-semibold tracking-tight sm:text-2xl">
          Built for businesses across India
        </h2>
        <ul className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
          {INDUSTRIES.map(({ label, icon: Icon }) => (
            <li
              key={label}
              className="flex flex-col items-center gap-2 text-sm text-muted-foreground"
            >
              <Icon className="size-7 text-foreground/70" aria-hidden />
              {label}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
