import type { TemplateComponent } from '@wa/shared';
import { buildMessageComponents, waDigits } from './components';
import { WhatsAppApiError } from './errors';
import type {
  CreateTemplateInput,
  PricingAnalytics,
  PricingDataPoint,
  PhoneNumberInfo,
  ProviderTemplate,
  ProviderTemplateStatus,
  SendTemplateInput,
  SendTextInput,
  TokenInfo,
  WhatsAppProvider,
} from './provider';

export interface MetaProviderConfig {
  graphVersion: string;
  /** Needed for Embedded Signup (code exchange) and token inspection. */
  appId?: string;
  appSecret?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface GraphErrorBody {
  error?: {
    message?: string;
    error_user_msg?: string;
    code?: number;
    error_subcode?: number;
    fbtrace_id?: string;
  };
}

interface GraphTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  parameter_format?: string;
  rejected_reason?: string;
  components?: TemplateComponent[];
}

const MAX_TEMPLATE_PAGES = 50;

/** WhatsApp Cloud API over the Meta Graph API. Tokens go in the Authorization header, never in URLs we log. */
export class MetaCloudProvider implements WhatsAppProvider {
  readonly kind = 'meta' as const;
  private readonly fetch: typeof fetch;
  private readonly base: string;

  constructor(private readonly config: MetaProviderConfig) {
    this.fetch = config.fetch ?? fetch;
    this.base = `${config.baseUrl ?? 'https://graph.facebook.com'}/${config.graphVersion}`;
  }

