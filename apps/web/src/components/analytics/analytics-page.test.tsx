import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsPage } from './analytics-page';
import { splitDay } from './daily-chart';

function overview(days: number, submitted: number) {
  const daily = Array.from({ length: days }, (_, i) => ({
    date: new Date(Date.UTC(2026, 11, 14 - (days - 1 - i))).toISOString().slice(0, 10),
    submitted: 0,
    delivered: 0,
    read: 0,
    undelivered: 0,
  }));
  if (submitted)
    daily[days - 1] = { ...daily[days - 1]!, submitted, delivered: 8, read: 5, undelivered: 1 };
  return {
    days,
    timezone: 'Asia/Kolkata',
    totals: {
      campaigns: submitted ? 1 : 0,
      submitted,
      delivered: submitted ? 8 : 0,
      read: submitted ? 5 : 0,
      undelivered: submitted ? 1 : 0,
      awaitingReport: submitted ? 1 : 0,
      sendFailed: submitted ? 2 : 0,
      replied: submitted ? 3 : 0,
      optedOut: submitted ? 1 : 0,
    },
    daily,
    topCampaigns: submitted
      ? [
          {
            id: 'c1',
            name: 'Diwali offer',
            status: 'completed',
            startedAt: '2026-12-14T10:00:00.000Z',
            submitted,
            delivered: 8,
            read: 5,
            replied: 3,
          },
        ]
      : [],
  };
}

const requested: string[] = [];
beforeEach(() => {
  requested.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(String(input), 'http://x');
      requested.push(url.search);
      const days = Number(url.searchParams.get('days'));
      return new Response(JSON.stringify(overview(days, days === 7 ? 0 : 10)));
    }),
  );
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AnalyticsPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('AnalyticsPage', () => {
  it('shows delivery against sent, a daily chart with a table, and top campaigns', async () => {
    setup();
    expect(await screen.findByText('80% of sent')).toBeInTheDocument();
    expect(screen.getByText('63% of delivered')).toBeInTheDocument(); // read 5 / delivered 8
    expect(screen.getByText('2 refused · 1 not delivered')).toBeInTheDocument();
    expect(screen.getByText(/1 sent messages have no delivery report yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Diwali offer' })).toHaveAttribute(
      'href',
      '/campaigns/c1',
    );

    // Each day is a focusable column whose tooltip lists every series.
    const day = screen.getByRole('button', { name: /14 Dec: 10 sent, 8 delivered, 5 read/ });
    fireEvent.focus(day);
    const tip = screen.getByRole('status');
    expect(within(tip).getByText('Delivered, not read').nextSibling).toHaveTextContent('3');
    expect(within(tip).getByText('Awaiting report').nextSibling).toHaveTextContent('1');
    expect(screen.getByText('Show as table')).toBeInTheDocument();
  });

  it('switches period and shows an empty state when nothing was sent', async () => {
    const user = setup();
    await screen.findByText('80% of sent');
    await user.click(screen.getByRole('button', { name: '7 days' }));
    expect(await screen.findByText('No messages sent in this period')).toBeInTheDocument();
    await waitFor(() => expect(requested).toContain('?days=7'));
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('splitDay', () => {
  it('splits a day into exclusive parts that add up to the messages sent', () => {
    const parts = splitDay({
      date: '2026-12-14',
      submitted: 10,
      delivered: 8,
      read: 5,
      undelivered: 1,
    });
    expect(parts).toEqual({ read: 5, deliveredOnly: 3, undelivered: 1, awaiting: 1 });
  });
});
