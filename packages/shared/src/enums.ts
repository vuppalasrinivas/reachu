export const MEMBER_ROLES = ['owner', 'admin', 'member'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/** Higher number = more privileges. */
export const ROLE_RANK: Record<MemberRole, number> = { member: 1, admin: 2, owner: 3 };

export const BUSINESS_CATEGORIES = [
  'retail',
  'education',
  'real_estate',
  'services',
  'healthcare',
  'food',
  'other',
] as const;
export type BusinessCategory = (typeof BUSINESS_CATEGORIES)[number];

export const BUSINESS_CATEGORY_LABELS: Record<BusinessCategory, string> = {
  retail: 'Shop / Retail',
  education: 'Coaching / Education',
  real_estate: 'Real estate',
  services: 'Local services',
  healthcare: 'Clinic / Healthcare',
  food: 'Restaurant / Food',
  other: 'Other',
};

export const CONSENT_STATUSES = ['unknown', 'opted_in', 'opted_out'] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export const CONSENT_STATUS_LABELS: Record<ConsentStatus, string> = {
  opted_in: 'Opted in',
  unknown: 'No consent recorded',
  opted_out: 'Opted out',
};

/** Kinds of business-initiated message a contact can agree to, matching WhatsApp template categories. */
export const CONSENT_CATEGORIES = ['marketing', 'utility'] as const;
export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];

export const CONSENT_CATEGORY_LABELS: Record<ConsentCategory, string> = {
  marketing: 'Marketing',
  utility: 'Utility',
};

export const CONSENT_CATEGORY_HINTS: Record<ConsentCategory, string> = {
  marketing: 'Offers, promotions, new products and announcements',
  utility: 'Updates about something they asked for: orders, bookings, reminders, fees',
};

/** How a contact gave (or withdrew) consent. Stored on every consent record. */
export const CONSENT_SOURCES = [
  'in_store',
  'website_form',
  'whatsapp_message',
  'phone_call',
  'paper_form',
  'event',
  'existing_customer',
  'customer_request',
  'other',
] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export const CONSENT_SOURCE_LABELS: Record<ConsentSource, string> = {
  in_store: 'Agreed in person at the shop / centre',
  website_form: 'Signed up on a website or online form',
  whatsapp_message: 'Messaged us on WhatsApp asking for updates',
  phone_call: 'Agreed on a phone call',
  paper_form: 'Ticked a box on a paper form / register',
  event: 'Signed up at an event',
  existing_customer: 'Existing customer who asked for updates',
  customer_request: 'Customer asked us (e.g. to stop messages)',
  other: 'Other',
};

export const CONTACT_SOURCES = ['manual', 'import', 'api', 'inbound'] as const;
export type ContactSource = (typeof CONTACT_SOURCES)[number];

export const SUPPRESSION_REASONS = [
  'opt_out_keyword',
  'manual',
  'complaint',
  'invalid_number',
] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

