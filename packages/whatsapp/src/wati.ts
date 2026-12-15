import {
  extractVariables,
  formatPhone,
  type TemplateButton,
  type TemplateComponent,
} from '@wa/shared';
import { waDigits } from './components';
import { WhatsAppApiError } from './errors';
import type {
  PhoneNumberInfo,
  ProviderTemplate,
  SendTemplateInput,
  TokenInfo,
  WhatsAppProvider,
} from './provider';

export interface WatiProviderConfig {
  /** API host only, e.g. https://live-mt-server.wati.io (no workspace id, no /api). */
  host: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface WatiChannel {
  id?: string;
  name?: string;
  channel?: string;
  account_name?: string;
  phone_number?: string;
  is_sandbox?: boolean;
  connection_status?: string;
  health_status?: string;
}

interface WatiTemplate {
  id: string;
  name: string;
  category?: string;
  status?: string;
  language_option?: { key?: string; value?: string; text?: string };
  body?: string;
  hsm?: string;
  header?: { type?: string; text?: string } | null;
  footer?: string | null;
  buttons?: { type?: string; parameter?: { text?: string; url?: string; phone_number?: string } }[];
}

const PAGE_SIZE = 100;
const MAX_PAGES = 50;
const MEDIA = new Set(['IMAGE', 'VIDEO', 'DOCUMENT', 'LOCATION']);

/** Only Wati's own hosts may receive the API key. */
export function assertWatiHost(host: string): string {
  const url = new URL(host);
  const ok =
    url.protocol === 'https:' && (url.hostname === 'wati.io' || url.hostname.endsWith('.wati.io'));
  if (!ok || url.pathname !== '/' || url.port || url.username)
    throw new Error(`Not a Wati API host: ${url.origin}`);
  return url.origin;
}

/**
 * WhatsApp through a Wati workspace (Wati API V3: `{host}/api/ext/v3/...`, Bearer API key).
 * The key belongs to one workspace; the workspace's default WhatsApp channel is used.
 * Templates are converted to Meta's component shape so the rest of the platform is unchanged.
 */
export class WatiProvider implements WhatsAppProvider {
  readonly kind = 'wati' as const;
  private readonly host: string;
  private readonly fetch: typeof fetch;

  constructor(private readonly config: WatiProviderConfig) {
    this.host = assertWatiHost(config.host);
    this.fetch = config.fetch ?? fetch;
  }

