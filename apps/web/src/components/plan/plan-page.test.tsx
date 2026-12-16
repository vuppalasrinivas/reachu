import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlanOverviewDto } from '@wa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanPage } from './plan-page';

let role = 'owner';
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role } }),
}));
const openCheckout = vi.fn(async () => undefined);
vi.mock('@/lib/cashfree', () => ({
  openSubscriptionCheckout: (...args: unknown[]) => openCheckout(...(args as [])),
}));

const starter: PlanOverviewDto = {
  plan: 'starter',
  limits: { contacts: 500, whatsappNumbers: 1 },
  usage: { contacts: 500, whatsappNumbers: 1 },
  subscription: null,
  paymentsMode: 'sandbox',
};

const growth: PlanOverviewDto = {
  plan: 'growth',
  limits: { contacts: 10_000, whatsappNumbers: 1 },
  usage: { contacts: 1200, whatsappNumbers: 1 },
  subscription: { plan: 'growth', status: 'active', currentPeriodEnd: '2027-01-16T10:00:00.000Z' },
  paymentsMode: 'production',
};

let overview: PlanOverviewDto;
const calls: { url: string; method: string; body?: string }[] = [];

beforeEach(() => {
  role = 'owner';
  overview = starter;
  calls.length = 0;
  openCheckout.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body as string });
      if (String(input).endsWith('/billing/subscription'))
        return new Response(JSON.stringify({ sessionId: 'sub_session_abc', mode: 'sandbox' }));
      if (String(input).endsWith('/billing/subscription/cancel'))
        return new Response(
          JSON.stringify({
            ...growth,
            subscription: { ...growth.subscription, status: 'cancelled' },
          }),
        );
      return new Response(JSON.stringify(overview));
    }),
  );
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlanPage />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('PlanPage', () => {
  it('shows usage against the limits and opens Cashfree checkout to upgrade', async () => {
    const user = setup();
    expect(await screen.findByText('500 of 500')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Contacts used' })).toHaveAttribute(
      'aria-valuemax',
      '500',
    );
    expect(screen.getByText('Current plan')).toBeInTheDocument();
    expect(screen.getByText(/Test mode/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Choose Growth' }));
    await waitFor(() => expect(openCheckout).toHaveBeenCalledWith('sub_session_abc', 'sandbox'));
    const post = calls.find((c) => c.method === 'POST');
    expect(post).toMatchObject({ url: '/api/v1/billing/subscription' });
    expect(JSON.parse(post!.body!)).toEqual({ plan: 'growth' });
  });

  it('does not offer upgrades to members', async () => {
    role = 'member';
    setup();
    expect(
      await screen.findByText('Only the business owner can change the plan.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Choose/ })).toBeNull();
  });

  it('says paid plans are not open yet when payments are off', async () => {
    overview = { ...starter, paymentsMode: null };
    setup();
    expect(await screen.findByText('Paid plans open soon.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Choose/ })).toBeNull();
  });

  it('shows the next payment and lets the owner cancel, keeping the paid period', async () => {
    overview = growth;
    const user = setup();
    expect(await screen.findByText(/Next payment on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Choose/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Cancel plan' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(
      Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Cancel plan')!,
    );
    expect(await screen.findByText(/Cancelled\. You keep Growth until/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel plan' })).toBeNull();
    expect(calls.some((c) => c.url === '/api/v1/billing/subscription/cancel')).toBe(true);
  });

  it('shows Starter straight away when cancelled before the first monthly payment', async () => {
    overview = growth;
    const unpaid: PlanOverviewDto = {
      ...starter,
      subscription: { plan: 'growth', status: 'cancelled', currentPeriodEnd: null },
    };
    vi.mocked(fetch).mockImplementation(
      async (input) =>
        new Response(JSON.stringify(String(input).endsWith('/cancel') ? unpaid : overview)),
    );
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Cancel plan' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(
      Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Cancel plan')!,
    );
    expect(await screen.findByRole('button', { name: 'Choose Growth' })).toBeInTheDocument();
    expect(screen.getByText('Current plan').closest('li')).toHaveTextContent('Starter');
  });

  it('lets the owner choose again after leaving a checkout unfinished', async () => {
    overview = {
      ...starter,
      subscription: { plan: 'business', status: 'initialized', currentPeriodEnd: null },
    };
    setup();
    expect(
      await screen.findByText(/Waiting for payment for the Business plan/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose Business' })).toBeInTheDocument();
  });

  it('explains a failed payment and offers to cancel', async () => {
    overview = {
      ...starter,
      subscription: { plan: 'growth', status: 'on_hold', currentPeriodEnd: null },
    };
    setup();
    expect(await screen.findByText(/last payment failed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel plan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Choose/ })).toBeNull();
  });
});
