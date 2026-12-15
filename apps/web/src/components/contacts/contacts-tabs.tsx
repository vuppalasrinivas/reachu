'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const tabs = [
  { href: '/contacts', label: 'All contacts' },
  { href: '/contacts/import', label: 'Import' },
  { href: '/contacts/opt-outs', label: 'Opt-out list' },
];

export function ContactsTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Contacts sections" className="mb-4 flex gap-1 border-b">
      {tabs.map((t) => {
        const active =
          t.href === '/contacts' ? pathname === '/contacts' : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground',
              active && 'border-primary font-medium text-foreground',
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
