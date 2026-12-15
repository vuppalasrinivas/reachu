import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  parseMetaWebhook,
  simulatedStatusEvents,
  verifyMetaSignature,
  webhookDedupeKey,
} from './webhook';

/** Shaped like Meta's documented webhook payloads. */
const body = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: '102290129340398',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '15550783881', phone_number_id: '106540352242922' },
            statuses: [
              {
                id: 'wamid.A',
                status: 'delivered',
                timestamp: '1765700000',
                recipient_id: '919876543210',
                pricing: { billable: true, pricing_model: 'PMP', category: 'marketing' },
              },
              {
                id: 'wamid.B',
                status: 'failed',
                timestamp: '1765700001',
                recipient_id: '919876543211',
                errors: [
                  {
                    code: 131026,
                    title: 'Message undeliverable',
                    message: 'Message undeliverable',
                  },
                ],
              },
              { id: 'wamid.C', status: 'deleted', timestamp: '1765700002' },
            ],
          },
        },
        {
          field: 'messages',
          value: {
            metadata: { phone_number_id: '106540352242922' },
            contacts: [{ profile: { name: 'Asha' }, wa_id: '919876543210' }],
            messages: [
              {
                from: '919876543210',
                id: 'wamid.IN1',
                timestamp: '1765700100',
                type: 'text',
                text: { body: 'STOP' },
              },
              {
                from: '919876543212',
                id: 'wamid.IN2',
                timestamp: '1765700101',
                type: 'button',
                button: { text: 'Stop promotions', payload: 'Stop promotions' },
              },
              {
                from: '919876543213',
                id: 'wamid.IN3',
                timestamp: '1765700102',
                type: 'image',
                image: { id: 'x' },
              },
            ],
          },
        },
        { field: 'account_update', value: {} },
      ],
    },
  ],
};

describe('parseMetaWebhook', () => {
  it('splits statuses and messages into events and skips unknown ones', () => {
    const events = parseMetaWebhook(body);
    expect(events).toEqual([
      {
        type: 'status',
        phoneNumberId: '106540352242922',
        messageId: 'wamid.A',
        status: 'delivered',
        timestamp: 1765700000,
        pricingCategory: 'marketing',
        billable: true,
      },
      {
        type: 'status',
        phoneNumberId: '106540352242922',
        messageId: 'wamid.B',
        status: 'failed',
        timestamp: 1765700001,
        errorCode: 131026,
        errorTitle: 'Message undeliverable',
      },
      {
        type: 'message',
        phoneNumberId: '106540352242922',
        messageId: 'wamid.IN1',
        from: '919876543210',
        timestamp: 1765700100,
        kind: 'text',
        text: 'STOP',
      },
      {
        type: 'message',
        phoneNumberId: '106540352242922',
        messageId: 'wamid.IN2',
        from: '919876543212',
        timestamp: 1765700101,
        kind: 'button',
        text: 'Stop promotions',
      },
      {
        type: 'message',
        phoneNumberId: '106540352242922',
        messageId: 'wamid.IN3',
        from: '919876543213',
        timestamp: 1765700102,
        kind: 'image',
        text: null,
      },
    ]);
    expect(events.map(webhookDedupeKey)).toEqual([
      'status:wamid.A:delivered',
      'status:wamid.B:failed',
      'msg:wamid.IN1',
      'msg:wamid.IN2',
      'msg:wamid.IN3',
    ]);
  });

  it('ignores bodies that are not WhatsApp webhooks', () => {
    expect(parseMetaWebhook({ object: 'page', entry: [] })).toEqual([]);
    expect(parseMetaWebhook(null)).toEqual([]);
    expect(parseMetaWebhook({ object: 'whatsapp_business_account', entry: 'x' })).toEqual([]);
  });
});

describe('verifyMetaSignature', () => {
  const raw = Buffer.from(JSON.stringify(body));
  const sig = 'sha256=' + createHmac('sha256', 'app-secret').update(raw).digest('hex');

  it('accepts the HMAC of the exact raw body only', () => {
    expect(verifyMetaSignature(raw, sig, 'app-secret')).toBe(true);
    expect(verifyMetaSignature(raw, sig, 'other-secret')).toBe(false);
    expect(verifyMetaSignature(Buffer.from(JSON.stringify(body, null, 2)), sig, 'app-secret')).toBe(
      false,
    );
    expect(verifyMetaSignature(raw, undefined, 'app-secret')).toBe(false);
    expect(verifyMetaSignature(raw, 'sha1=abc', 'app-secret')).toBe(false);
  });
});

describe('simulatedStatusEvents', () => {
  it('delivers, reads numbers ending in an even digit, and fails numbers ending in 1111', () => {
    const now = 1_765_700_000_000;
    expect(
      simulatedStatusEvents('p', 'mock_1', '+919876543210', now).map((e) => [
        e.delayMs,
        e.event.status,
      ]),
    ).toEqual([
      [1000, 'sent'],
      [3000, 'delivered'],
      [8000, 'read'],
    ]);
    expect(
      simulatedStatusEvents('p', 'mock_2', '+919876543213', now).map((e) => e.event.status),
    ).toEqual(['sent', 'delivered']);
    const failed = simulatedStatusEvents('p', 'mock_3', '+919876541111', now);
    expect(failed[1]!.event).toMatchObject({ status: 'failed', errorCode: 131049 });
  });
});
