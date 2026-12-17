import type { TemplateComponent, WaAccountProvider } from '@wa/shared';

export interface PhoneNumberInfo {
  id: string;
  displayPhoneNumber: string;
  verifiedName: string | null;
  qualityRating: string | null;
  messagingLimitTier: string | null;
  /** Registered for the Cloud API (as opposed to not registered / on-premises). */
  isCloudApiRegistered: boolean;
}

export interface TokenInfo {
  valid: boolean;
  /** NULL = does not expire. */
  expiresAt: Date | null;
  scopes: string[];
  /** The Meta app the token was issued for, when the provider reports it. */
  appId?: string;
}

export interface ProviderTemplate {
  id: string;
  name: string;
  language: string;
  /** Raw Meta values, e.g. APPROVED / MARKETING. */
  status: string;
  category: string;
  parameterFormat: 'positional' | 'named';
  components: TemplateComponent[];
  rejectedReason: string | null;
}

export interface SendTemplateInput {
  /** Meta phone number id (Wati sends from the workspace's default channel). */
  phoneNumberId: string;
  /** Recipient in E.164, e.g. +919876543210. */
  to: string;
  template: {
    name: string;
    language: string;
    parameterFormat: 'positional' | 'named';
    components: TemplateComponent[];
  };
  /** Values keyed like `body.1` / `button.0.1` (see `resolveVariables`). */
  values: Record<string, string>;
  /** Public https link for an image, video or document header. */
  headerMediaUrl?: string | null;
  /** Our reference for this message (the campaign recipient id). */
  reference: string;
  /** Campaign label, for providers that group sends (Wati broadcast name). */
  broadcastName: string;
}

export interface SendTextInput {
  phoneNumberId: string;
  /** Recipient in E.164, e.g. +919876543210. */
  to: string;
  /** Up to 4,096 characters. */
  body: string;
}

/** A new template to send to Meta for review (components in Meta's format). */
export interface CreateTemplateInput {
  name: string;
  language: string;
  category: 'MARKETING' | 'UTILITY';
  components: TemplateComponent[];
}

/** A template's review state, as Meta reports it (raw values, e.g. PENDING / UTILITY). */
export interface ProviderTemplateStatus {
  status: string;
  category: string;
  rejectedReason: string | null;
}

/** One row of Meta's pricing analytics (approximate; not an invoice). */
export interface PricingDataPoint {
  /** Unix seconds. */
  start: number;
  end: number;
  /** ISO alpha-2 recipient country. */
  country: string;
  /** Lower-cased, e.g. regular, free_entry_point. */
  pricingType: string;
  /** Lower-cased, e.g. marketing, utility, authentication_international. */
  pricingCategory: string;
  volume: number;
  /** In the account's billing currency. */
  cost: number;
}

export interface PricingAnalytics {
  /** The account's billing currency; NULL when Meta did not say. */
  currency: string | null;
  points: PricingDataPoint[];
}

/**
 * Everything the platform needs from WhatsApp. `MetaCloudProvider` talks to the Graph API,
 * `WatiProvider` to a Wati workspace, and `MockWhatsAppProvider` simulates WhatsApp for demos.
 * Embedded Signup methods (exchangeCode, subscribeApp, registerPhoneNumber) are Meta-only.
 */
export interface WhatsAppProvider {
  readonly kind: WaAccountProvider;
  /** Embedded Signup: exchange the popup's short-lived code for a business token. */
  exchangeCode(code: string): Promise<{ accessToken: string; expiresAt: Date | null }>;
  /** NULL when token inspection is not available (no app credentials configured). */
  inspectToken(accessToken: string): Promise<TokenInfo | null>;
  getPhoneNumber(accessToken: string, phoneNumberId: string): Promise<PhoneNumberInfo>;
  /**
   * Whether the phone number belongs to the WhatsApp Business Account; NULL when the provider
   * cannot list the account's numbers (Meta does not offer it for some accounts).
   */
  wabaHasPhoneNumber(
    accessToken: string,
    wabaId: string,
    phoneNumberId: string,
  ): Promise<boolean | null>;
  /** Subscribes this app to the WABA's webhooks. */
  subscribeApp(accessToken: string, wabaId: string): Promise<void>;
  registerPhoneNumber(accessToken: string, phoneNumberId: string, pin: string): Promise<void>;
  listTemplates(accessToken: string, wabaId: string): Promise<ProviderTemplate[]>;
  /** Sends one template message. Resolves once WhatsApp has accepted it (not delivered). */
  sendTemplate(
    accessToken: string,
    input: SendTemplateInput,
  ): Promise<{ providerMessageId: string }>;
  /**
   * Sends free text: only allowed within 24 hours of the customer's last message (WhatsApp's
   * customer service window). Meta and the simulator only. Resolves once WhatsApp accepted it.
   */
  sendText?(accessToken: string, input: SendTextInput): Promise<{ providerMessageId: string }>;
  /**
   * Creating templates through the API: Meta and the simulator only (Wati templates are made in
   * Wati). `uploadTemplateMedia` returns the handle a media header's sample goes in.
   */
  createTemplate?(
    accessToken: string,
    wabaId: string,
    input: CreateTemplateInput,
  ): Promise<{ id: string; status: string; category: string }>;
  getTemplateStatus?(accessToken: string, templateId: string): Promise<ProviderTemplateStatus>;
  /** Deletes one language version of a template (Meta and the simulator only). */
  deleteTemplate?(
    accessToken: string,
    wabaId: string,
    template: { id: string; name: string },
  ): Promise<void>;
  uploadTemplateMedia?(
    accessToken: string,
    file: { bytes: Uint8Array; mimeType: string; fileName: string },
  ): Promise<string>;
  /** Meta's daily cost figures for the account; absent when the provider has none. */
  getPricingAnalytics?(
    accessToken: string,
    wabaId: string,
    range: { start: Date; end: Date },
  ): Promise<PricingAnalytics>;
}
