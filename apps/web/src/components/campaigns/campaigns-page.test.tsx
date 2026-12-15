import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CampaignsPage } from './campaigns-page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role: 'owner' } }),
}));

const counts = {
  recipients: 4,
  pending: 0,
  submitted: 2,
  failed: 1,
  skipped: 1,
  cancelled: 0,
  delivered: 2,
  read: 1,
  undelivered: 0,
  replied: 1,
  optedOut: 0,
};

function campaign(id: string, name: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name,
    status: 'completed',
    template: { id: 't1', name: 'hello_world', language: 'en_US', category: 'utility' },
    account: {
      id: 'a1',
      displayPhoneNumber: '+1 555-673-0514',
      provider: 'meta',
      isSimulated: false,
    },
    audience: { type: 'all' },
    counts,
    cost: {
      currency: 'INR',
      estimated: 1.7262,
      chargedMessages: 2,
      pendingMessages: 1,
      actual: 0.85,
      reconciledMessages: 1,
    },
    scheduledAt: null,
    createdAt: '2026-12-14T17:40:00.000Z',
    ...over,
  };
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              campaign('c1', 'Diwali offer'),
              campaign('c2', 'Draft one', {
                status: 'draft',
                counts: { ...counts, recipients: 0, replied: 0 },
                cost: {
                  currency: 'INR',
                  estimated: 0,
                  chargedMessages: 0,
                  pendingMessages: 0,
                  actual: null,
                  reconciledMessages: 0,
                },
              }),
            ],
            meta: { page: 1, pageSize: 25, total: 2 },
          }),
        ),
    ),
  );
});

describe('CampaignsPage', () => {
  it('shows replies per campaign, and a dash before a campaign has recipients', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CampaignsPage />
      </QueryClientProvider>,
    );
    const headers = (await screen.findAllByRole('columnheader')).map((h) => h.textContent);
    const col = headers.indexOf('Replies');
    expect(col).toBeGreaterThan(-1);

    const cells = (name: string) =>
      within(screen.getByRole('link', { name }).closest('tr')!).getAllByRole('cell');
    expect(cells('Diwali offer')[col]).toHaveTextContent('1');
    expect(cells('Draft one')[col]).toHaveTextContent('—');
  });

  it('shows the estimated cost per campaign, linking to its breakdown', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CampaignsPage />
      </QueryClientProvider>,
    );
    const headers = (await screen.findAllByRole('columnheader')).map((h) => h.textContent);
    const col = headers.indexOf('Cost (est.)');
    expect(col).toBeGreaterThan(-1);

    const cells = (name: string) =>
      within(screen.getByRole('link', { name }).closest('tr')!).getAllByRole('cell');
    const cost = cells('Diwali offer')[col]!;
    expect(cost).toHaveTextContent('≈ ₹1.73');
    expect(cost).toHaveTextContent('+1 awaiting delivery');
    expect(cost).toHaveTextContent('Meta: ₹0.85 for 1 of 2');
    expect(within(cost).getByRole('link')).toHaveAttribute('href', '/campaigns/c1/cost');
    expect(within(cost).getByRole('link')).toHaveAttribute(
      'title',
      expect.stringContaining('Not a Meta invoice'),
    );
    expect(cells('Draft one')[col]).toHaveTextContent('—');
  });

  it('has no cost column for scheduled campaigns', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CampaignsPage scheduledOnly />
      </QueryClientProvider>,
    );
    const headers = (await screen.findAllByRole('columnheader')).map((h) => h.textContent);
    expect(headers).not.toContain('Cost (est.)');
  });
});
