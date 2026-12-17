'use client';

import {
  CONSENT_CATEGORIES,
  MESSAGE_STATUS_LABELS,
  type ConversationSummaryDto,
  type ThreadMessageDto,
} from '@wa/shared';
import { ArrowLeft, Inbox, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/app/app-shell';
import { useSession } from '@/components/app/session-provider';
import { AddContactDialog } from '@/components/contacts/add-contact-dialog';
import { ConsentBadge } from '@/components/contacts/consent-badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { contactName, formatDateTime, formatPhone } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ReplyComposer } from './reply-composer';
import {
  useConversation,
  useConversations,
  useDeleteConversation,
  useMarkConversationRead,
} from './use-inbox';

/** What to call the customer: contact name, else WhatsApp profile name, else the number. */
export function displayName(c: ConversationSummaryDto): string {
  return (c.contact && contactName(c.contact)) || c.profileName || formatPhone(c.phoneE164);
}

export function InboxPage() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const selected = params.get('c');
  const select = (id: string | null) =>
    router.replace(id ? `${pathname}?c=${id}` : pathname, { scroll: false });

  return (
    <>
      <PageHeader
        title="Inbox"
        description="Messages customers send to your WhatsApp numbers, with the campaign messages they received."
      />
      <Card className="grid h-[calc(100dvh-12rem)] min-h-[28rem] overflow-hidden md:grid-cols-[20rem_1fr]">
        <div className={cn('min-h-0 border-r', selected && 'hidden md:flex', 'flex flex-col')}>
          <ConversationList selected={selected} onSelect={select} />
        </div>
        <div className={cn('min-h-0 flex-col', selected ? 'flex' : 'hidden md:flex')}>
          {selected ? (
            <Thread id={selected} onClose={() => select(null)} />
          ) : (
            <div className="m-auto">
              <EmptyState
                icon={Inbox}
                title="Pick a conversation"
                description="Choose a conversation on the left to read it."
              />
            </div>
          )}
        </div>
      </Card>
    </>
  );
}

