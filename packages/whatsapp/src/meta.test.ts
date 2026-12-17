import { describe, expect, it, vi } from 'vitest';
import { WhatsAppApiError } from './errors';
import { MetaCloudProvider } from './meta';

const TOKEN = 'EAAtesttoken1234567890';

function provider(
  responses: Array<{ status?: number; body: unknown } | Error>,
  cfg: Partial<ConstructorParameters<typeof MetaCloudProvider>[0]> = {},
) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchMock = vi.fn(async (url: URL, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  });
  const p = new MetaCloudProvider({
    graphVersion: 'v26.0',
    fetch: fetchMock as unknown as typeof fetch,
    ...cfg,
  });
  return { p, calls };
}

describe('MetaCloudProvider', () => {
  it('sends the token in the Authorization header, not the URL', async () => {
    const { p, calls } = provider([
      {
        body: {
          id: '106540352242922',
          display_phone_number: '+91 98765 43210',
          verified_name: 'Sharma Store',
          quality_rating: 'GREEN',
          messaging_limit_tier: 'TIER_250',
          platform_type: 'CLOUD_API',
        },
      },
    ]);
    const info = await p.getPhoneNumber(TOKEN, '106540352242922');
    expect(info).toEqual({
      id: '106540352242922',
      displayPhoneNumber: '+91 98765 43210',
      verifiedName: 'Sharma Store',
      qualityRating: 'GREEN',
      messagingLimitTier: 'TIER_250',
      isCloudApiRegistered: true,
    });
    expect(calls[0]!.url.origin + calls[0]!.url.pathname).toBe(
      'https://graph.facebook.com/v26.0/106540352242922',
    );
    expect(calls[0]!.url.toString()).not.toContain(TOKEN);
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it('maps an expired token to a token error', async () => {
    const { p } = provider([
      {
        status: 401,
        body: {
          error: {
            message: 'Error validating access token: Session has expired',
            code: 190,
            error_subcode: 463,
            fbtrace_id: 'Abc',
          },
        },
      },
    ]);
    const err = await p.getPhoneNumber(TOKEN, '1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WhatsAppApiError);
    expect(err).toMatchObject({
      isTokenError: true,
      isRetryable: false,
      details: { code: 190, subcode: 463 },
    });
  });

  it('classifies rate limits, server errors and network failures as retryable', async () => {
    const { p } = provider([
      { status: 400, body: { error: { message: 'Rate limit hit', code: 130429 } } },
      { status: 503, body: 'oops' },
      new TypeError('fetch failed'),
    ]);
    for (let i = 0; i < 3; i++) {
      const err = (await p.listTemplates(TOKEN, '1').catch((e: unknown) => e)) as WhatsAppApiError;
      expect(err.isRetryable).toBe(true);
      expect(err.isTokenError).toBe(false);
    }
  });

  it('prefers the user-facing message and flags unknown ids as not found', async () => {
    const { p } = provider([
      {
        status: 400,
        body: {
          error: {
            message: 'Unsupported get request',
            error_user_msg: 'Object does not exist',
            code: 100,
          },
        },
      },
    ]);
    const err = (await p.getPhoneNumber(TOKEN, '1').catch((e: unknown) => e)) as WhatsAppApiError;
    expect(err.message).toBe('Object does not exist');
    expect(err.isNotFound).toBe(true);
  });

  it('pages through templates and normalises fields', async () => {
    const { p, calls } = provider([
      {
        body: {
          data: [
            {
              id: 't1',
              name: 'a',
              language: 'en',
              status: 'APPROVED',
              category: 'MARKETING',
              rejected_reason: 'NONE',
              components: [],
            },
          ],
          paging: { cursors: { after: 'CUR1' }, next: 'https://graph.facebook.com/next' },
        },
      },
      {
        body: {
          data: [
            {
              id: 't2',
              name: 'b',
              language: 'hi',
              status: 'REJECTED',
              category: 'UTILITY',
              parameter_format: 'NAMED',
              rejected_reason: 'INVALID_FORMAT',
            },
          ],
          paging: { cursors: { after: 'CUR2' } },
        },
      },
    ]);
    const list = await p.listTemplates(TOKEN, '102290129340398');
    expect(list).toEqual([
      {
        id: 't1',
        name: 'a',
        language: 'en',
        status: 'APPROVED',
        category: 'MARKETING',
        parameterFormat: 'positional',
        components: [],
        rejectedReason: null,
      },
      {
        id: 't2',
        name: 'b',
        language: 'hi',
        status: 'REJECTED',
        category: 'UTILITY',
        parameterFormat: 'named',
        components: [],
        rejectedReason: 'INVALID_FORMAT',
      },
    ]);
    expect(calls[1]!.url.searchParams.get('after')).toBe('CUR1');
    expect(calls).toHaveLength(2);
  });

  it('checks that a phone number belongs to the WABA', async () => {
    const { p } = provider([
      { body: { data: [{ id: '111' }, { id: '222' }] } },
      { body: { data: [{ id: '111' }] } },
    ]);
    expect(await p.wabaHasPhoneNumber(TOKEN, '9', '222')).toBe(true);
    expect(await p.wabaHasPhoneNumber(TOKEN, '9', '222')).toBe(false);
  });

  it("returns null when Meta doesn't list numbers for the WABA (developer test account)", async () => {
    const unsupported = {
      status: 400,
      body: {
        error: {
          message: 'This API is not supported for this WhatsApp Business Account.',
          type: 'OAuthException',
          code: 100,
          error_subcode: 2388339,
        },
      },
    };
    const missing = {
      status: 400,
      body: { error: { message: 'Unsupported get request.', code: 100, error_subcode: 33 } },
    };
    const { p } = provider([unsupported, missing]);
    expect(await p.wabaHasPhoneNumber(TOKEN, '9', '222')).toBeNull();
    const err = await p.wabaHasPhoneNumber(TOKEN, '9', '222').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WhatsAppApiError);
    expect((err as WhatsAppApiError).isNotFound).toBe(true);
    expect(new WhatsAppApiError('x', { code: 100, subcode: 2388339 }).isNotFound).toBe(false);
  });

  it('exchanges an Embedded Signup code with the app credentials', async () => {
    const { p, calls } = provider([{ body: { access_token: 'BIZTOKEN', token_type: 'bearer' } }], {
      appId: 'APP',
      appSecret: 'SECRET',
    });
    expect(await p.exchangeCode('CODE123')).toEqual({ accessToken: 'BIZTOKEN', expiresAt: null });
    expect(calls[0]!.url.pathname).toBe('/v26.0/oauth/access_token');
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({
      client_id: 'APP',
      client_secret: 'SECRET',
      code: 'CODE123',
    });
  });

  it('refuses the code exchange without app credentials and skips token inspection', async () => {
    const { p } = provider([]);
    await expect(p.exchangeCode('x')).rejects.toThrow('app credentials are not configured');
    expect(await p.inspectToken(TOKEN)).toBeNull();
  });

  it('inspects tokens with the app token; expires_at 0 means no expiry', async () => {
    const { p, calls } = provider(
      [
        {
          body: {
            data: {
              is_valid: true,
              expires_at: 0,
              scopes: ['whatsapp_business_messaging'],
              app_id: '987654321',
            },
          },
        },
        { body: { data: { is_valid: false, expires_at: 1767225600 } } },
      ],
      { appId: 'APP', appSecret: 'SECRET' },
    );
    expect(await p.inspectToken(TOKEN)).toEqual({
      valid: true,
      expiresAt: null,
      scopes: ['whatsapp_business_messaging'],
      appId: '987654321',
    });
    expect(await p.inspectToken(TOKEN)).toEqual({
      valid: false,
      expiresAt: new Date(1767225600 * 1000),
      scopes: [],
    });
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer APP|SECRET',
    );
  });
  it('reads daily pricing analytics and the account currency', async () => {
    const { p, calls } = provider([
      {
        body: {
          pricing_analytics: {
            data: [
              {
                data_points: [
                  {
                    start: 1765756800,
                    end: 1765843200,
                    country: 'IN',
                    pricing_type: 'REGULAR',
                    pricing_category: 'MARKETING',
                    volume: 3,
                    cost: 2.5893,
                  },
                  { start: 1765756800, country: 'IN', pricing_category: 'UTILITY' },
                  { volume: 1, cost: 1 },
                ],
              },
            ],
          },
          id: '161311403722088',
        },
      },
      { body: { currency: 'inr', id: '161311403722088' } },
    ]);
    const res = await p.getPricingAnalytics(TOKEN, '161311403722088', {
      start: new Date('2025-12-15T00:00:00Z'),
      end: new Date('2025-12-16T00:00:00Z'),
    });
    expect(res).toEqual({
      currency: 'INR',
      points: [
        {
          start: 1765756800,
          end: 1765843200,
          country: 'IN',
          pricingType: 'regular',
          pricingCategory: 'marketing',
          volume: 3,
          cost: 2.5893,
        },
        {
          start: 1765756800,
          end: 1765843200,
          country: 'IN',
          pricingType: 'regular',
          pricingCategory: 'utility',
          volume: 0,
          cost: 0,
        },
      ],
    });
    expect(calls[0]!.url.searchParams.get('fields')).toBe(
      'pricing_analytics.start(1765756800).end(1765843200).granularity(DAILY).dimensions(PRICING_CATEGORY,PRICING_TYPE,COUNTRY)',
    );
    expect(calls[0]!.url.toString()).not.toContain(TOKEN);
  });

  it('still returns the figures when Meta does not report the currency', async () => {
    const { p } = provider([
      { body: { pricing_analytics: { data: [] } } },
      { status: 400, body: { error: { message: 'Unknown field', code: 100 } } },
    ]);
    const res = await p.getPricingAnalytics(TOKEN, '1', {
      start: new Date(0),
      end: new Date(1000),
    });
    expect(res).toEqual({ currency: null, points: [] });
  });

  it('surfaces errors from pricing analytics', async () => {
    const { p } = provider([
      {
        status: 400,
        body: { error: { message: 'Unsupported get request', code: 100, error_subcode: 33 } },
      },
    ]);
    await expect(
      p.getPricingAnalytics(TOKEN, '1', { start: new Date(0), end: new Date(1000) }),
    ).rejects.toBeInstanceOf(WhatsAppApiError);
  });
  it('creates a template with positional parameters and reads its review status', async () => {
    const { p, calls } = provider([
      { body: { id: '5551', status: 'PENDING', category: 'MARKETING' } },
      { body: { status: 'REJECTED', category: 'MARKETING', rejected_reason: 'INVALID_FORMAT' } },
      { body: { status: 'APPROVED', category: 'UTILITY', rejected_reason: 'NONE' } },
    ]);
    const components = [{ type: 'BODY', text: 'Hello' }];
    await expect(
      p.createTemplate(TOKEN, '1509', {
        name: 'hello',
        language: 'en_US',
        category: 'MARKETING',
        components,
      }),
    ).resolves.toEqual({ id: '5551', status: 'PENDING', category: 'MARKETING' });
    expect(calls[0]!.url.pathname).toBe('/v26.0/1509/message_templates');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      name: 'hello',
      language: 'en_US',
      category: 'MARKETING',
      parameter_format: 'positional',
      components,
    });

    await expect(p.getTemplateStatus(TOKEN, '5551')).resolves.toEqual({
      status: 'REJECTED',
      category: 'MARKETING',
      rejectedReason: 'INVALID_FORMAT',
    });
    expect(calls[1]!.url.pathname).toBe('/v26.0/5551');
    expect(calls[1]!.url.searchParams.get('fields')).toBe('status,category,rejected_reason');
    await expect(p.getTemplateStatus(TOKEN, '5551')).resolves.toMatchObject({
      status: 'APPROVED',
      rejectedReason: null,
    });
  });

  it('uploads a media sample with the Resumable Upload API and returns the handle', async () => {
    const { p, calls } = provider(
      [{ body: { id: 'upload:MTphdHRh?sig=ARZx' } }, { body: { h: '4::aW1hZ2U=' } }],
      { appId: '998877' },
    );
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await expect(
      p.uploadTemplateMedia(TOKEN, { bytes, mimeType: 'image/png', fileName: 'offer.png' }),
    ).resolves.toBe('4::aW1hZ2U=');

    expect(calls[0]!.url.pathname).toBe('/v26.0/998877/uploads');
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({
      file_name: 'offer.png',
      file_length: '4',
      file_type: 'image/png',
    });
    expect(calls[1]!.url.pathname).toBe('/v26.0/upload:MTphdHRh');
    expect(calls[1]!.url.searchParams.get('sig')).toBe('ARZx');
    expect(calls[1]!.init.headers).toEqual({ Authorization: `OAuth ${TOKEN}`, file_offset: '0' });
    expect(new Uint8Array(await (calls[1]!.init.body as Blob).arrayBuffer())).toEqual(bytes);
  });

  it('refuses media uploads without the app id', async () => {
    const { p } = provider([]);
    await expect(
      p.uploadTemplateMedia(TOKEN, {
        bytes: new Uint8Array(1),
        mimeType: 'image/png',
        fileName: 'a.png',
      }),
    ).rejects.toThrow(/WHATSAPP_APP_ID/);
  });

  it('deletes one language version of a template by id and name', async () => {
    const { p, calls } = provider([{ body: { success: true } }]);
    await p.deleteTemplate(TOKEN, '1509', { id: '5551', name: 'diwali_offer' });
    expect(calls[0]!.init.method).toBe('DELETE');
    expect(calls[0]!.url.pathname).toBe('/v26.0/1509/message_templates');
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({
      hsm_id: '5551',
      name: 'diwali_offer',
    });
  });
});
