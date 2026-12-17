import type { TemplateComponent } from '@wa/shared';
import { describe, expect, it, vi } from 'vitest';
import { buildMessageComponents } from './components';
import { WhatsAppApiError } from './errors';
import { MetaCloudProvider } from './meta';
import { MockWhatsAppProvider } from './mock';
import type { SendTemplateInput } from './provider';
import { WatiProvider } from './wati';

const TOKEN = 'EAAtesttoken1234567890';

const offer: TemplateComponent[] = [
  { type: 'HEADER', format: 'TEXT', text: 'Offer for {{1}}' },
  { type: 'BODY', text: 'Hi {{2}} and {{1}}, {{10}} off' },
  { type: 'FOOTER', text: 'Reply STOP' },
  {
    type: 'BUTTONS',
    buttons: [
      { type: 'QUICK_REPLY', text: 'Stop' },
      { type: 'URL', text: 'View', url: 'https://example.com/{{1}}' },
    ],
  },
];

function input(over: Partial<SendTemplateInput> = {}): SendTemplateInput {
  return {
    phoneNumberId: '106540352242922',
    to: '+919876543210',
    template: {
      name: 'festival_offer',
      language: 'en',
      parameterFormat: 'positional',
      components: offer,
    },
    values: {
      'header.1': 'Asha',
      'body.1': 'Asha',
      'body.2': 'Ravi',
      'body.10': '20%',
      'button.1.1': 'diwali',
    },
    reference: '01970000-0000-7000-8000-0000000000aa',
    broadcastName: 'Diwali offer',
    ...over,
  };
}

