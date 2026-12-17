import { randomUUID } from 'node:crypto';
import { buildMessageComponents } from './components';
import { WhatsAppApiError } from './errors';
import type {
  CreateTemplateInput,
  PhoneNumberInfo,
  ProviderTemplate,
  ProviderTemplateStatus,
  SendTemplateInput,
  SendTextInput,
  TokenInfo,
  WhatsAppProvider,
} from './provider';

/** In demo mode, a WABA id ending in 0000 has no phone numbers (to try the mismatch error). */
export const MOCK_EMPTY_WABA_SUFFIX = '0000';
/** A WABA id ending in 9999 can't list its numbers, like Meta's developer test account. */
export const MOCK_UNLISTED_WABA_SUFFIX = '9999';
/** Ids of templates created in demo mode; a name containing "reject" comes back rejected. */
const MOCK_CREATED_PREFIX = 'mock-tpl-';

/** In demo mode, sends to a number ending in 0000 fail like an undeliverable number (131026). */
export const MOCK_UNDELIVERABLE_SUFFIX = '0000';

const expiredError = () =>
  new WhatsAppApiError('Error validating access token: Session has expired.', {
    httpStatus: 401,
    code: 190,
  });

/** Tokens containing "expired" behave like an expired Meta token. */
function check(token: string): void {
  if (token.includes('expired')) throw expiredError();
}

/**
 * Simulated WhatsApp for local development and demos (WHATSAPP_PROVIDER=mock).
 * Nothing leaves the server. Accounts created with it are flagged `isSimulated`, and the
 * web app labels everything that comes from it. Refused in production by env validation.
 */
export class MockWhatsAppProvider implements WhatsAppProvider {
  readonly kind = 'mock' as const;

  async exchangeCode(code: string): Promise<{ accessToken: string; expiresAt: Date | null }> {
    return { accessToken: `mock-token-${code}`, expiresAt: null };
  }

  async inspectToken(accessToken: string): Promise<TokenInfo | null> {
    return {
      valid: !accessToken.includes('expired'),
      expiresAt: null,
      scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
    };
  }

  async getPhoneNumber(accessToken: string, phoneNumberId: string): Promise<PhoneNumberInfo> {
    check(accessToken);
    return {
      id: phoneNumberId,
      displayPhoneNumber: `+91 90000 ${phoneNumberId.slice(-5).padStart(5, '0')}`,
      verifiedName: 'Demo Business',
      qualityRating: 'GREEN',
      messagingLimitTier: 'TIER_1K',
      isCloudApiRegistered: true,
    };
  }

  async wabaHasPhoneNumber(accessToken: string, wabaId: string): Promise<boolean | null> {
    check(accessToken);
    if (wabaId.endsWith(MOCK_UNLISTED_WABA_SUFFIX)) return null;
    return !wabaId.endsWith(MOCK_EMPTY_WABA_SUFFIX);
  }

  async subscribeApp(accessToken: string): Promise<void> {
    check(accessToken);
  }

  async registerPhoneNumber(accessToken: string): Promise<void> {
    check(accessToken);
  }

  async listTemplates(accessToken: string, wabaId: string): Promise<ProviderTemplate[]> {
    check(accessToken);
    return MOCK_TEMPLATES.map((t) => ({ ...t, id: `${wabaId}-${t.id}` }));
  }

  /** Accepts the template for "review"; the next sync approves it (or rejects it, see above). */
  async createTemplate(
    accessToken: string,
    _wabaId: string,
    input: CreateTemplateInput,
  ): Promise<{ id: string; status: string; category: string }> {
    check(accessToken);
    const outcome = input.name.includes('reject') ? 'REJECTED' : 'APPROVED';
    // The simulator keeps no state, so the outcome travels in the id.
    return {
      id: `${MOCK_CREATED_PREFIX}${outcome}-${input.category}-${randomUUID()}`,
      status: 'PENDING',
      category: input.category,
    };
  }

  async getTemplateStatus(
    accessToken: string,
    templateId: string,
  ): Promise<ProviderTemplateStatus> {
    check(accessToken);
    const [outcome, category] = templateId.slice(MOCK_CREATED_PREFIX.length).split('-');
    if (!templateId.startsWith(MOCK_CREATED_PREFIX) || !outcome || !category) {
      throw new WhatsAppApiError('Unsupported get request (simulated).', {
        httpStatus: 400,
        code: 100,
      });
    }
    return {
      status: outcome,
      category,
      rejectedReason: outcome === 'REJECTED' ? 'INVALID_FORMAT' : null,
    };
  }

  async deleteTemplate(accessToken: string): Promise<void> {
    check(accessToken);
  }