  private async request<T>(
    path: string,
    opts: {
      token?: string;
      method?: 'GET' | 'POST' | 'DELETE';
      query?: Record<string, string>;
      body?: unknown;
      /** Raw file bytes for the Resumable Upload API (sent with `OAuth` auth and an offset). */
      bytes?: Uint8Array;
    } = {},
  ): Promise<T> {
    const url = new URL(`${this.base}/${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = {};
    if (opts.token) headers.Authorization = `${opts.bytes ? 'OAuth' : 'Bearer'} ${opts.token}`;
    if (opts.bytes) headers.file_offset = '0';
    else if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await this.fetch(url, {
        method: opts.method ?? 'GET',
        headers,
        body: opts.bytes
          ? new Blob([opts.bytes as Uint8Array<ArrayBuffer>])
          : opts.body === undefined
            ? undefined
            : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(opts.bytes ? 120_000 : (this.config.timeoutMs ?? 15_000)),
      });
    } catch {
      throw new WhatsAppApiError('Could not reach WhatsApp. Please try again in a moment.', {
        network: true,
      });
    }
    const text = await res.text();
    let json: unknown = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      // Non-JSON body (e.g. a proxy error page): fall through with the HTTP status.
    }
    const err = (json as GraphErrorBody).error;
    if (!res.ok || err) {
      throw new WhatsAppApiError(
        err?.error_user_msg || err?.message || `WhatsApp returned HTTP ${res.status}`,
        {
          httpStatus: res.status,
          code: err?.code,
          subcode: err?.error_subcode,
          fbtraceId: err?.fbtrace_id,
        },
      );
    }
    return json as T;
  }

  private requireAppCredentials(): { appId: string; appSecret: string } {
    const { appId, appSecret } = this.config;
    if (!appId || !appSecret) {
      throw new WhatsAppApiError('WhatsApp app credentials are not configured on the server.');
    }
    return { appId, appSecret };
  }

  async exchangeCode(code: string): Promise<{ accessToken: string; expiresAt: Date | null }> {
    const { appId, appSecret } = this.requireAppCredentials();
    const res = await this.request<{ access_token: string; expires_in?: number }>(
      'oauth/access_token',
      {
        query: { client_id: appId, client_secret: appSecret, code },
      },
    );
    return {
      accessToken: res.access_token,
      expiresAt: res.expires_in ? new Date(Date.now() + res.expires_in * 1000) : null,
    };
  }

  async inspectToken(accessToken: string): Promise<TokenInfo | null> {
    const { appId, appSecret } = this.config;
    if (!appId || !appSecret) return null;
    const res = await this.request<{
      data: { is_valid: boolean; expires_at?: number; scopes?: string[]; app_id?: string };
    }>('debug_token', { token: `${appId}|${appSecret}`, query: { input_token: accessToken } });
    const exp = res.data.expires_at ?? 0;
    return {
      valid: res.data.is_valid,
      expiresAt: exp > 0 ? new Date(exp * 1000) : null,
      scopes: res.data.scopes ?? [],
      ...(res.data.app_id ? { appId: String(res.data.app_id) } : {}),
    };
  }

  async getPhoneNumber(accessToken: string, phoneNumberId: string): Promise<PhoneNumberInfo> {
    const res = await this.request<{
      id: string;
      display_phone_number: string;
      verified_name?: string;
      quality_rating?: string;
      messaging_limit_tier?: string;
      platform_type?: string;
    }>(encodeURIComponent(phoneNumberId), {
      token: accessToken,
      query: {
        fields:
          'id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,platform_type',
      },
    });
    return {
      id: res.id,
      displayPhoneNumber: res.display_phone_number,
      verifiedName: res.verified_name ?? null,
      qualityRating: res.quality_rating ?? null,
      messagingLimitTier: res.messaging_limit_tier ?? null,
      isCloudApiRegistered: res.platform_type === undefined || res.platform_type === 'CLOUD_API',
    };
  }

  async wabaHasPhoneNumber(
    accessToken: string,
    wabaId: string,
    phoneNumberId: string,
  ): Promise<boolean | null> {
    try {
      const res = await this.request<{ data: { id: string }[] }>(
        `${encodeURIComponent(wabaId)}/phone_numbers`,
        {
          token: accessToken,
          query: { fields: 'id', limit: '100' },
        },
      );
      return res.data.some((p) => p.id === phoneNumberId);
    } catch (err) {
      if (err instanceof WhatsAppApiError && err.isUnsupportedForAccount) return null;
      throw err;
    }
  }

  async subscribeApp(accessToken: string, wabaId: string): Promise<void> {
    await this.request(`${encodeURIComponent(wabaId)}/subscribed_apps`, {
      token: accessToken,
      method: 'POST',
    });
  }

  async registerPhoneNumber(
    accessToken: string,
    phoneNumberId: string,
    pin: string,
  ): Promise<void> {
    await this.request(`${encodeURIComponent(phoneNumberId)}/register`, {
      token: accessToken,
      method: 'POST',
      body: { messaging_product: 'whatsapp', pin },
    });
  }

  async listTemplates(accessToken: string, wabaId: string): Promise<ProviderTemplate[]> {
    const out: ProviderTemplate[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_TEMPLATE_PAGES; page++) {
      const res = await this.request<{
        data: GraphTemplate[];
        paging?: { cursors?: { after?: string }; next?: string };
      }>(`${encodeURIComponent(wabaId)}/message_templates`, {
        token: accessToken,
        query: {
          fields: 'id,name,language,status,category,parameter_format,rejected_reason,components',
          limit: '100',
          ...(after ? { after } : {}),
        },
      });
      for (const t of res.data) {
        out.push({
          id: t.id,
          name: t.name,
          language: t.language,
          status: t.status,
          category: t.category,
          parameterFormat: t.parameter_format?.toUpperCase() === 'NAMED' ? 'named' : 'positional',
          components: t.components ?? [],
          rejectedReason:
            t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null,
        });
      }
      after = res.paging?.next ? res.paging.cursors?.after : undefined;
      if (!after) return out;
    }
    return out;
  }

  /** Sends a new template to Meta for review. Meta answers with its id and first status. */
  async createTemplate(
    accessToken: string,
    wabaId: string,
    input: CreateTemplateInput,
  ): Promise<{ id: string; status: string; category: string }> {
    const res = await this.request<{ id: string; status?: string; category?: string }>(
      `${encodeURIComponent(wabaId)}/message_templates`,
      {
        token: accessToken,
        method: 'POST',
        body: {
          name: input.name,
          language: input.language,
          category: input.category,
          parameter_format: 'positional',
          components: input.components,
        },
      },
    );
    return {
      id: res.id,
      status: res.status ?? 'PENDING',
      category: res.category ?? input.category,
    };
  }

  /** With both the id and the name, Meta deletes only this language version. */
  async deleteTemplate(
    accessToken: string,
    wabaId: string,
    template: { id: string; name: string },
  ): Promise<void> {
    await this.request(`${encodeURIComponent(wabaId)}/message_templates`, {
      token: accessToken,
      method: 'DELETE',
      query: { hsm_id: template.id, name: template.name },
    });
  }

  async getTemplateStatus(
    accessToken: string,
    templateId: string,
  ): Promise<ProviderTemplateStatus> {
    const res = await this.request<{ status: string; category: string; rejected_reason?: string }>(
      encodeURIComponent(templateId),
      { token: accessToken, query: { fields: 'status,category,rejected_reason' } },
    );
    return {
      status: res.status,
      category: res.category,
      rejectedReason:
        res.rejected_reason && res.rejected_reason !== 'NONE' ? res.rejected_reason : null,
    };
  }

  /**
   * Uploads a media header's sample with the Resumable Upload API (a session on the app, then
   * the bytes) and returns the handle Meta expects in `example.header_handle`.
   */
  async uploadTemplateMedia(
    accessToken: string,
    file: { bytes: Uint8Array; mimeType: string; fileName: string },
  ): Promise<string> {
    const { appId } = this.config;
    if (!appId) {
      throw new WhatsAppApiError(
        'Media headers need the WhatsApp app ID (WHATSAPP_APP_ID) configured on the server.',
      );
    }
    const session = await this.request<{ id: string }>(`${encodeURIComponent(appId)}/uploads`, {
      token: accessToken,
      method: 'POST',
      query: {
        file_name: file.fileName,
        file_length: String(file.bytes.byteLength),
        file_type: file.mimeType,
      },
    });
    // The session id ("upload:…?sig=…") is used as the path as is, signature included.
    const res = await this.request<{ h?: string }>(session.id, {
      token: accessToken,
      method: 'POST',
      bytes: file.bytes,
    });
    if (!res.h) throw new WhatsAppApiError('WhatsApp did not return a handle for the sample file.');
    return res.h;
  }

  /**
   * Meta's approximate daily cost per pricing category, pricing type and country. Costs are in
   * the account's currency, read separately so an account that does not report it still syncs.
   */
  async getPricingAnalytics(
    accessToken: string,
    wabaId: string,
    range: { start: Date; end: Date },
  ): Promise<PricingAnalytics> {
    const secs = (d: Date) => Math.floor(d.getTime() / 1000);
    const res = await this.request<{
      pricing_analytics?: {
        data?: {
          data_points?: {
            start?: number;
            end?: number;
            country?: string;
            pricing_type?: string;
            pricing_category?: string;
            volume?: number;
            cost?: number;
          }[];
        }[];
      };
    }>(encodeURIComponent(wabaId), {
      token: accessToken,
      query: {
        fields:
          `pricing_analytics.start(${secs(range.start)}).end(${secs(range.end)})` +
          '.granularity(DAILY).dimensions(PRICING_CATEGORY,PRICING_TYPE,COUNTRY)',
      },
    });
    const points: PricingDataPoint[] = [];
    for (const d of res.pricing_analytics?.data ?? []) {
      for (const p of d.data_points ?? []) {
        if (typeof p.start !== 'number' || !p.country || !p.pricing_category) continue;
        points.push({
          start: p.start,
          end: p.end ?? p.start + 86_400,
          country: p.country.toUpperCase(),
          pricingType: (p.pricing_type ?? 'regular').toLowerCase(),
          pricingCategory: p.pricing_category.toLowerCase(),
          volume: Number(p.volume) || 0,
          cost: Number(p.cost) || 0,
        });
      }
    }
    const currency = await this.request<{ currency?: string }>(encodeURIComponent(wabaId), {
      token: accessToken,
      query: { fields: 'currency' },
    })
      .then((r) => (r.currency ? r.currency.toUpperCase() : null))
      .catch(() => null);
    return { currency, points };
  }

  async sendTemplate(
    accessToken: string,
    input: SendTemplateInput,
  ): Promise<{ providerMessageId: string }> {
    const res = await this.request<{ messages?: { id: string }[] }>(
      `${encodeURIComponent(input.phoneNumberId)}/messages`,
      {
        token: accessToken,
        method: 'POST',
        body: {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: waDigits(input.to),
          type: 'template',
          template: {
            name: input.template.name,
            language: { code: input.template.language },
            components: buildMessageComponents(input),
          },
        },
      },
    );
    const id = res.messages?.[0]?.id;
    if (!id) throw new WhatsAppApiError('WhatsApp did not return a message id.');
    return { providerMessageId: id };
  }

  async sendText(
    accessToken: string,
    input: SendTextInput,
  ): Promise<{ providerMessageId: string }> {
    const res = await this.request<{ messages?: { id: string }[] }>(
      `${encodeURIComponent(input.phoneNumberId)}/messages`,
      {
        token: accessToken,
        method: 'POST',
        body: {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: waDigits(input.to),
          type: 'text',
          text: { body: input.body, preview_url: false },
        },
      },
    );
    const id = res.messages?.[0]?.id;
    if (!id) throw new WhatsAppApiError('WhatsApp did not return a message id.');
    return { providerMessageId: id };
  }
}
