import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { PlatformStatusDto } from '@wa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformPage, formatBytes } from './platform-page';

const GB = 1024 ** 3;
const status: PlatformStatusDto = {
  collectedAt: '2026-12-16T18:07:00.000Z',
  plan: {
    ok: true,
    data: {
      type: 'FREE',
      status: 'ACTIVE',
      remainingCredits: { amount: 112.4, currency: 'USD' },
      expiresAt: new Date(Date.now() + 66 * 86_400_000).toISOString(),
    },
  },
  charges: { ok: true, data: null },
  freeTier: {
    ok: true,
    data: [
      {
        service: 'Amazon Simple Storage Service',
        description: '5 GB of Standard storage',
        used: 0.01,
        forecast: 0.02,
        limit: 5,
        unit: 'GB-Mo',
      },
      {
        service: 'Amazon Elastic Compute Cloud',
        description: '750 hours of t3.micro',
        used: 500,
        forecast: 800,
        limit: 750,
        unit: 'Hrs',
      },
    ],
  },
  s3: {
    ok: true,
    data: [
      {
        bucket: 'reachu-backups',
        sizeBytes: 6 * 1024 ** 2,
        objects: 3,
        asOf: '2026-12-16T00:00:00.000Z',
      },
    ],
  },
  disk: { ok: true, data: { totalBytes: 20 * GB, usedBytes: 7 * GB, freeBytes: 13 * GB } },
  memory: {
    ok: false,
    error:
      'An error occurred (AccessDenied) when calling the GetMetricStatistics operation: User is not authorized to perform: cloudwatch:GetMetricStatistics',
  },
  billingPeriod: {
    start: '2026-12-01T00:00:00.000Z',
    end: '2026-12-31T00:00:00.000Z',
    nextInvoiceAround: '2027-01-03T00:00:00.000Z',
  },
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify(status), { headers: { 'content-type': 'application/json' } }),
    ),
  );
});

describe('PlatformPage', () => {
  it('shows credits, disk, backups and free tier use, and explains failed parts', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PlatformPage />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('$112.40')).toBeInTheDocument();
    expect(screen.getByText(/days left/)).toHaveTextContent(/^6[56] days left$/);
    expect(screen.getByText('13.0 GB')).toBeInTheDocument();
    expect(screen.getByText('7.0 GB used of 20.0 GB')).toBeInTheDocument();
    expect(screen.getByText(/6\.0 MB in 3 files/)).toBeInTheDocument();
    expect(screen.getByText(/forecast over the free amount/)).toHaveTextContent(
      '500 of 750 Hrs · forecast over the free amount',
    );
    expect(screen.getByText(/AWS has not published an estimate yet/)).toBeInTheDocument();
    expect(screen.getByText(/missing a read permission/)).toBeInTheDocument();
  });

  it('formats sizes in binary units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(20 * GB)).toBe('20.0 GB');
  });
});