function fetchFrom(responses: Array<{ status?: number; body: unknown }>) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fn = vi.fn(async (url: URL, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    const body = typeof next.body === 'string' ? next.body : JSON.stringify(next.body);
    return new Response(body, { status: next.status ?? 200 });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

describe('buildMessageComponents', () => {
  it('orders positional parameters numerically, per component', () => {
    expect(buildMessageComponents(input())).toEqual([
      { type: 'header', parameters: [{ type: 'text', text: 'Asha' }] },
      {
        type: 'body',
        parameters: [
          { type: 'text', text: 'Asha' },
          { type: 'text', text: 'Ravi' },
          { type: 'text', text: '20%' },
        ],
      },
      {
        type: 'button',
        sub_type: 'url',
        index: '1',
        parameters: [{ type: 'text', text: 'diwali' }],
      },
    ]);
  });

  it('names parameters for named templates and adds media headers', () => {
    const t = input({
      template: {
        name: 'order_ready',
        language: 'en',
        parameterFormat: 'named',
        components: [
          { type: 'HEADER', format: 'IMAGE' },
          { type: 'BODY', text: 'Dear {{customer_name}}, order {{order_id}}' },
        ],
      },
      values: { 'body.customer_name': 'Ravi', 'body.order_id': 'A-17' },
      headerMediaUrl: 'https://cdn.example.com/a.jpg',
    });
    expect(buildMessageComponents(t)).toEqual([
      {
        type: 'header',
        parameters: [{ type: 'image', image: { link: 'https://cdn.example.com/a.jpg' } }],
      },
      {
        type: 'body',
        parameters: [
          { type: 'text', text: 'Ravi', parameter_name: 'customer_name' },
          { type: 'text', text: 'A-17', parameter_name: 'order_id' },
        ],
      },
    ]);
  });

  it('refuses to build a message with a missing value or media link', () => {
    expect(() => buildMessageComponents(input({ values: {} }))).toThrow(/No value/);
    expect(() =>
      buildMessageComponents(
        input({
          template: {
            ...input().template,
            components: [
              { type: 'HEADER', format: 'VIDEO' },
              { type: 'BODY', text: 'Hi' },
            ],
          },
        }),
      ),
    ).toThrow(/header/);
  });
});

describe('MetaCloudProvider.sendTemplate', () => {
  it('posts a template message and returns the wamid', async () => {
    const f = fetchFrom([
      {
        body: {
          messaging_product: 'whatsapp',
          contacts: [{ input: '919876543210', wa_id: '919876543210' }],
          messages: [{ id: 'wamid.HBgM' }],
        },
      },
    ]);
    const p = new MetaCloudProvider({ graphVersion: 'v26.0', fetch: f.fetch });
    await expect(p.sendTemplate(TOKEN, input())).resolves.toEqual({
      providerMessageId: 'wamid.HBgM',
    });
    const call = f.calls[0]!;
    expect(call.url.toString()).toBe('https://graph.facebook.com/v26.0/106540352242922/messages');
    expect(call.init.method).toBe('POST');
    const body = JSON.parse(call.init.body as string);
    expect(body).toMatchObject({
      messaging_product: 'whatsapp',
      to: '919876543210',
      type: 'template',
      template: { name: 'festival_offer', language: { code: 'en' } },
    });
    expect(body.template.components).toHaveLength(3);
  });

  it('surfaces Meta errors with their code for classification', async () => {
    const f = fetchFrom([
      {
        status: 400,
        body: { error: { message: 'Message undeliverable', code: 131026, fbtrace_id: 'x' } },
      },
      { status: 400, body: { error: { message: 'Rate limit hit', code: 130429 } } },
    ]);
    const p = new MetaCloudProvider({ graphVersion: 'v26.0', fetch: f.fetch });
    const permanent = await p.sendTemplate(TOKEN, input()).catch((e: WhatsAppApiError) => e);
    expect(permanent).toBeInstanceOf(WhatsAppApiError);
    expect((permanent as WhatsAppApiError).details.code).toBe(131026);
    expect((permanent as WhatsAppApiError).isRetryable).toBe(false);
    const throttled = await p.sendTemplate(TOKEN, input()).catch((e: WhatsAppApiError) => e);
    expect((throttled as WhatsAppApiError).isRetryable).toBe(true);
  });
});

describe('MockWhatsAppProvider.sendTemplate', () => {
  const mock = new MockWhatsAppProvider();
  it('returns a simulated id, and fails numbers ending in 0000', async () => {
    await expect(mock.sendTemplate(TOKEN, input())).resolves.toEqual({
      providerMessageId: expect.stringMatching(/^mock_/),
    });
    const err = await mock
      .sendTemplate(TOKEN, input({ to: '+919876500000' }))
      .catch((e: WhatsAppApiError) => e);
    expect((err as WhatsAppApiError).details.code).toBe(131026);
    await expect(mock.sendTemplate('token-expired-xyz', input())).rejects.toMatchObject({
      isTokenError: true,
    });
  });
});

describe('WatiProvider.sendTemplate', () => {
  const bodyOnly = input({
    template: {
      name: 'welcome_wati_v2',
      language: 'en_US',
      parameterFormat: 'positional',
      components: [{ type: 'BODY', text: 'Hi {{1}} 👋' }],
    },
    values: { 'body.1': 'Asha' },
  });

  it('sends one recipient by name-bound params and uses our reference as the id', async () => {
    const f = fetchFrom([
      {
        body: {
          success: true,
          broadcast_id: 'b1',
          recipients: [
            { local_message_id: bodyOnly.reference, phone_number: '919876543210', errors: [] },
          ],
        },
      },
    ]);
    const p = new WatiProvider({ host: 'https://live-mt-server.wati.io', fetch: f.fetch });
    await expect(p.sendTemplate('wati-key-123456789012345', bodyOnly)).resolves.toEqual({
      providerMessageId: `wati-${bodyOnly.reference}`,
    });
    const call = f.calls[0]!;
    expect(call.url.toString()).toBe(
      'https://live-mt-server.wati.io/api/ext/v3/messageTemplates/send',
    );
    expect(call.init.method).toBe('POST');
    expect(JSON.parse(call.init.body as string)).toEqual({
      template_name: 'welcome_wati_v2',
      broadcast_name: 'Diwali offer',
      recipients: [
        {
          phone_number: '919876543210',
          local_message_id: bodyOnly.reference,
          custom_params: [{ name: '1', value: 'Asha' }],
        },
      ],
    });
  });

  it('treats success:false and per-recipient errors in HTTP 200 as permanent failures', async () => {
    const f = fetchFrom([
      { body: { success: false, error: 'Template not found' } },
      {
        body: {
          success: true,
          recipients: [{ errors: ['Broadcast is not allowed for this contact.'] }],
        },
      },
      { status: 429, body: '' },
    ]);
    const p = new WatiProvider({ host: 'https://live-mt-server.wati.io', fetch: f.fetch });
    const a = await p.sendTemplate('k'.repeat(30), bodyOnly).catch((e: WhatsAppApiError) => e);
    expect((a as WhatsAppApiError).message).toBe('Template not found');
    expect((a as WhatsAppApiError).isRetryable).toBe(false);
    const b = await p.sendTemplate('k'.repeat(30), bodyOnly).catch((e: WhatsAppApiError) => e);
    expect((b as WhatsAppApiError).message).toBe('Broadcast is not allowed for this contact.');
    const c = await p.sendTemplate('k'.repeat(30), bodyOnly).catch((e: WhatsAppApiError) => e);
    expect((c as WhatsAppApiError).isRetryable).toBe(true);
  });
});

describe('stopsCampaign', () => {
  it('flags token, account and template errors but not recipient errors', () => {
    expect(new WhatsAppApiError('x', { code: 190 }).stopsCampaign).toBe(true);
    expect(new WhatsAppApiError('x', { code: 132015 }).stopsCampaign).toBe(true);
    expect(new WhatsAppApiError('x', { code: 131042 }).stopsCampaign).toBe(true);
    expect(new WhatsAppApiError('x', { tokenInvalid: true }).stopsCampaign).toBe(true);
    expect(new WhatsAppApiError('x', { code: 131026 }).stopsCampaign).toBe(false);
    expect(new WhatsAppApiError('x', { code: 130429 }).stopsCampaign).toBe(false);
  });
});

describe('sendText', () => {
  const text = { phoneNumberId: '106540352242922', to: '+919876543210', body: 'Yes, we deliver.' };

  it('posts a text message (no link preview) and returns the wamid', async () => {
    const f = fetchFrom([{ body: { messages: [{ id: 'wamid.TXT' }] } }]);
    const p = new MetaCloudProvider({ graphVersion: 'v26.0', fetch: f.fetch });
    await expect(p.sendText(TOKEN, text)).resolves.toEqual({ providerMessageId: 'wamid.TXT' });
    const call = f.calls[0]!;
    expect(call.url.toString()).toBe('https://graph.facebook.com/v26.0/106540352242922/messages');
    expect(JSON.parse(String(call.init.body))).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'text',
      text: { body: 'Yes, we deliver.', preview_url: false },
    });
  });

  it("passes on Meta's refusal outside the 24-hour window", async () => {
    const f = fetchFrom([
      {
        status: 400,
        body: { error: { message: 'Re-engagement message', code: 131047 } },
      },
    ]);
    const p = new MetaCloudProvider({ graphVersion: 'v26.0', fetch: f.fetch });
    await expect(p.sendText(TOKEN, text)).rejects.toMatchObject({ details: { code: 131047 } });
  });

  it('is simulated by the mock provider', async () => {
    const mock = new MockWhatsAppProvider();
    await expect(mock.sendText(TOKEN, text)).resolves.toMatchObject({
      providerMessageId: expect.stringMatching(/^mock_/),
    });
    await expect(mock.sendText(TOKEN, { ...text, to: '+919876500000' })).rejects.toBeInstanceOf(
      WhatsAppApiError,
    );
  });
});
