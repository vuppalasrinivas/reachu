import { describe, expect, it } from 'vitest';
import {
  campaignFinishedNotice,
  paymentFailedNotice,
  planCancelledNotice,
  templateDecisionNotice,
} from './notices';

describe('notices', () => {
  it('summarises a finished campaign and leaves out zero counts', () => {
    const n = campaignFinishedNotice({
      id: 'c1',
      name: 'Diwali sale',
      submittedCount: 1200,
      skippedCount: 0,
      failedCount: 3,
    });
    expect(n.subject).toBe('Campaign finished: Diwali sale');
    expect(n.lines[0]).toBe(
      'Your campaign "Diwali sale" has finished sending: 1,200 sent, 3 failed.',
    );
    expect(n.actionPath).toBe('/campaigns/c1');
  });

  it('gives the rejection reason for a rejected template', () => {
    const n = templateDecisionNotice({
      name: 'offer',
      language: 'en',
      approved: false,
      reason: 'INVALID_FORMAT',
    });
    expect(n.subject).toBe('Template rejected: offer');
    expect(n.lines).toContain('Reason given: INVALID_FORMAT');
    expect(templateDecisionNotice({ name: 'offer', language: 'en', approved: true }).subject).toBe(
      'Template approved: offer',
    );
  });

  it('says when a cancelled plan ends, in India time', () => {
    const n = planCancelledNotice('growth', new Date('2026-12-17T18:40:00Z'));
    expect(n.lines[0]).toContain('until 18 December 2026');
    expect(planCancelledNotice('business', null).lines[0]).toBe(
      'Your Business plan is cancelled. Your business is now on the free Starter plan.',
    );
    expect(paymentFailedNotice('growth').subject).toBe('Payment for your Growth plan failed');
  });
});
