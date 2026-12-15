import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BillingOverviewDto } from '@wa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingPage } from './billing-page';

let role = 'owner';
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role } }),
}));

const overview: BillingOverviewDto = {
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  months: 6,
  gstRateBps: 1800,
  monthly: [
    {
      month: '2026-11',
      byCategory: { marketing: 0, utility: 0, authentication: 0 },
      estimated: 0,
      chargedMessages: 0,
      metaReported: null,
    },
    {
      month: '2026-12',
      byCategory: { marketing: 2.5893, utility: 0.46, authentication: 0 },
      estimated: 3.0493,
      chargedMessages: 7,
      metaReported: 2.95,
    },
  ],
  totals: {
    estimated: 3.0493,
    gst: 0.548874,
    estimatedWithGst: 3.598174,
    chargedMessages: 7,
    pendingMessages: 2,
    pendingUpTo: 1.7262,
    metaReported: 2.95,
  },
  categories: [
    { category: 'marketing', chargedMessages: 3, estimated: 2.5893 },
    { category: 'utility', chargedMessages: 4, estimated: 0.46 },
    { category: 'authentication', chargedMessages: 0, estimated: 0 },
  ],
  campaigns: [
    {
      id: 'c1',
      name: 'Diwali offer',
      status: 'completed',
      startedAt: '2026-12-14T10:00:00.000Z',
      chargedMessages: 3,
      estimated: 2.5893,
      actual: 1.7,
      reconciledMessages: 2,
    },
  ],
  actualsSources: [
    {
      accountId: 'a1',
      displayPhoneNumber: '+91 90000 00003',
      provider: 'meta',
      isSimulated: false,
      supported: true,
      syncedAt: null,
      error: null,
    },
  ],
  rateCards: [
    {
      version: 'meta-IN-INR-2026-10-01',
      market: 'IN',
      currency: 'INR',
      effectiveFrom: '2026-10-01T00:00:00.000Z',
      rates: { marketing: 0.8631, utility: 0.115, authentication: 0.115 },
    },
  ],
};

const calls: { url: string; method: string }[] = [];
beforeEach(() => {
  role = 'owner';
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' });
      if (init?.method === 'POST')
        return new Response(JSON.stringify({ queued: 1 }), { status: 202 });
      return new Response(JSON.stringify(overview));
    }),
  );
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BillingPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('BillingPage', () => {
  it('shows spend, GST, pending and Meta’s figures, labelled as estimates', async () => {
    setup();
    await screen.findByRole('link', { name: 'Diwali offer' });
    expect(screen.getByText('Estimated spend').closest('div')).toHaveTextContent('₹3.05');
    expect(screen.getByText('Estimates, not an invoice.')).toBeInTheDocument();
    expect(screen.getByText('GST 18% (estimated)').closest('div')).toHaveTextContent('₹0.55');
    expect(screen.getByText('Awaiting delivery').closest('div')).toHaveTextContent(
      'Up to ₹1.73 more if delivered',
    );
    expect(screen.getByText('Meta-reported', { selector: 'p' }).closest('div')).toHaveTextContent(
      '₹2.95',
    );
    expect(screen.getByRole('figure')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: /Dec 2026: estimated ₹3.05 for 7 messages, Meta reported ₹2.95/,
      }),
    ).toBeInTheDocument();
  });

  it('breaks spend down by category and campaign, and links to the breakdown', async () => {
    setup();
    const link = await screen.findByRole('link', { name: 'Diwali offer' });
    expect(link).toHaveAttribute('href', '/campaigns/c1/cost');
    const row = within(link.closest('tr')!);
    expect(row.getByText('₹2.59')).toBeInTheDocument();
    // Meta's figure covers only the reconciled messages, and says so.
    expect(row.getByText('₹1.70')).toBeInTheDocument();
    expect(row.getByText('for 2 of 3')).toBeInTheDocument();
    expect(screen.getByText(/4 messages · 15% of spend/)).toBeInTheDocument();
    expect(screen.getByText('₹0.8631')).toBeInTheDocument();
  });

  it('switches period and exports that period', async () => {
    const user = setup();
    await screen.findByRole('link', { name: 'Diwali offer' });
    await user.click(screen.getByRole('button', { name: '12 months' }));
    await waitFor(() =>
      expect(calls.some((c) => c.url === '/api/v1/billing/overview?months=12')).toBe(true),
    );
    expect(screen.getByRole('link', { name: /Export CSV/ })).toHaveAttribute(
      'href',
      '/api/v1/billing/export?months=12',
    );
  });

  it('lets admins fetch Meta’s figures now', async () => {
    const user = setup();
    await user.click(await screen.findByRole('button', { name: /Fetch from Meta now/ }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: '/api/v1/billing/sync', method: 'POST' }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Requested.');
  });

  it('hides the fetch button from members', async () => {
    role = 'member';
    setup();
    await screen.findByRole('link', { name: 'Diwali offer' });
    expect(screen.queryByRole('button', { name: /Fetch from Meta now/ })).not.toBeInTheDocument();
  });
});
