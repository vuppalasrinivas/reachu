'use client';

import type { NotificationDto } from '@wa/shared';
import { Bell } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { PageHeader } from '@/components/app/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useMarkRead, useNotifications } from './use-notifications';

export function NotificationsPage() {
  const notifications = useNotifications();
  const markRead = useMarkRead();
  const data = notifications.data;

  const readAll = () =>
    markRead.mutate(undefined, {
      onError: (err) =>
        toast.error(err instanceof ApiError ? err.message : 'Could not mark as read'),
    });

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Campaign, template and plan updates for this business. Also sent by email; kept for 90 days."
        actions={
          data && data.unreadCount > 0 ? (
            <Button variant="outline" loading={markRead.isPending} onClick={readAll}>
              Mark all as read
            </Button>
          ) : undefined
        }
      />
      <Card className="max-w-3xl">
        {notifications.isError && (
          <p role="alert" className="p-6 text-sm text-destructive">
            Could not load notifications.
          </p>
        )}
        {notifications.isPending && (
          <div className="grid gap-3 p-6" aria-busy="true">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        )}
        {data && data.items.length === 0 && (
          <EmptyState
            icon={Bell}
            title="No notifications yet"
            description="You'll see campaign results, template decisions and plan changes here."
          />
        )}
        {data && data.items.length > 0 && (
          <ul className="divide-y" aria-label="Notifications">
            {data.items.map((n) => (
              <NotificationItem key={n.id} n={n} onOpen={() => !n.read && markRead.mutate(n.id)} />
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function NotificationItem({ n, onOpen }: { n: NotificationDto; onOpen: () => void }) {
  return (
    <li className={cn('flex gap-3 p-4', !n.read && 'bg-accent/30')}>
      <span
        className={cn(
          'mt-1.5 size-2 shrink-0 rounded-full',
          n.read ? 'bg-transparent' : 'bg-primary',
        )}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className={cn('text-sm', !n.read && 'font-semibold')}>
            {n.title}
            {!n.read && <span className="sr-only"> (unread)</span>}
          </p>
          <time dateTime={n.createdAt} className="text-xs text-muted-foreground">
            {formatDateTime(n.createdAt)}
          </time>
        </div>
        {n.lines.map((line, i) => (
          <p key={i} className="mt-1 text-sm text-muted-foreground">
            {line}
          </p>
        ))}
        <div className="mt-2 flex gap-3">
          {n.actionPath && n.actionLabel && (
            <Link
              href={n.actionPath}
              onClick={onOpen}
              className="text-sm text-primary hover:underline"
            >
              {n.actionLabel}
            </Link>
          )}
          {!n.read && (
            <button
              type="button"
              onClick={onOpen}
              className="text-sm text-muted-foreground hover:underline"
            >
              Mark as read
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
