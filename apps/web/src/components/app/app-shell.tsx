'use client';

import { LogOut, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Brand } from '@/components/brand';
import { InboxBadge } from '@/components/inbox/inbox-badge';
import { NotificationBell } from '@/components/notifications/notification-bell';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NAV_ITEMS } from './nav-items';
import { useSession } from './session-provider';
import { VerifyEmailBanner } from './verify-email-banner';

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { session } = useSession();
  const items = NAV_ITEMS.filter(
    (i) =>
      (!i.adminOnly || session.role !== 'member') && (!i.platformOnly || session.platformAdmin),
  );
  return (
    <nav aria-label="Main" className="grid gap-0.5">
      {items.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
              active &&
                'bg-accent font-medium text-accent-foreground hover:bg-accent hover:text-accent-foreground',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            {label}
            {href === '/inbox' && <InboxBadge />}
          </Link>
        );
      })}
    </nav>
  );
}

function UserFooter() {
  const { session, logout } = useSession();
  const [loggingOut, setLoggingOut] = useState(false);
  return (
    <div className="flex items-center gap-2 border-t p-3">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
        {session.user.fullName.slice(0, 1).toUpperCase()}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{session.user.fullName}</p>
        <p className="truncate text-xs text-muted-foreground">{session.user.email}</p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Log out"
        title="Log out"
        loading={loggingOut}
        onClick={() => {
          setLoggingOut(true);
          void logout();
        }}
      >
        {!loggingOut && <LogOut />}
      </Button>
    </div>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { session } = useSession();
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pt-4 pb-3">
        <div className="flex items-center justify-between gap-2">
          <Brand />
          <NotificationBell onNavigate={onNavigate} />
        </div>
        <p
          className="mt-3 truncate rounded-md border bg-card px-2.5 py-1.5 text-xs font-medium"
          title={session.business.name}
        >
          {session.business.name}
        </p>
      </div>
      <div className="flex-1 overflow-y-auto px-2">
        <NavLinks onNavigate={onNavigate} />
      </div>
      <UserFooter />
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="hidden border-r bg-sidebar lg:sticky lg:top-0 lg:block lg:h-dvh">
        <SidebarContent />
      </aside>

      {/* Mobile / tablet */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur lg:hidden">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Open navigation"
          onClick={() => setMobileOpen(true)}
        >
          <Menu />
        </Button>
        <Brand />
        <div className="ml-auto">
          <NotificationBell />
        </div>
      </header>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-sidebar shadow-xl">
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-3 right-3"
              aria-label="Close navigation"
              onClick={() => setMobileOpen(false)}
            >
              <X />
            </Button>
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <main className="min-w-0 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        <VerifyEmailBanner />
        {children}
      </main>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  );
}
