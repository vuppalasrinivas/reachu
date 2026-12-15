import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Meta WhatsApp webhooks. The API verifies the signature, splits the payload into one event
 * per status or inbound message, and stores them; the worker applies them. The simulator
 * produces the same event shape, so demo mode exercises the same pipeline.
 */
export type DeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed';

export type WebhookEvent =
  | {
      type: 'status';
      phoneNumberId: string;
      /** wamid… of the message we sent. */
      messageId: string;
      status: DeliveryStatus;
      /** Unix seconds, as Meta sends it. */
      timestamp: number;
      errorCode?: number;
      errorTitle?: string;
      pricingCategory?: string;
      /** Meta's `pricing.billable`: false when the message is free (e.g. a free entry point). */
      billable?: boolean;
    }
  | {
      type: 'message';
      phoneNumberId: string;
      messageId: string;
      /** Sender as digits with country code, e.g. 919876543210. */
      from: string;
      timestamp: number;
      /** text, button, interactive, image, … */
      kind: string;
      /** Text typed or the button tapped; null for media and other types. */
      text: string | null;
    };

export type WebhookStatusEvent = Extract<WebhookEvent, { type: 'status' }>;
export type WebhookMessageEvent = Extract<WebhookEvent, { type: 'message' }>;

/** Unique per real-world event, so Meta's retries and duplicates are stored once. */
export function webhookDedupeKey(e: WebhookEvent): string {
  return e.type === 'status' ? `status:${e.messageId}:${e.status}` : `msg:${e.messageId}`;
}

/**
 * Checks `X-Hub-Signature-256` (HMAC-SHA256 of the exact raw body with the app secret) in
 * constant time. Any parsing or re-serialising of the body before this check breaks it.
 */
export function verifyMetaSignature(
  rawBody: Buffer,
  header: string | undefined,
  appSecret: string,
): boolean {
  const m = header?.match(/^sha256=([a-f0-9]{64})$/i);
  if (!m) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const given = Buffer.from(m[1]!, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const STATUSES = new Set<DeliveryStatus>(['sent', 'delivered', 'read', 'failed']);

interface MetaValue {
  metadata?: { phone_number_id?: string };
  statuses?: {
    id?: string;
    status?: string;
    timestamp?: string;
    errors?: { code?: number; title?: string; message?: string }[];
    pricing?: { category?: string; billable?: boolean };
  }[];
  messages?: {
    id?: string;
    from?: string;
    timestamp?: string;
    type?: string;
    text?: { body?: string };
    button?: { text?: string; payload?: string };
    interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  }[];
}

function messageText(m: NonNullable<MetaValue['messages']>[number]): string | null {
  switch (m.type) {
    case 'text':
      return m.text?.body ?? null;
    case 'button':
      return m.button?.text ?? m.button?.payload ?? null;
    case 'interactive':
      return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null;
    default:
      return null;
  }
}

/** Splits a webhook body into events. Unknown fields, statuses and shapes are skipped. */
export function parseMetaWebhook(body: unknown): WebhookEvent[] {
  const out: WebhookEvent[] = [];
  const entries = (body as { object?: string; entry?: unknown[] })?.entry;
  if (
    (body as { object?: string })?.object !== 'whatsapp_business_account' ||
    !Array.isArray(entries)
  )
    return out;
  for (const entry of entries) {
    for (const change of (entry as { changes?: { field?: string; value?: MetaValue }[] }).changes ??
      []) {
      if (change.field !== 'messages' || !change.value) continue;
      const phoneNumberId = change.value.metadata?.phone_number_id;
      if (!phoneNumberId) continue;
      for (const s of change.value.statuses ?? []) {
        if (!s.id || !STATUSES.has(s.status as DeliveryStatus)) continue;
        const err = s.errors?.[0];
        out.push({
          type: 'status',
          phoneNumberId,
          messageId: s.id,
          status: s.status as DeliveryStatus,
          timestamp: Number(s.timestamp) || Math.floor(Date.now() / 1000),
          ...(err?.code !== undefined ? { errorCode: err.code } : {}),
          ...(err ? { errorTitle: (err.title ?? err.message ?? '').slice(0, 300) } : {}),
          ...(s.pricing?.category ? { pricingCategory: s.pricing.category } : {}),
          ...(typeof s.pricing?.billable === 'boolean' ? { billable: s.pricing.billable } : {}),
        });
      }
      for (const m of change.value.messages ?? []) {
        if (!m.id || !m.from) continue;
        out.push({
          type: 'message',
          phoneNumberId,
          messageId: m.id,
          from: m.from.replace(/\D/g, ''),
          timestamp: Number(m.timestamp) || Math.floor(Date.now() / 1000),
          kind: m.type ?? 'unknown',
          text: messageText(m)?.slice(0, 1000) ?? null,
        });
      }
    }
  }
  return out;
}

/**
 * What the simulator reports after a demo send: sent, delivered and (for numbers ending in an
 * even digit) read. Numbers ending in 1111 are accepted but then fail, like Meta's 131049.
 */
export function simulatedStatusEvents(
  phoneNumberId: string,
  messageId: string,
  toE164: string,
  now = Date.now(),
): { delayMs: number; event: WebhookStatusEvent }[] {
  const at = (ms: number) => Math.floor((now + ms) / 1000);
  const ev = (
    status: DeliveryStatus,
    ms: number,
    extra: Pick<WebhookStatusEvent, 'errorCode' | 'errorTitle'> = {},
  ) => ({
    delayMs: ms,
    event: {
      type: 'status' as const,
      phoneNumberId,
      messageId,
      status,
      timestamp: at(ms),
      pricingCategory: 'marketing',
      ...extra,
    },
  });
  if (toE164.endsWith('1111')) {
    return [
      ev('sent', 1000),
      ev('failed', 3000, {
        errorCode: 131049,
        errorTitle: 'Not delivered to maintain healthy ecosystem engagement (simulated)',
      }),
    ];
  }
  const out = [ev('sent', 1000), ev('delivered', 3000)];
  if (Number(toE164.slice(-1)) % 2 === 0) out.push(ev('read', 8000));
  return out;
}
