import { describe, expect, it } from 'vitest';
import {
  conversationListQuerySchema,
  conversationReplySchema,
  inboxPreview,
  serviceWindowEndsAt,
  threadQuerySchema,
} from './inbox';

describe('inboxPreview', () => {
  it('shows the text, cut to 200 characters, or the kind of message', () => {
    expect(inboxPreview('text', 'Is the sale on?')).toBe('Is the sale on?');
    expect(inboxPreview('text', 'a'.repeat(500))).toHaveLength(200);
    expect(inboxPreview('image', null)).toBe('[image]');
    expect(inboxPreview('text', '')).toBe('[text]');
  });
});

describe('inbox queries', () => {
  it('reads the unread filter and the thread cursor', () => {
    expect(conversationListQuerySchema.parse({ unread: 'true' }).unread).toBe(true);
    expect(conversationListQuerySchema.parse({}).unread).toBe(false);
    expect(threadQuerySchema.parse({ before: '2026-12-17T10:00:00.000Z' }).before).toEqual(
      new Date('2026-12-17T10:00:00.000Z'),
    );
    expect(() => threadQuerySchema.parse({ before: 'yesterday' })).toThrow();
  });
});

describe('replies', () => {
  it("allows free text for 24 hours after the customer's last message", () => {
    expect(serviceWindowEndsAt('2026-12-17T10:00:00.000Z').toISOString()).toBe(
      '2026-12-18T10:00:00.000Z',
    );
  });

  it('validates text and template replies', () => {
    expect(conversationReplySchema.parse({ type: 'text', text: '  Yes, we deliver.  ' })).toEqual({
      type: 'text',
      text: 'Yes, we deliver.',
    });
    expect(() => conversationReplySchema.parse({ type: 'text', text: '   ' })).toThrow();
    expect(() => conversationReplySchema.parse({ type: 'text', text: 'a'.repeat(4097) })).toThrow();
    expect(
      conversationReplySchema.parse({
        type: 'template',
        templateId: '01970000-0000-7000-8000-000000000001',
      }),
    ).toMatchObject({ values: {} });
    expect(() => conversationReplySchema.parse({ type: 'image' })).toThrow();
  });
});
