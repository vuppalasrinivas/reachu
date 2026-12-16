'use client';

import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useNotifications } from './use-notifications';

export function NotificationBell({ onNavigate }: { onNavigate?: () => void }) {
  const { data } = useNotifications();
  const unread = data?.unreadCount ?? 0;
  return (
    <Link
      href="/notifications"
      onClick={onNavigate}
      aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      title="Notifications"
      className="relative inline-flex size-9 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Bell className="size-5" aria-hidden />
      {unread > 0 && (
        <span
          aria-hidden
          className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground"
        >
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </Link>
  );
}
