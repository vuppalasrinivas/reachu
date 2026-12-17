import { describe, expect, it } from 'vitest';
import { awsBillingPeriod } from './platform';

describe('awsBillingPeriod', () => {
  it('is the UTC calendar month, with the invoice early next month', () => {
    expect(awsBillingPeriod(new Date('2026-12-16T18:00:00Z'))).toEqual({
      start: '2026-12-01T00:00:00.000Z',
      end: '2026-12-31T00:00:00.000Z',
      nextInvoiceAround: '2027-01-03T00:00:00.000Z',
    });
    expect(awsBillingPeriod(new Date('2027-02-10T00:00:00Z')).end).toBe('2027-02-28T00:00:00.000Z');
  });
});
