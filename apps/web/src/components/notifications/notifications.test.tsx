import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NotificationListDto } from '@wa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationBell } from './notification-bell';
import { NotificationsPage } from './notifications-page';

const unread: NotificationListDto = {
  unreadCount: 1,
  items: [
    {
      id: 'n1',
      title: 'Campaign finished: Diwali sale',
      lines: ['Your campaign "Diwali sale" has finished sending: 120 sent.'],
      actionLabel: 'View campaign',
      actionPath: '/campaigns/c1',
      read: false,
      createdAt: '2026-12-16T10:00:00Z',
    },
    {
      id: 'n2',
      title: 'Template approved: offer',
      lines: [],
      actionLabel: null,
      actionPath: null,
      read: true,
      createdAt: '2026-12-15T10:00:00Z',
    },
  ],
};
const allRead: NotificationListDto = {
  unreadCount: 0,
  items: unread.items.map((n) => ({ ...n, read: true })),
};

let current: NotificationListDto;
const calls: { url: string; method: string }[] = [];
beforeEach(() => {
  current = unread;
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url: String(input), method });
      if (method === 'POST') current = allRead;
      return new Response(JSON.stringify(current), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});

function renderWithQuery(ui: React.ReactNode) {
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
  return userEvent.setup();
}

describe('NotificationBell', () => {
  it('links to the notifications page and announces the unread count', async () => {
    renderWithQuery(<NotificationBell />);
    const link = await screen.findByRole('link', { name: 'Notifications, 1 unread' });
    expect(link).toHaveAttribute('href', '/notifications');
  });

  it('shows no count when everything is read', async () => {
    current = allRead;
    renderWithQuery(<NotificationBell />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(await screen.findByRole('link', { name: 'Notifications' })).toBeInTheDocument();
  });
});

describe('NotificationsPage', () => {
  it('lists notifications with their links and marks them read', async () => {
    const user = renderWithQuery(<NotificationsPage />);
    const list = await screen.findByRole('list', { name: 'Notifications' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Campaign finished: Diwali sale (unread)');
    expect(within(items[0]!).getByRole('link', { name: 'View campaign' })).toHaveAttribute(
      'href',
      '/campaigns/c1',
    );
    expect(items[1]).not.toHaveTextContent('(unread)');

    await user.click(within(items[0]!).getByRole('button', { name: 'Mark as read' }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: '/api/v1/notifications/n1/read', method: 'POST' }),
    );
  });

  it('marks everything read at once', async () => {
    const user = renderWithQuery(<NotificationsPage />);
    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: '/api/v1/notifications/read-all', method: 'POST' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull(),
    );
  });

  it('explains the page when there is nothing yet', async () => {
    current = { items: [], unreadCount: 0 };
    renderWithQuery(<NotificationsPage />);
    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
  });
});