function ConversationList({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setQ(search), 300);
    return () => clearTimeout(t);
  }, [search]);
  const list = useConversations({ unread, q });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = unread || q.trim() !== '';

  return (
    <>
      <div className="grid gap-2 border-b p-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search conversations"
            placeholder="Name or number"
            className="pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={unread} onChange={(e) => setUnread(e.target.checked)} />
          Unread only
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.isError && (
          <p role="alert" className="p-4 text-sm text-destructive">
            Could not load conversations.
          </p>
        )}
        {list.isPending && (
          <div className="grid gap-2 p-3" aria-busy="true">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        )}
        {list.isSuccess && items.length === 0 && (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {filtered
              ? 'No conversations match.'
              : 'No messages yet. When a customer writes to your WhatsApp number, the conversation appears here.'}
          </p>
        )}
        <ul aria-label="Conversations" className="divide-y">
          {items.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onSelect(c.id)}
                aria-current={c.id === selected ? 'true' : undefined}
                className={cn(
                  'flex w-full gap-2 px-3 py-2.5 text-left hover:bg-muted',
                  c.id === selected && 'bg-accent hover:bg-accent',
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={cn('truncate text-sm', c.unreadCount > 0 && 'font-semibold')}>
                      {displayName(c)}
                    </span>
                    <time
                      dateTime={c.lastMessageAt}
                      className="shrink-0 text-xs text-muted-foreground"
                    >
                      {formatDateTime(c.lastMessageAt)}
                    </time>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm text-muted-foreground">
                      {c.lastMessagePreview}
                    </span>
                    {c.unreadCount > 0 && (
                      <span className="shrink-0 rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">
                        {c.unreadCount}
                        <span className="sr-only"> unread</span>
                      </span>
                    )}
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
        {list.hasNextPage && (
          <div className="p-3">
            <Button
              variant="outline"
              className="w-full"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              Load more
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

function Thread({ id, onClose }: { id: string; onClose: () => void }) {
  const { session } = useSession();
  const thread = useConversation(id);
  const markRead = useMarkConversationRead();
  const remove = useDeleteConversation();
  const [confirming, setConfirming] = useState(false);
  const newest = thread.data?.pages[0];
  // Pages are newest first; each page's messages are oldest first.
  const messages = [...(thread.data?.pages ?? [])].reverse().flatMap((p) => p.messages);
  // Keep the newest message in view when the thread opens or a message arrives.
  const scroller = useRef<HTMLDivElement>(null);
  const newestId = messages[messages.length - 1]?.id;
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [newestId]);

  const unread = newest?.unreadCount ?? 0;
  const { mutate: markReadMutate } = markRead;
  useEffect(() => {
    if (unread > 0) markReadMutate(id);
  }, [id, unread, markReadMutate]);

  if (thread.isError) {
    const gone = thread.error instanceof ApiError && thread.error.status === 404;
    return (
      <div className="m-auto p-6 text-center text-sm">
        <p role="alert" className="text-destructive">
          {gone ? 'This conversation no longer exists.' : 'Could not load this conversation.'}
        </p>
        <Button variant="link" onClick={onClose}>
          Back to conversations
        </Button>
      </div>
    );
  }
  if (!newest) {
    return (
      <div className="grid gap-3 p-4" aria-busy="true">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-16 w-2/3" />
        <Skeleton className="ml-auto h-16 w-2/3" />
      </div>
    );
  }

  const c = newest;
  return (
    <>
      <div className="flex flex-wrap items-start gap-3 border-b p-3">
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          aria-label="Back to conversations"
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{displayName(c)}</h2>
          <p className="text-sm text-muted-foreground">
            {formatPhone(c.phoneE164)}
            {c.profileName && c.contact && ` · WhatsApp name: ${c.profileName}`}
            {` · to ${c.whatsappAccount.displayPhoneNumber}`}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {c.contact ? (
              <>
                {CONSENT_CATEGORIES.map((cat) => (
                  <ConsentBadge
                    key={cat}
                    category={cat}
                    status={
                      cat === 'marketing' ? c.contact!.marketingConsent : c.contact!.utilityConsent
                    }
                  />
                ))}
                <Link
                  href={`/contacts/${c.contact.id}`}
                  className="text-sm text-primary hover:underline"
                >
                  View contact
                </Link>
              </>
            ) : (
              <span className="text-sm text-muted-foreground">Not in your contacts.</span>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          {!c.contact && (
            <AddContactDialog
              triggerLabel="Add to contacts"
              prefill={{ phone: c.phoneE164, firstName: c.profileName ?? undefined }}
            />
          )}
          {session.role !== 'member' && (
            <Button
              variant="outline"
              size="icon"
              aria-label="Delete conversation"
              onClick={() => setConfirming(true)}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-muted/30 p-4">
        {thread.hasNextPage && (
          <div className="mb-3 text-center">
            <Button
              variant="outline"
              size="sm"
              loading={thread.isFetchingNextPage}
              onClick={() => void thread.fetchNextPage()}
            >
              Load older messages
            </Button>
          </div>
        )}
        <ol aria-label="Messages" className="grid gap-3">
          {messages.map((m) => (
            <MessageBubble key={`${m.direction}-${m.id}`} m={m} />
          ))}
        </ol>
      </div>

      <ReplyComposer key={c.id} c={c} />

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete this conversation?"
        description="The customer's messages in it are deleted for good. Campaign messages and the contact stay."
        onConfirm={async () => {
          try {
            await remove.mutateAsync(id);
            toast.success('Conversation deleted');
            setConfirming(false);
            onClose();
          } catch (err) {
            toast.error(err instanceof ApiError ? err.message : 'Could not delete');
          }
        }}
      />
    </>
  );
}

function MessageBubble({ m }: { m: ThreadMessageDto }) {
  const inbound = m.direction === 'inbound';
  return (
    <li className={cn('flex', inbound ? 'justify-start' : 'justify-end')}>
      <div
        className={cn(
          'max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm sm:max-w-[70%]',
          inbound ? 'bg-card' : 'bg-accent text-accent-foreground',
        )}
      >
        {!inbound && m.campaign && (
          <p className="mb-1 text-xs font-medium">
            Campaign:{' '}
            <Link href={`/campaigns/${m.campaign.id}`} className="underline">
              {m.campaign.name}
            </Link>
          </p>
        )}
        <p className="break-words whitespace-pre-wrap">
          {m.text ??
            (inbound ? (
              <span className="text-muted-foreground italic">[{m.kind}] (not shown yet)</span>
            ) : (
              ''
            ))}
        </p>
        {!inbound && m.error && <p className="mt-1 text-xs text-destructive">{m.error}</p>}
        <p className="mt-1 text-right text-xs text-muted-foreground">
          {!inbound && !m.campaign && m.sentBy && `${m.sentBy} · `}
          <time dateTime={m.at}>{formatDateTime(m.at)}</time>
          {!inbound && ` · ${MESSAGE_STATUS_LABELS[m.status]}`}
        </p>
      </div>
    </li>
  );
}