  async uploadTemplateMedia(accessToken: string): Promise<string> {
    check(accessToken);
    return `mock-handle-${randomUUID()}`;
  }

  async sendText(
    accessToken: string,
    input: SendTextInput,
  ): Promise<{ providerMessageId: string }> {
    check(accessToken);
    if (input.to.endsWith(MOCK_UNDELIVERABLE_SUFFIX)) {
      throw new WhatsAppApiError('Message undeliverable (simulated).', {
        httpStatus: 400,
        code: 131026,
      });
    }
    return { providerMessageId: `mock_${randomUUID()}` };
  }

  /** Builds the real request components (so missing values fail as they would), sends nothing. */
  async sendTemplate(
    accessToken: string,
    input: SendTemplateInput,
  ): Promise<{ providerMessageId: string }> {
    check(accessToken);
    buildMessageComponents(input);
    if (input.to.endsWith(MOCK_UNDELIVERABLE_SUFFIX)) {
      throw new WhatsAppApiError('Message undeliverable (simulated).', {
        httpStatus: 400,
        code: 131026,
      });
    }
    return { providerMessageId: `mock_${randomUUID()}` };
  }
}

const MOCK_TEMPLATES: ProviderTemplate[] = [
  {
    id: 'm1',
    name: 'festival_offer',
    language: 'en',
    status: 'APPROVED',
    category: 'MARKETING',
    parameterFormat: 'positional',
    rejectedReason: null,
    components: [
      {
        type: 'HEADER',
        format: 'TEXT',
        text: 'Festival offer for {{1}}',
        example: { header_text: ['Asha'] },
      },
      {
        type: 'BODY',
        text: 'Hi {{1}}, celebrate with {{2}} off on everything at {{3}} this week. Show this message at the counter.',
        example: { body_text: [['Asha', '20%', 'Sharma General Store']] },
      },
      { type: 'FOOTER', text: 'Reply STOP to stop offers' },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'Stop promotions' },
          {
            type: 'URL',
            text: 'View offers',
            url: 'https://example.com/offers/{{1}}',
            example: ['https://example.com/offers/diwali'],
          },
        ],
      },
    ],
  },
  {
    id: 'm2',
    name: 'order_ready',
    language: 'en',
    status: 'APPROVED',
    category: 'UTILITY',
    parameterFormat: 'named',
    rejectedReason: null,
    components: [
      {
        type: 'BODY',
        text: 'Dear {{customer_name}}, your order {{order_id}} is ready for pickup. Store hours: 10am to 9pm.',
        example: {
          body_text_named_params: [
            { param_name: 'customer_name', example: 'Ravi' },
            { param_name: 'order_id', example: 'SG-1042' },
          ],
        },
      },
      {
        type: 'BUTTONS',
        buttons: [{ type: 'PHONE_NUMBER', text: 'Call store', phone_number: '+919876543210' }],
      },
    ],
  },
  {
    id: 'm3',
    name: 'new_batch_admissions',
    language: 'en',
    status: 'APPROVED',
    category: 'MARKETING',
    parameterFormat: 'positional',
    rejectedReason: null,
    components: [
      { type: 'HEADER', format: 'IMAGE' },
      {
        type: 'BODY',
        text: 'Hello {{1}}! Admissions are open for our new {{2}} batch starting next Monday. Limited seats.',
        example: { body_text: [['Priya', 'NEET 2027']] },
      },
      { type: 'FOOTER', text: 'Reply STOP to unsubscribe' },
    ],
  },
  {
    id: 'm4',
    name: 'festive_greeting',
    language: 'hi',
    status: 'PENDING',
    category: 'MARKETING',
    parameterFormat: 'positional',
    rejectedReason: null,
    components: [
      {
        type: 'BODY',
        text: 'नमस्ते {{1}}, आपको और आपके परिवार को त्योहार की हार्दिक शुभकामनाएँ!',
        example: { body_text: [['सुनीता']] },
      },
    ],
  },
  {
    id: 'm5',
    name: 'flash_sale_today',
    language: 'en',
    status: 'REJECTED',
    category: 'MARKETING',
    parameterFormat: 'positional',
    rejectedReason: 'INVALID_FORMAT',
    components: [{ type: 'BODY', text: 'FLASH SALE!!! {{1}}' }],
  },
  {
    id: 'm6',
    name: 'appointment_reminder',
    language: 'en',
    status: 'PAUSED',
    category: 'UTILITY',
    parameterFormat: 'positional',
    rejectedReason: null,
    components: [
      {
        type: 'BODY',
        text: 'Reminder: your appointment is on {{1}} at {{2}}.',
        example: { body_text: [['12 Jan', '4:30 pm']] },
      },
    ],
  },
];
