import { SITE } from '@/lib/site';

/** Layout shared by the legal pages: title, last-updated date, then sections. */
export function LegalArticle({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: React.ReactNode;
}) {
  return (
    <article className="mx-auto max-w-2xl px-4 py-20 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      <p className="mt-3 text-sm text-muted-foreground">Last updated: {updated}</p>
      <div className="mt-10 grid gap-8 text-muted-foreground [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground [&_li]:mt-1 [&_p]:mt-2 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5">
        {children}
      </div>
    </article>
  );
}

export function MailLink({ email = SITE.contactEmail }: { email?: string }) {
  return (
    <a className="font-medium text-primary hover:underline" href={`mailto:${email}`}>
      {email}
    </a>
  );
}

/** Who runs Reachu, as the legal pages name it. */
export function operatorName(): string {
  return SITE.business.legalName || 'Reachu';
}

/** The operator's name, address and contact details; lines not filled in are left out. */
export function BusinessDetails() {
  const b = SITE.business;
  return (
    <address className="mt-2 not-italic">
      <span className="block font-medium text-foreground">{operatorName()}</span>
      {b.address.map((line) => (
        <span key={line} className="block">
          {line}
        </span>
      ))}
      <span className="block">
        Email: <MailLink />
      </span>
      {b.phone && (
        <span className="block">
          Phone:{' '}
          <a className="font-medium text-primary hover:underline" href={`tel:${b.phone}`}>
            {b.phone}
          </a>
        </span>
      )}
    </address>
  );
}

/** The grievance officer named under the IT Rules 2011 and the DPDP Act 2023. */
export function GrievanceOfficer() {
  const g = SITE.business.grievanceOfficer;
  return (
    <address className="mt-2 not-italic">
      {g.name && <span className="block font-medium text-foreground">{g.name}</span>}
      <span className="block">Grievance Officer, {operatorName()}</span>
      {SITE.business.address.map((line) => (
        <span key={line} className="block">
          {line}
        </span>
      ))}
      <span className="block">
        Email: <MailLink email={g.email || SITE.contactEmail} />
      </span>
    </address>
  );
}
