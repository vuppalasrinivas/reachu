'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationListDto } from '@wa/shared';
import { apiFetch } from '@/lib/api';

export const NOTIFICATIONS_KEY = ['notifications'];

/** The signed-in person's notifications, refreshed every minute and when the tab regains focus. */
export function useNotifications() {
  return useQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: () => apiFetch<NotificationListDto>('/notifications'),
    refetchInterval: 60_000,
  });
}

/** Marks one notification read, or all of them when no id is given. */
export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id?: string) =>
      apiFetch<NotificationListDto>(id ? `/notifications/${id}/read` : '/notifications/read-all', {
        method: 'POST',
      }),
    onSuccess: (data) => queryClient.setQueryData(NOTIFICATIONS_KEY, data),
  });
}
