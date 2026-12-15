import { SITE } from '@/lib/site';

/** Stand-in for a legal page until the reviewed text is ready. Says so plainly. */
export function LegalPlaceholder({ title }: { title: string }) {
  return (
    <section className="mx-auto max-w-2xl px-4 py-20 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      <p className="mt-6 text-lg text-muted-foreground">
        We are preparing this page and will publish it before Reachu opens to the public.
      </p>
      <p className="mt-4 text-muted-foreground">
        Questions in the meantime? Write to{' '}
        <a
          className="font-medium text-primary hover:underline"
          href={`mailto:${SITE.contactEmail}`}
        >
          {SITE.contactEmail}
        </a>
        .
      </p>
    </section>
  );
}
