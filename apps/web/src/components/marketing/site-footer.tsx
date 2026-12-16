import Link from 'next/link';
import { Brand } from '@/components/brand';
import { SITE } from '@/lib/site';

const COLUMNS = [
  {
    title: 'Product',
    links: [
      { label: 'Features', href: '/#features' },
      { label: 'Pricing', href: '/#pricing' },
      { label: 'How it Works', href: '/#how-it-works' },
      { label: 'FAQ', href: '/#faq' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About', href: '/#about' },
      { label: 'Contact', href: `mailto:${SITE.contactEmail}` },
      { label: 'Login', href: '/login' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { label: 'Privacy Policy', href: '/privacy' },
      { label: 'Terms', href: '/terms' },
      { label: 'Refunds & Cancellation', href: '/refund-policy' },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t bg-white">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)] lg:px-8">
        <div>
          <Brand size="lg" />
          <p className="mt-4 max-w-xs text-sm text-muted-foreground">
            WhatsApp marketing for Indian businesses, built on Meta’s official platform.
          </p>
          {SITE.social.length > 0 && (
            <ul className="mt-5 flex gap-4 text-sm" aria-label="Social media">
              {SITE.social.map((s) => (
                <li key={s.href}>
                  <a
                    href={s.href}
                    rel="noopener noreferrer"
                    target="_blank"
                    className="hover:text-primary"
                  >
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        {COLUMNS.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <h2 className="text-sm font-semibold">{col.title}</h2>
            <ul className="mt-4 grid gap-2.5 text-sm text-muted-foreground">
              {col.links.map((l) => (
                <li key={l.label}>
                  {l.href.startsWith('mailto:') ? (
                    <a href={l.href} className="hover:text-primary">
                      {l.label}
                    </a>
                  ) : (
                    <Link href={l.href} className="hover:text-primary">
                      {l.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t">
        <p className="mx-auto max-w-7xl px-4 py-6 text-xs text-muted-foreground sm:px-6 lg:px-8">
          © {new Date().getFullYear()} Reachu. WhatsApp is a trademark of Meta Platforms, Inc.
          Reachu is not affiliated with or endorsed by Meta.
        </p>
      </div>
    </footer>
  );
}
