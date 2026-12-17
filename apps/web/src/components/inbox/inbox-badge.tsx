'use client';

import { useInboxUnread } from './use-inbox';

/** Conversations with unread customer messages, beside "Inbox" in the menu. */
export function InboxBadge() {
  const { data: count } = useInboxUnread();
  if (!count) return null;
  return (
    <span className="ml-auto rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">
      {count > 99 ? '99+' : count}
      <span className="sr-only"> unread conversations</span>
    </span>
  );
}
