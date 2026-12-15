import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CampaignDetail } from './campaign-detail';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
let role = 'owner';
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role } }),
}));

function campaign(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    name: 'Diwali offer',
    status: 'paused',
    template: {
      id: 't1',
      name: 'festival_offer',
      language: 'en',
      category: 'marketing',
      status: 'approved',
    },
    account: {
      id: 'a1',
      displayPhoneNumber: '+91 90000 12345',
      provider: 'meta',
      isSimulated: false,
    },
    audience: { type: 'all' },
    variableMapping: {},
    headerMediaUrl: null,
    counts: {
      recipients: 10,
      pending: 4,
      submitted: 4,
      failed: 1,
      skipped: 1,
      cancelled: 0,
      delivered: 3,
      read: 2,
      undelivered: 1,
      replied: 1,
      optedOut: 0,
    },
    estimatedCostPaise: 706,
    cost: {
      currency: 'INR',
      estimated: 2.5893,
      chargedMessages: 3,
      pendingMessages: 0,
      actual: null,
      reconciledMessages: 0,
    },
    failureReason: 'Paused by WhatsApp: Session has expired',
    createdBy: { id: 'u1', fullName: 'Owner' },
    scheduledAt: null,
    startedAt: '2026-12-14T10:00:00.000Z',
    completedAt: null,
    createdAt: '2026-12-14T09:00:00.000Z',
    updatedAt: '2026-12-14T10:00:00.000Z',
    ...over,
  };
}

const recipients = {
  data: [
    {
      id: 'r1',
      contactId: 'k1',
      name: 'Asha',
      phone: '+919876543210',
      status: 'failed',
      skipReason: null,
      errorCode: '131026',
      errorMessage: 'Message undeliverable',
      attempts: 1,
      submittedAt: null,
      delivery: null,
      repliedAt: null,
      lastReply: null,
      updatedAt: '2026-12-14T10:01:00.000Z',
    },
    {
      id: 'r2',
      contactId: 'k2',
      name: '',
      phone: '+919876543211',
      status: 'skipped',
      skipReason: 'no_consent',
      errorCode: null,
      errorMessage: null,
      attempts: 0,
      submittedAt: null,
      delivery: null,
      repliedAt: null,
      lastReply: null,
      updatedAt: '2026-12-14T10:01:00.000Z',
    },
    {
      id: 'r3',
      contactId: 'k3',
      name: 'Ravi',
      phone: '+919876543212',
      status: 'submitted',
      skipReason: null,
      errorCode: null,
      errorMessage: null,
      attempts: 1,
      submittedAt: '2026-12-14T10:00:05.000Z',
      delivery: {
        status: 'read',
        deliveredAt: '2026-12-14T10:00:08.000Z',
        readAt: '2026-12-14T10:05:00.000Z',
        errorCode: null,
        errorTitle: null,
      },
      repliedAt: '2026-12-14T10:06:00.000Z',
      lastReply: { text: 'Is it valid on Sunday?', at: '2026-12-14T10:06:00.000Z' },
      updatedAt: '2026-12-14T10:00:05.000Z',
    },
  ],
  meta: { page: 1, pageSize: 50, total: 3 },
};

const report = {
  campaignId: 'c1',
  skipped: { suppressed: 0, opted_out: 0, no_consent: 1 },
  failures: [
    { stage: 'delivery', code: '131049', title: 'Healthy ecosystem engagement', count: 1 },
  ],
};

let current = campaign();
const posts: string[] = [];
beforeEach(() => {
  role = 'owner';
  current = campaign();
  posts.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input).replace('/api/v1', '');
      if (init?.method === 'POST') {
        posts.push(url);
        current = campaign({ status: 'sending', failureReason: null });
        return new Response(JSON.stringify(current));
      }
      if (url.startsWith('/analytics/campaigns/c1')) return new Response(JSON.stringify(report));
      if (url.startsWith('/campaigns/c1/recipients'))
        return new Response(JSON.stringify(recipients));
      return new Response(JSON.stringify(current));
    }),
  );
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CampaignDetail id="c1" />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('CampaignDetail', () => {
  it('explains a system pause, shows progress and recipient outcomes, and resumes', async () => {
    const user = setup();
    expect(await screen.findByRole('heading', { name: 'Diwali offer' })).toBeInTheDocument();
    expect(screen.getByText(/Session has expired/)).toHaveTextContent(
      'Fix the problem, then resume.',
    );
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '60');
    expect(await screen.findByText('Message undeliverable (131026)')).toBeInTheDocument();
    expect(screen.getAllByText('No recorded opt-in').length).toBeGreaterThan(0);
    // Delivery reports: accepted ≠ delivered, with read and reply on the recipient row.
    const ravi = screen.getByRole('link', { name: 'Ravi' }).closest('tr')!;
    expect(within(ravi).getByText('Read')).toBeInTheDocument();
    expect(within(ravi).getByText('Replied')).toBeInTheDocument();
    expect(within(ravi).getByText(/^Read 14 Dec 2026/)).toBeInTheDocument();
    expect(
      within(ravi).getByText(/^Replied 14 Dec 2026.*“Is it valid on Sunday\?”$/),
    ).toBeInTheDocument();
    expect(await screen.findByText('Healthy ecosystem engagement')).toBeInTheDocument();
    // Spend so far is an estimate, with a way into the cost breakdown.
    expect(screen.getByText(/Estimated Meta charges for delivered messages/)).toHaveTextContent(
      '₹2.59 excl. GST',
    );
    expect(screen.getByRole('link', { name: 'See the cost breakdown' })).toHaveAttribute(
      'href',
      '/campaigns/c1/cost',
    );
    expect(screen.getByRole('link', { name: /^Cost$/ })).toHaveAttribute(
      'href',
      '/campaigns/c1/cost',
    );

    await user.click(screen.getByRole('button', { name: /Resume/ }));
    await waitFor(() => expect(posts).toEqual(['/campaigns/c1/resume']));
    expect(await screen.findByRole('button', { name: /Pause/ })).toBeInTheDocument();
  });

  it('asks before cancelling', async () => {
    const user = setup();
    await user.click(await screen.findByRole('button', { name: /Cancel campaign/ }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('cannot be recalled');
    expect(posts).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel campaign' }));
    await waitFor(() => expect(posts).toEqual(['/campaigns/c1/cancel']));
  });

  it('shows members no resume or cancel', async () => {
    role = 'member';
    setup();
    expect(await screen.findByRole('heading', { name: 'Diwali offer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resume/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Cancel campaign/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Duplicate/ })).toBeInTheDocument();
  });

  it('refreshes the counts on demand', async () => {
    current = campaign({ status: 'completed', failureReason: null });
    const user = setup();
    // The top stats row comes first; the delivery report has its own "Delivered" row below.
    const delivered = () =>
      screen.getAllByText('Delivered', { selector: 'dt' })[0]!.nextElementSibling;
    await screen.findByRole('heading', { name: 'Diwali offer' });
    expect(delivered()).toHaveTextContent('3');

    current = campaign({
      status: 'completed',
      failureReason: null,
      counts: { ...campaign().counts, delivered: 4 },
    });
    await user.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() => expect(delivered()).toHaveTextContent('4'));
    expect(posts).toEqual([]);
  });

  it('offers no refresh on a draft', async () => {
    current = campaign({ status: 'draft', failureReason: null, startedAt: null });
    setup();
    await screen.findByRole('heading', { name: 'Diwali offer' });
    expect(screen.queryByRole('button', { name: /Refresh/ })).toBeNull();
  });
});