/** What an imported column can be mapped to. `attribute` keeps it as a custom field. */
export const IMPORT_FIELDS = [
  'phone',
  'firstName',
  'lastName',
  'email',
  'attribute',
  'ignore',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const DUPLICATE_POLICIES = ['skip', 'update'] as const;
export type DuplicatePolicy = (typeof DUPLICATE_POLICIES)[number];

export const IMPORT_STATUSES = ['uploaded', 'queued', 'processing', 'completed', 'failed'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** Upload limits, enforced by the API and shown in the UI. */
export const IMPORT_LIMITS = {
  maxFileBytes: 5 * 1024 * 1024,
  maxRows: 50_000,
  maxColumns: 50,
} as const;

// ─── WhatsApp (Phase 3) ──────────────────────────────────────────────────────

export const WA_ACCOUNT_STATUSES = ['connected', 'token_expired', 'error', 'disconnected'] as const;
export type WaAccountStatus = (typeof WA_ACCOUNT_STATUSES)[number];
export const WA_ACCOUNT_STATUS_LABELS: Record<WaAccountStatus, string> = {
  connected: 'Connected',
  token_expired: 'Reconnect needed',
  error: 'Needs attention',
  disconnected: 'Disconnected',
};

export const TEMPLATE_CATEGORIES = ['marketing', 'utility', 'authentication'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];
export const TEMPLATE_CATEGORY_LABELS: Record<TemplateCategory, string> = {
  marketing: 'Marketing',
  utility: 'Utility',
  authentication: 'Authentication',
};

/**
 * The consent a template's messages need. Authentication templates are never sent as
 * campaigns; should one be checked, it is held to the utility consent.
 */
export function consentCategoryFor(template: TemplateCategory): ConsentCategory {
  return template === 'marketing' ? 'marketing' : 'utility';
}

export const TEMPLATE_STATUSES = [
  'approved',
  'pending',
  'rejected',
  'paused',
  'disabled',
  'deleted',
] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];
export const TEMPLATE_STATUS_LABELS: Record<TemplateStatus, string> = {
  approved: 'Approved',
  pending: 'In review',
  rejected: 'Rejected',
  paused: 'Paused',
  disabled: 'Disabled',
  deleted: 'Deleted in Meta',
};

const PROVIDER_TEMPLATE_STATUS: Record<string, TemplateStatus> = {
  APPROVED: 'approved',
  PENDING: 'pending',
  IN_APPEAL: 'pending',
  REJECTED: 'rejected',
  PAUSED: 'paused',
  LIMIT_EXCEEDED: 'paused',
  DISABLED: 'disabled',
  PENDING_DELETION: 'deleted',
  DELETED: 'deleted',
  ARCHIVED: 'deleted',
};

/** Maps Meta's template status (e.g. IN_APPEAL). Unknown statuses are treated as not sendable. */
export function templateStatusFromProvider(raw: string): TemplateStatus {
  return PROVIDER_TEMPLATE_STATUS[raw.toUpperCase()] ?? 'disabled';
}

/** Maps Meta's template category. Unknown categories get marketing's stricter consent rules. */
export function templateCategoryFromProvider(raw: string): TemplateCategory {
  const c = raw.toLowerCase();
  return (TEMPLATE_CATEGORIES as readonly string[]).includes(c)
    ? (c as TemplateCategory)
    : 'marketing';
}

/** Provider for new direct connections, chosen by the server (WHATSAPP_PROVIDER). */
export const WHATSAPP_PROVIDERS = ['mock', 'meta'] as const;
export type WhatsAppProviderKind = (typeof WHATSAPP_PROVIDERS)[number];

/** How a connected number talks to WhatsApp: Meta Cloud API directly, simulated, or through Wati. */
export const WA_ACCOUNT_PROVIDERS = ['meta', 'mock', 'wati'] as const;
export type WaAccountProvider = (typeof WA_ACCOUNT_PROVIDERS)[number];

// ─── Campaigns (Phase 4) ─────────────────────────────────────────────────────

export const CAMPAIGN_STATUSES = [
  'draft',
  'scheduled',
  'queued',
  'sending',
  'paused',
  'completed',
  'cancelled',
  'failed',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  queued: 'Starting',
  sending: 'Sending',
  paused: 'Paused',
  completed: 'Completed',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

/**
 * `submitted` means WhatsApp accepted the message; delivery and read receipts arrive with
 * webhooks (Phase 5).
 */
export const RECIPIENT_STATUSES = [
  'queued',
  'submitting',
  'submitted',
  'failed',
  'skipped',
  'cancelled',
] as const;
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number];
export const RECIPIENT_STATUS_LABELS: Record<RecipientStatus, string> = {
  queued: 'Waiting',
  submitting: 'Sending',
  submitted: 'Accepted by WhatsApp',
  failed: 'Failed',
  skipped: 'Not sent',
  cancelled: 'Cancelled',
};

/**
 * Delivery state reported by WhatsApp after a message is accepted. Each later state outranks
 * the earlier ones (see MESSAGE_STATUS_RANK), so late or repeated webhooks never move it back.
 */
export const MESSAGE_STATUSES = ['submitted', 'sent', 'failed', 'delivered', 'read'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
export const MESSAGE_STATUS_LABELS: Record<MessageStatus, string> = {
  submitted: 'Accepted by WhatsApp',
  sent: 'Sent',
  failed: 'Not delivered',
  delivered: 'Delivered',
  read: 'Read',
};
/** failed outranks sent but not delivered: a phone can still receive a message Meta first reported as failed. */
export const MESSAGE_STATUS_RANK: Record<MessageStatus, number> = {
  submitted: 1,
  sent: 2,
  failed: 3,
  delivered: 4,
  read: 5,
};

/** Why a contact in the audience is not messaged. Checked at dispatch and again just before sending. */
export const SKIP_REASONS = ['suppressed', 'opted_out', 'no_consent'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
export const SKIP_REASON_LABELS: Record<SkipReason, string> = {
  suppressed: 'On the opt-out list',
  opted_out: 'Opted out',
  no_consent: 'No recorded opt-in',
};

/** Contact details a template variable can be filled from. */
export const CONTACT_VARIABLE_FIELDS = [
  'first_name',
  'last_name',
  'full_name',
  'phone',
  'email',
  'attribute',
] as const;
export type ContactVariableField = (typeof CONTACT_VARIABLE_FIELDS)[number];
export const CONTACT_VARIABLE_FIELD_LABELS: Record<ContactVariableField, string> = {
  first_name: 'First name',
  last_name: 'Last name',
  full_name: 'Full name',
  phone: 'Phone number',
  email: 'Email',
  attribute: 'Custom field',
};
