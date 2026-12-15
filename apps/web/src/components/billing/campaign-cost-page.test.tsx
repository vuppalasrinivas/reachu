import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type { CampaignCostDto } from '@wa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CampaignCostPage } from './campaign-cost-page';

function cost(over: Partial<CampaignCostDto['totals']> = {}): CampaignCostDto {
  return {
    campaign: {
      id: 'c1',
      name: 'Diwali offer',
      status: 'completed',
      templateName: 'diwali_offer',
      startedAt: '2026-12-14T10:00:00.000Z',
      completedAt: '2026-12-14T10:05:00.000Z',
    },
    currency: 'INR',
    gstRateBps: 1800,
    messages: { sent: 6, delivered: 4, read: 2, failed: 1 },
    lines: [
      {
        category: 'marketing',
        version: 'meta-IN-INR-2026-10-01',
        rate: 0.8631,
        charged: 3,
        free: 1,
        notCharged: 1,
        pending: 1,
        simulated: 0,
        estimated: 2.5893,
        actual: 0.85,
        reconciled: 1,
      },
    ],
    totals: {
      estimated: 2.5893,
      gst: 0.466074,
      estimatedWithGst: 3.055374,
      chargedMessages: 3,
      pendingMessages: 1,
      pendingUpTo: 0.8631,
      unpricedMessages: 0,
      actual: 0.85,
      actualGst: 0.153,
      reconciledMessages: 1,
      variance: -0.0131,
      ...over,
    },
    actualsSource: {
      accountId: 'a1',
      displayPhoneNumber: '+91 90000 00003',
      provider: 'meta',
      isSimulated: false,
      supported: true,
      syncedAt: null,
      error: null,
    },
  };
}

let body: CampaignCostDto;
beforeEach(() => {
  body = cost();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body))),
  );
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CampaignCostPage id="c1" />
    </QueryClientProvider>,
  );
}

describe('CampaignCostPage', () => {
  it('labels everything as an estimate and shows GST separately', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Cost: Diwali offer' })).toBeInTheDocument();
    expect(screen.getByText('Estimates, not an invoice.')).toBeInTheDocument();
    const tile = (label: string) => screen.getByText(label, { selector: 'p' }).closest('div')!;
    expect(tile('Estimated charge')).toHaveTextContent('₹2.59');
    expect(tile('Estimated charge')).toHaveTextContent('excl. GST');
    expect(tile('GST 18% (estimated)')).toHaveTextContent('₹0.47');
    expect(tile('GST 18% (estimated)')).toHaveTextContent('Total with GST ≈ ₹3.06');
    expect(tile('Awaiting delivery')).toHaveTextContent('Up to ₹0.86 more');
    expect(tile('Meta-reported')).toHaveTextContent('₹0.85');
    expect(tile('Meta-reported')).toHaveTextContent('1 of 3 messages matched · difference −₹0.01');
  });

  it('breaks charges down by category, rate and pricing version', async () => {
    setup();
    const row = (await screen.findByRole('cell', { name: 'Marketing' })).closest('tr')!;
    expect(within(row).getByText('₹0.8631')).toBeInTheDocument();
    expect(within(row).getByText('meta-IN-INR-2026-10-01')).toBeInTheDocument();
    expect(within(row).getByText('1 of 3 matched')).toBeInTheDocument();
    expect(screen.getByText('Failed (not charged)').nextSibling).toHaveTextContent('1');
    expect(screen.getByRole('link', { name: /Export CSV/ })).toHaveAttribute(
      'href',
      '/api/v1/billing/campaigns/c1/export',
    );
    expect(screen.getByText(/Not fetched from Meta yet/)).toBeInTheDocument();
  });

  it('says when Meta’s figures and GST are not available', async () => {
    body = {
      ...cost({ actual: null, actualGst: null, reconciledMessages: 0, variance: null, gst: null }),
      gstRateBps: null,
    };
    setup();
    expect(await screen.findByText('Not applicable')).toBeInTheDocument();
    const meta = screen.getByText('Meta-reported', { selector: 'p' }).closest('div')!;
    expect(meta).toHaveTextContent('Not available');
    expect(meta).toHaveTextContent('No messages matched with Meta’s figures yet');
  });
});
