import { toPlatformStatus } from './status';

const NOW = new Date('2026-12-16T18:00:00Z');

/** As written by collect-status.py from real AWS CLI output (memory from Linux). */
const file = {
  collectedAt: '2026-12-16T18:07:00Z',
  plan: {
    ok: true,
    raw: {
      accountPlanType: 'FREE',
      accountPlanStatus: 'ACTIVE',
      accountPlanRemainingCredits: { amount: 112.4, unit: 'USD' },
      accountPlanExpirationDate: '2027-02-20T00:00:00+00:00',
    },
  },
  charges: {
    ok: false,
    error: 'An error occurred (AccessDenied) when calling the GetMetricStatistics operation',
  },
  freeTier: {
    ok: true,
    raw: {
      freeTierUsages: [
        {
          service: 'Amazon Simple Storage Service',
          description: '5 GB of Standard storage',
          actualUsageAmount: 0.01,
          forecastedUsageAmount: 0.02,
          limit: 5,
          unit: 'GB-Mo',
        },
      ],
    },
  },
  s3: {
    ok: true,
    raw: [
      {
        bucket: 'reachu-backups',
        size: {
          Datapoints: [
            { Timestamp: '2026-12-16T00:00:00+00:00', Average: 6291456.0 },
            { Timestamp: '2026-12-15T00:00:00+00:00', Average: 5242880.0 },
          ],
        },
        objects: { Datapoints: [{ Timestamp: '2026-12-16T00:00:00+00:00', Average: 3.0 }] },
      },
      { bucket: 'new-bucket', size: { Datapoints: [] }, objects: { Datapoints: [] } },
    ],
  },
  disk: { ok: true, raw: { total: 21_000_000_000, used: 7_000_000_000, free: 14_000_000_000 } },
  memory: { ok: true, raw: { total: 2_000_000_000, available: 900_000_000 } },
};

describe('toPlatformStatus', () => {
  it('maps each part, keeping a failed part as its error', () => {
    const s = toPlatformStatus(file, NOW);
    expect(s.collectedAt).toBe('2026-12-16T18:07:00.000Z');
    expect(s.plan).toEqual({
      ok: true,
      data: {
        type: 'FREE',
        status: 'ACTIVE',
        remainingCredits: { amount: 112.4, currency: 'USD' },
        expiresAt: '2027-02-20T00:00:00.000Z',
      },
    });
    expect(s.charges).toEqual({
      ok: false,
      error: 'An error occurred (AccessDenied) when calling the GetMetricStatistics operation',
    });
    expect(s.freeTier).toEqual({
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
      ],
    });
    expect(s.s3).toEqual({
      ok: true,
      data: [
        {
          bucket: 'reachu-backups',
          sizeBytes: 6291456,
          objects: 3,
          asOf: '2026-12-16T00:00:00.000Z',
        },
        { bucket: 'new-bucket', sizeBytes: null, objects: null, asOf: null },
      ],
    });
    expect(s.disk).toEqual({
      ok: true,
      data: { totalBytes: 21e9, usedBytes: 7e9, freeBytes: 14e9 },
    });
    expect(s.billingPeriod.nextInvoiceAround).toBe('2027-01-03T00:00:00.000Z');
  });

  it('takes the newest estimate of this month’s charges', () => {
    const s = toPlatformStatus(
      {
        charges: {
          ok: true,
          raw: {
            Datapoints: [
              { Timestamp: '2026-12-16T06:00:00Z', Maximum: 1.25 },
              { Timestamp: '2026-12-16T12:00:00Z', Maximum: 1.5 },
            ],
          },
        },
      },
      NOW,
    );
    expect(s.charges).toEqual({
      ok: true,
      data: { amount: 1.5, currency: 'USD', asOf: '2026-12-16T12:00:00.000Z' },
    });
    // Billing alerts off: AWS publishes nothing.
    expect(
      toPlatformStatus({ charges: { ok: true, raw: { Datapoints: [] } } }, NOW).charges,
    ).toEqual({ ok: true, data: null });
  });

  it('never throws on a missing or malformed file', () => {
    const s = toPlatformStatus(null, NOW);
    expect(s.collectedAt).toBeNull();
    expect(s.plan).toEqual({ ok: false, error: 'Not collected' });
    expect(toPlatformStatus({ disk: { ok: true, raw: { total: 'x' } } }, NOW).disk).toEqual({
      ok: false,
      error: 'Unexpected data: disk sizes',
    });
  });
});
