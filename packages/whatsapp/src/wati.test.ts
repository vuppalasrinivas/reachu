import { describe, expect, it, vi } from 'vitest';
import { createProviderForAccount } from './index';
import { WatiProvider } from './wati';

const KEY = 'eyJhbGciOiJIUzI1NiJ9.test.key';

function provider(responses: Array<{ status?: number; body: unknown } | Error>) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchMock = vi.fn(async (url: URL, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    if (next instanceof Error) throw next;
    const body = typeof next.body === 'string' ? next.body : JSON.stringify(next.body);
    return new Response(body, { status: next.status ?? 200 });
  });
  const p = new WatiProvider({
    host: 'https://live-mt-server.wati.io',
    fetch: fetchMock as unknown as typeof fetch,
  });
  return { p, calls };
}

describe('WatiProvider', () => {
  it('refuses hosts outside wati.io so the key cannot be sent elsewhere', () => {
    for (const host of [
      'https://evil.example',
      'http://live-mt-server.wati.io',
      'https://wati.io.evil.example',
      'https://live-mt-server.wati.io/123',
    ]) {
      expect(() => new WatiProvider({ host })).toThrow(/Not a Wati API host/);
    }
  });

  it('reads the default WhatsApp channel with the Bearer key', async () => {
    const { p, calls } = provider([
      {
        body: {
          channels: [
            { id: 'ig1', name: 'Instagram DM', channel: 'Instagram' },
            {
              id: 'wa1',
              name: 'Default',
              channel: 'WhatsApp',
              account_name: 'Wati Sandbox',
              phone_number: '14798024855',
              is_sandbox: true,
            },
          ],
        },
      },
    ]);
    expect(await p.getPhoneNumber(KEY)).toMatchObject({
      id: 'wa1',
      displayPhoneNumber: '+1 479 802 4855',
      verifiedName: 'Wati Sandbox',
    });
    expect(calls[0]!.url.toString()).toBe(
      'https://live-mt-server.wati.io/api/ext/v3/channels?page_number=1&page_size=1',
    );
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]!.url.toString()).not.toContain(KEY);
  });

  it('adds the sandbox hint only when the name lacks it, and formats Indian numbers', async () => {
    const { p } = provider([
      {
        body: {
          channels: [
            {
              id: 'wa2',
              name: 'Acme Store',
              channel: 'WhatsApp',
              phone_number: '+91 98765-43210',
              is_sandbox: true,
            },
          ],
        },
      },
    ]);
    expect(await p.getPhoneNumber(KEY)).toMatchObject({
      displayPhoneNumber: '+91 98765 43210',
      verifiedName: 'Acme Store (Wati sandbox)',
    });
  });

  it('maps 401 (empty body) to a token error, 403 to a permanent error, 429/5xx/network to retryable', async () => {
    const { p } = provider([
      { status: 401, body: '' },
      { status: 403, body: '' },
      { status: 429, body: 'slow down' },
      { status: 500, body: { code: 500, message: 'Internal error', timestamp: 'x' } },
      new TypeError('fetch failed'),
    ]);
    const errs = [];
    for (let i = 0; i < 5; i++) errs.push(await p.getPhoneNumber(KEY).catch((e: unknown) => e));
    expect(
      errs.map((e) => [
        (e as { isTokenError: boolean }).isTokenError,
        (e as { isRetryable: boolean }).isRetryable,
      ]),
    ).toEqual([
      [true, false],
      [false, false],
      [false, true],
      [false, true],
      [false, true],
    ]);
    expect((errs[1] as Error).message).toMatch(/not allowed/);
    expect((errs[3] as Error).message).toBe('Internal error');
  });

  it('pages through templates and converts them to Meta-style components', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      id: `t${i}`,
      name: `t${i}`,
      status: 'APPROVED',
      body: 'x',
    }));
    const { p, calls } = provider([
      { body: { templates: page1, total: 101 } },
      {
        body: {
          templates: [
            {
              id: 'w1',
              name: 'diwali_offer',
              category: 'MARKETING',
              status: 'APPROVED',
              language_option: { key: 'English (US)', value: 'en_US', text: 'English (US)' },
              header: { type: 'Image', text: '' },
              body: 'Hi {{name}}, {{discount}} off!',
              footer: 'Reply STOP to opt out',
              buttons: [
                { type: 'quick_reply', parameter: { text: 'Stop' } },
                {
                  type: 'call_to_action',
                  parameter: { text: 'Shop', url: 'https://shop.example/{{1}}' },
                },
                {
                  type: 'call_to_action',
                  parameter: { text: 'Call', phone_number: '+919876543210' },
                },
              ],
            },
          ],
          total: 101,
        },
      },
    ]);
    const list = await p.listTemplates(KEY);
    expect(list).toHaveLength(101);
    expect(calls.map((c) => c.url.searchParams.get('page_number'))).toEqual(['1', '2']);
    expect(list[100]).toEqual({
      id: 'w1',
      name: 'diwali_offer',
      language: 'en_US',
      status: 'APPROVED',
      category: 'MARKETING',
      parameterFormat: 'named',
      rejectedReason: null,
      components: [
        { type: 'HEADER', format: 'IMAGE' },
        { type: 'BODY', text: 'Hi {{name}}, {{discount}} off!' },
        { type: 'FOOTER', text: 'Reply STOP to opt out' },
        {
          type: 'BUTTONS',
          buttons: [
            { type: 'QUICK_REPLY', text: 'Stop' },
            { type: 'URL', text: 'Shop', url: 'https://shop.example/{{1}}' },
            { type: 'PHONE_NUMBER', text: 'Call', phone_number: '+919876543210' },
          ],
        },
      ],
    });
  });
});

describe('createProviderForAccount', () => {
  const env = { WHATSAPP_PROVIDER: 'meta' as const, WHATSAPP_GRAPH_VERSION: 'v26.0' };
  it('uses the provider the account was connected with', () => {
    expect(createProviderForAccount({ provider: 'mock', apiBaseUrl: null }, env).kind).toBe('mock');
    expect(
      createProviderForAccount(
        { provider: 'meta', apiBaseUrl: null },
        { ...env, WHATSAPP_PROVIDER: 'mock' },
      ).kind,
    ).toBe('meta');
    expect(
      createProviderForAccount({ provider: 'wati', apiBaseUrl: 'https://eu-api.wati.io' }, env)
        .kind,
    ).toBe('wati');
  });
});