  private get<T>(path: string, token: string, query: Record<string, string>): Promise<T> {
    return this.request<T>('GET', path, token, { query });
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    token: string,
    opts: { query?: Record<string, string>; body?: unknown },
  ): Promise<T> {
    const url = new URL(`${this.host}/api/ext/v3/${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetch(url, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 15_000),
      });
    } catch {
      throw new WhatsAppApiError('Could not reach Wati. Please try again in a moment.', {
        network: true,
      });
    }
    // 401/403 bodies may be empty or plain text, so check the status before parsing.
    const text = await res.text();
    if (res.status === 401) {
      throw new WhatsAppApiError(
        'Wati did not accept this API key. Copy a current key from Wati → Developers.',
        {
          httpStatus: 401,
          tokenInvalid: true,
        },
      );
    }
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = undefined;
    }
    if (!res.ok) {
      const msg = (body as { message?: string } | undefined)?.message;
      const fallback =
        res.status === 403
          ? 'This Wati API key is not allowed to do this. Check its permissions in Wati → Developers.'
          : res.status === 429
            ? 'Wati is rate limiting requests. Try again shortly.'
            : `Wati returned HTTP ${res.status}`;
      throw new WhatsAppApiError(msg || fallback, { httpStatus: res.status });
    }
    if (body === undefined)
      throw new WhatsAppApiError('Wati returned an unexpected response.', {
        httpStatus: res.status,
      });
    return body as T;
  }

  exchangeCode(): Promise<{ accessToken: string; expiresAt: Date | null }> {
    return Promise.reject(
      new WhatsAppApiError('Embedded Signup is not available for Wati accounts.'),
    );
  }

  /** Wati keys have no inspection endpoint; validity is checked by calling the API. */
  async inspectToken(): Promise<TokenInfo | null> {
    return null;
  }

  /** The workspace's default WhatsApp channel. `phoneNumberId` is ignored (one account per workspace). */
  async getPhoneNumber(accessToken: string): Promise<PhoneNumberInfo> {
    const res = await this.get<{ channels?: WatiChannel[] }>('channels', accessToken, {
      page_number: '1',
      page_size: '1',
    });
    const channels = res.channels ?? [];
    const ch = channels.find((c) => (c.channel ?? '').toLowerCase() === 'whatsapp') ?? channels[0];
    if (!ch)
      throw new WhatsAppApiError('This Wati workspace has no WhatsApp channel connected yet.');
    const digits = ch.phone_number?.replace(/\D/g, '');
    const name = ch.account_name ?? ch.name ?? null;
    // Wati's sandbox channel is already called "Wati Sandbox"; only add the hint when missing.
    const sandboxHint = ch.is_sandbox && !/sandbox/i.test(name ?? '') ? '(Wati sandbox)' : null;
    return {
      id: ch.id ?? '',
      displayPhoneNumber: digits ? formatPhone(`+${digits}`) : (ch.name ?? 'Wati workspace'),
      verifiedName: [name, sandboxHint].filter(Boolean).join(' ') || null,
      qualityRating: null,
      messagingLimitTier: null,
      isCloudApiRegistered: true,
    };
  }

  async wabaHasPhoneNumber(): Promise<boolean> {
    return true;
  }

  subscribeApp(): Promise<void> {
    return Promise.reject(new WhatsAppApiError('Not available for Wati accounts.'));
  }

  registerPhoneNumber(): Promise<void> {
    return Promise.reject(new WhatsAppApiError('Not available for Wati accounts.'));
  }

  async listTemplates(accessToken: string): Promise<ProviderTemplate[]> {
    const out: ProviderTemplate[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await this.get<{ templates?: WatiTemplate[]; total?: number }>(
        'messageTemplates',
        accessToken,
        {
          page_number: String(page),
          page_size: String(PAGE_SIZE),
        },
      );
      const batch = res.templates ?? [];
      out.push(...batch.map(toProviderTemplate));
      if (batch.length < PAGE_SIZE || (res.total !== undefined && out.length >= res.total)) break;
    }
    return out;
  }

  /**
   * Wati V3 `messageTemplates/send` with one recipient. Parameters bind by placeholder name
   * ({{1}} → "1"); only body variables are supported (campaign validation enforces this).
   * Wati returns no WhatsApp message id, so our reference is echoed as `local_message_id`
   * and stored as `wati-<reference>`. HTTP 200 can still report a failure.
   */
  async sendTemplate(
    accessToken: string,
    input: SendTemplateInput,
  ): Promise<{ providerMessageId: string }> {
    const params = extractVariables(input.template.components)
      .filter((v) => v.component === 'body')
      .map((v) => {
        const value = input.values[v.key];
        if (!value) throw new WhatsAppApiError(`No value for template variable ${v.key}.`);
        return { name: v.name, value };
      });
    const res = await this.request<{
      success?: boolean;
      error?: string | null;
      recipients?: { errors?: string[] }[] | null;
    }>('POST', 'messageTemplates/send', accessToken, {
      body: {
        template_name: input.template.name,
        broadcast_name: input.broadcastName.slice(0, 100),
        recipients: [
          {
            phone_number: waDigits(input.to),
            local_message_id: input.reference,
            ...(params.length ? { custom_params: params } : {}),
          },
        ],
      },
    });
    const errors = res.recipients?.[0]?.errors ?? [];
    if (res.success !== true || errors.length) {
      throw new WhatsAppApiError(
        errors.join('; ') || res.error || 'Wati did not accept the message.',
        { httpStatus: 200 },
      );
    }
    return { providerMessageId: `wati-${input.reference}` };
  }
}

function buttonType(b: NonNullable<WatiTemplate['buttons']>[number]): string {
  const raw = (b.type ?? '').toUpperCase().replace(/[\s-]+/g, '_');
  if (b.parameter?.url || raw.includes('URL')) return 'URL';
  if (b.parameter?.phone_number || raw.includes('PHONE') || raw.includes('CALL'))
    return 'PHONE_NUMBER';
  if (raw.includes('COPY')) return 'COPY_CODE';
  return 'QUICK_REPLY';
}

export function toProviderTemplate(t: WatiTemplate): ProviderTemplate {
  const components: TemplateComponent[] = [];
  const headerType = (t.header?.type ?? '').toUpperCase();
  if (t.header && (headerType || t.header.text)) {
    components.push(
      MEDIA.has(headerType)
        ? { type: 'HEADER', format: headerType }
        : { type: 'HEADER', format: 'TEXT', text: t.header.text ?? '' },
    );
  }
  components.push({ type: 'BODY', text: t.body ?? t.hsm ?? '' });
  if (t.footer) components.push({ type: 'FOOTER', text: t.footer });
  const buttons: TemplateButton[] = (t.buttons ?? []).map((b) => ({
    type: buttonType(b),
    text: b.parameter?.text ?? '',
    ...(b.parameter?.url ? { url: b.parameter.url } : {}),
    ...(b.parameter?.phone_number ? { phone_number: b.parameter.phone_number } : {}),
  }));
  if (buttons.length) components.push({ type: 'BUTTONS', buttons });

  const text = components.map((c) => c.text ?? '').join(' ');
  const names = [...text.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map((m) => m[1]!);
  return {
    id: t.id,
    name: t.name,
    language: t.language_option?.value || 'en',
    status: t.status ?? 'UNKNOWN',
    category: t.category ?? 'MARKETING',
    parameterFormat:
      names.length > 0 && names.some((n) => !/^\d+$/.test(n)) ? 'named' : 'positional',
    components,
    rejectedReason: null,
  };
}
