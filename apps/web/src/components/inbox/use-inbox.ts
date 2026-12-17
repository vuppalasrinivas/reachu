'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ConversationDetailDto,
  ConversationListDto,
  ConversationReplyInput,
  MessageTemplateDto,
  ThreadMessageDto,
} from '@wa/shared';
import { apiFetch } from '@/lib/api';

export const INBOX_KEY = ['inbox'];

export interface InboxFilters {
  unread: boolean;
  q: string;
}

function listUrl(f: InboxFilters, cursor?: string): string {
  const p = new URLSearchParams();
  if (f.unread) p.set('unread', 'true');
  if (f.q.trim()) p.set('q', f.q.trim());
  if (cursor) p.set('cursor', cursor);
  const qs = p.toString();
  return `/inbox/conversations${qs ? `?${qs}` : ''}`;
}

/** Conversations, newest first, refreshed every 15 seconds while the page is open. */
export function useConversations(filters: InboxFilters) {
  return useInfiniteQuery({
    queryKey: [...INBOX_KEY, 'list', filters],
    queryFn: ({ pageParam }) => apiFetch<ConversationListDto>(listUrl(filters, pageParam)),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 15_000,
  });
}

/** One conversation's newest messages, then older pages on request; refreshed every 10 seconds. */
export function useConversation(id: string | null) {
  return useInfiniteQuery({
    queryKey: [...INBOX_KEY, 'conversation', id],
    queryFn: ({ pageParam }) =>
      apiFetch<ConversationDetailDto>(
        `/inbox/conversations/${id}${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasOlder ? last.messages[0]?.at : undefined),
    enabled: !!id,
    refetchInterval: 10_000,
  });
}

/** Conversations with unread messages, for the menu badge. */
export function useInboxUnread() {
  return useQuery({
    queryKey: [...INBOX_KEY, 'unread'],
    queryFn: async () =>
      (await apiFetch<ConversationListDto>('/inbox/conversations?unread=true')).unreadConversations,
    refetchInterval: 60_000,
  });
}

export function useMarkConversationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/inbox/conversations/${id}/read`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: INBOX_KEY }),
  });
}

export function useDeleteConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/inbox/conversations/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: INBOX_KEY }),
  });
}

/** Sends a reply; the thread and list refresh with it. */
export function useReply(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ConversationReplyInput) =>
      apiFetch<ThreadMessageDto>(`/inbox/conversations/${conversationId}/replies`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: INBOX_KEY }),
  });
}

/** Approved templates of one WhatsApp number, for template replies. */
export function useReplyTemplates(accountId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['templates', { accountId, status: 'approved' }],
    queryFn: () =>
      apiFetch<MessageTemplateDto[]>(`/templates?accountId=${accountId}&status=approved`),
    enabled,
  });
}
