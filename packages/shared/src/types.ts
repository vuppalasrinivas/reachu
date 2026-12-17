import type {
  BusinessCategory,
  CampaignStatus,
  ConsentCategory,
  ConsentStatus,
  ContactSource,
  ImportField,
  ImportStatus,
  MemberRole,
  MessageStatus,
  RecipientStatus,
  SkipReason,
  SuppressionReason,
  TemplateCategory,
  TemplateStatus,
  WaAccountProvider,
  WaAccountStatus,
  WhatsAppProviderKind,
} from './enums';
import type { CampaignAudience, VariableMapping } from './schemas/campaigns';
import type { TemplateComponent } from './templates';

export interface UserDto {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  emailVerified: boolean;
}

export interface BusinessDto {
  id: string;
  name: string;
  slug: string;
  category: BusinessCategory;
  phone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  countryCode: string;
  timezone: string;
  gstin: string | null;
  createdAt: string;
}

export interface AuthSessionDto {
  user: UserDto;
  business: BusinessDto;
  role: MemberRole;
  /** Listed in PLATFORM_ADMIN_EMAILS: may open the server & AWS page. Set by /auth/me. */
  platformAdmin?: boolean;
}

export interface BusinessMemberDto {
  id: string;
  role: MemberRole;
  joinedAt: string;
  user: Pick<UserDto, 'id' | 'email' | 'fullName'>;
}

/** An invitation that has not been accepted yet. */
export interface TeamInviteDto {
  id: string;
  email: string;
  role: MemberRole;
  invitedBy: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface TeamDto {
  members: BusinessMemberDto[];
  invites: TeamInviteDto[];
}

/** What the accept page shows before the person signs up. */
export interface InvitePreviewDto {
  businessName: string;
  email: string;
  role: MemberRole;
  inviterName: string | null;
}

export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string;
  fieldErrors?: Record<string, string[]>;
  requestId?: string;
}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number };
}

export interface ContactGroupRefDto {
  id: string;
  name: string;
}

export interface ContactDto {
  id: string;
  phone: string;
  countryCode: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  attributes: Record<string, string>;
  /** Consent per message category. */
  consent: Record<ConsentCategory, { status: ConsentStatus; updatedAt: string | null }>;
  source: ContactSource;
  groups: ContactGroupRefDto[];
  createdAt: string;
  updatedAt: string;
}

export interface ContactConsentDto {
  id: string;
  status: ConsentStatus;
  categories: ConsentCategory[];
  source: string;
  proof: string | null;
  recordedAt: string;
  recordedBy: { id: string; fullName: string } | null;
}

export interface ContactDetailDto extends ContactDto {
  consents: ContactConsentDto[];
  suppressed: boolean;
}

export interface ContactGroupDto {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  createdAt: string;
}

export interface SuppressionEntryDto {
  id: string;
  phone: string;
  reason: SuppressionReason;
  note: string | null;
  createdAt: string;
}

export interface ImportIssue {
  /** Spreadsheet row number (header is row 1). */
  row: number;
  value: string;
  reason: string;
  kind: 'invalid' | 'duplicate' | 'skipped' | 'warning';
}

export interface ImportPreviewDto {
  id: string;
  fileName: string;
  headers: string[];
  previewRows: string[][];
  rowCount: number;
  suggestedMapping: ImportField[];
}

export interface ContactImportDto {
  id: string;
  fileName: string;
  status: ImportStatus;
  rowCount: number;
  processedCount: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  invalidCount: number;
  issues: ImportIssue[];
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DashboardSummaryDto {
  contacts: {
    total: number;
    addedLast7Days: number;
    /** Contacts by consent status, per message category. */
    consent: Record<ConsentCategory, { optedIn: number; optedOut: number; unknown: number }>;
  };
  groups: number;
  campaigns: { total: number };
  messages: { sent: number; delivered: number; failed: number };
  recentCampaigns: { id: string; name: string; status: CampaignStatus; createdAt: string }[];
  whatsapp: {
    status: 'not_connected' | 'connected' | 'token_expired' | 'error';
    displayPhoneNumber: string | null;
    isSimulated: boolean;
    approvedTemplates: number;
  };
}

export interface WhatsAppAccountDto {
  id: string;
  provider: WaAccountProvider;
  /** Wati only: the API host the account talks to. */
  apiHost: string | null;
  /** Meta: WhatsApp Business Account id. Wati: workspace (tenant) id. */
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string | null;
  status: WaAccountStatus;
  qualityRating: string | null;
  messagingLimitTier: string | null;
  isSimulated: boolean;
  lastError: string | null;
  tokenExpiresAt: string | null;
  connectedAt: string;
  lastVerifiedAt: string | null;
  templatesSyncedAt: string | null;
  templateCount: number;
  /** WhatsApp won't list this account's templates; admins add them by hand. */
  templatesNotListable: boolean;
  /**
   * Set when the number is connected through the business's own Meta app: where that app must
   * send its webhooks, and the verify token Meta asks for. Null otherwise.
   */
  ownApp: { appId: string; webhookUrl: string; verifyToken: string } | null;
}

/** Public connection settings for the web app. Contains no secrets. */
export interface WhatsAppConfigDto {
  provider: WhatsAppProviderKind;
  /** Present when Embedded Signup is configured (provider = meta). */
  embeddedSignup: { appId: string; configId: string; graphVersion: string } | null;
}

export interface MessageTemplateDto {
  id: string;
  accountId: string;
  displayPhoneNumber: string;
  isSimulated: boolean;
  name: string;
  language: string;
  category: TemplateCategory;
  status: TemplateStatus;
  providerStatus: string;
  parameterFormat: 'positional' | 'named';
  headerFormat: string | null;
  components: TemplateComponent[];
  variables: string[];
  rejectedReason: string | null;
  lastSyncedAt: string;
  /** Added by hand because WhatsApp won't list this account's templates. */
  isManual: boolean;
  /** When it was created in this app and sent to Meta for review; NULL otherwise. */
  submittedAt: string | null;
}

export interface DeleteTemplatesResultDto {
  deleted: number;
  /**
   * Of `deleted`, templates of Wati or disconnected numbers: removed from this app only and
   * still in Wati / WhatsApp. Syncing a connected number brings them back.
   */
  removedLocally: number;
  /** Templates that were kept, with the reason (e.g. used by a scheduled campaign). */
  failed: { id: string; name: string; reason: string }[];
}

// ─── Campaigns (Phase 4) ─────────────────────────────────────────────────────

export interface CampaignCountsDto {
  /** Everyone in the audience when the campaign started, including those skipped. */
  recipients: number;
  /** Not yet sent (waiting or being sent). */
  pending: number;
  submitted: number;
  failed: number;
  skipped: number;
  cancelled: number;
  /** From delivery webhooks; read messages are also counted as delivered. */
  delivered: number;
  read: number;
  /** Accepted by WhatsApp but reported as not delivered. */
  undelivered: number;
  /** Recipients who replied within 7 days of the message. */
  replied: number;
  /** Recipients who replied with an opt-out keyword such as STOP. */
  optedOut: number;
}

export interface CampaignDto {
  id: string;
  name: string;
  status: CampaignStatus;
  template: {
    id: string;
    name: string;
    language: string;
    category: TemplateCategory;
    status: TemplateStatus;
  };
  account: {
    id: string;
    displayPhoneNumber: string;
    provider: WaAccountProvider;
    isSimulated: boolean;
  };
  audience: CampaignAudience;
  variableMapping: VariableMapping;
  headerMediaUrl: string | null;
  counts: CampaignCountsDto;
  /** Pre-send estimate for the eligible audience, in paise. */
  estimatedCostPaise: number | null;
  /** Estimated Meta charges for what was actually delivered. */
  cost: CampaignCostSummaryDto;
  /** Why the campaign stopped or was paused by the system, e.g. an expired token. */
  failureReason: string | null;
  createdBy: { id: string; fullName: string } | null;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignValidationDto {
  audience: { total: number; eligible: number; skipped: Record<SkipReason, number> };
  /** Estimated Meta charges if every eligible recipient gets the message (rate cards), in paise. */
  estimatedCostPaise: number;
  /** Meta messaging limit for the number; NULL when unlimited or not reported. */
  tier: { limit: number | null; usedLast24h: number };
  /** Anything here blocks sending. */
  errors: string[];
  warnings: string[];
  canSend: boolean;
}

export interface CampaignRecipientDto {
  id: string;
  contactId: string;
  name: string;
  phone: string;
  status: RecipientStatus;
  skipReason: SkipReason | null;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  submittedAt: string | null;
  /** Delivery report for an accepted message; NULL until the message is accepted. */
  delivery: {
    status: MessageStatus;
    deliveredAt: string | null;
    readAt: string | null;
    errorCode: string | null;
    errorTitle: string | null;
  } | null;
  repliedAt: string | null;
  /** The contact's latest reply ("[image]" etc. for media); cleared 90 days after it. */
  lastReply: { text: string; at: string } | null;
  updatedAt: string;
}

/**
 * Messages are grouped by the day they were sent, then counted by their current delivery state,
 * so every rate compares like with like ("of the messages sent that day, how many arrived").
 */
export interface AnalyticsOverviewDto {
  days: number;
  timezone: string;
  totals: {
    /** Campaigns started in the period. */
    campaigns: number;
    /** Messages accepted by WhatsApp in the period. */
    submitted: number;
    delivered: number;
    read: number;
    undelivered: number;
    /** Accepted, no delivery report yet. */
    awaitingReport: number;
    /** Sends WhatsApp refused outright (never accepted). */
    sendFailed: number;
    replied: number;
    optedOut: number;
  };
  /** One row per day in the business timezone, oldest first, including empty days. */
  daily: {
    date: string;
    submitted: number;
    delivered: number;
    read: number;
    undelivered: number;
  }[];
  topCampaigns: {
    id: string;
    name: string;
    status: CampaignStatus;
    startedAt: string | null;
    submitted: number;
    delivered: number;
    read: number;
    replied: number;
  }[];
}

export interface CampaignReportDto {
  campaignId: string;
  skipped: Record<SkipReason, number>;
  /** Grouped by WhatsApp error code; `stage` says whether sending or delivery failed. */
  failures: { stage: 'send' | 'delivery'; code: string | null; title: string; count: number }[];
}

// ─── Usage & billing ─────────────────────────────────────────────────────────
// Amounts are in `currency` major units (rupees), excluding GST unless the name says otherwise.
// "estimated" amounts come from rate cards; "actual"/"metaReported" from Meta's pricing analytics.
// Neither is an invoice.

export interface CampaignCostSummaryDto {
  currency: string;
  /** Estimated charges for delivered messages so far. */
  estimated: number;
  chargedMessages: number;
  /** Accepted by WhatsApp with no delivery report yet: each may still be charged. */
  pendingMessages: number;
  /** Sum of Meta-reported charges of reconciled messages; NULL until one is reconciled. */
  actual: number | null;
  reconciledMessages: number;
}

export interface ActualsSourceDto {
  accountId: string;
  displayPhoneNumber: string;
  provider: WaAccountProvider;
  isSimulated: boolean;
  /** Whether Meta's figures can be fetched for this number (direct Meta Cloud API only). */
  supported: boolean;
  syncedAt: string | null;
  error: string | null;
}

export interface CampaignCostLineDto {
  category: TemplateCategory;
  /** Pricing version; NULL when no rate card covered the recipients' country. */
  version: string | null;
  rate: number | null;
  charged: number;
  free: number;
  notCharged: number;
  pending: number;
  simulated: number;
  estimated: number;
  actual: number | null;
  reconciled: number;
}

export interface CampaignCostDto {
  campaign: {
    id: string;
    name: string;
    status: CampaignStatus;
    templateName: string;
    startedAt: string | null;
    completedAt: string | null;
  };
  currency: string;
  /** NULL when GST does not apply. */
  gstRateBps: number | null;
  /** From the campaign's counters; read messages are counted as delivered too. */
  messages: { sent: number; delivered: number; read: number; failed: number };
  lines: CampaignCostLineDto[];
  totals: {
    estimated: number;
    gst: number | null;
    estimatedWithGst: number;
    chargedMessages: number;
    pendingMessages: number;
    /** What the pending messages would add if all are delivered. */
    pendingUpTo: number;
    /** Delivered messages with no rate card for their country: not in the estimate. */
    unpricedMessages: number;
    actual: number | null;
    actualGst: number | null;
    reconciledMessages: number;
    /** actual − estimated, over reconciled messages only. */
    variance: number | null;
  };
  actualsSource: ActualsSourceDto;
}

export interface RateCardDto {
  version: string;
  market: string;
  currency: string;
  effectiveFrom: string;
  rates: Record<TemplateCategory, number>;
}

export interface BillingOverviewDto {
  currency: string;
  timezone: string;
  months: number;
  gstRateBps: number | null;
  /** Oldest first, one per calendar month (business timezone), current month last. */
  monthly: {
    month: string;
    byCategory: Record<TemplateCategory, number>;
    estimated: number;
    chargedMessages: number;
    /** Meta's figure for all messages on the business's numbers; NULL when not fetched. */
    metaReported: number | null;
  }[];
  totals: {
    estimated: number;
    gst: number | null;
    estimatedWithGst: number;
    chargedMessages: number;
    pendingMessages: number;
    pendingUpTo: number;
    metaReported: number | null;
  };
  categories: { category: TemplateCategory; chargedMessages: number; estimated: number }[];
  /** Campaigns with charges in the period, highest estimated spend first (max 20). */
  campaigns: {
    id: string;
    name: string;
    status: CampaignStatus;
    startedAt: string | null;
    chargedMessages: number;
    estimated: number;
    /** Meta-reported total of the reconciled messages only. */
    actual: number | null;
    reconciledMessages: number;
  }[];
  actualsSources: ActualsSourceDto[];
  /** Rate cards currently in effect. */
  rateCards: RateCardDto[];
}

export interface AuditLogDto {
  id: string;
  action: string;
  createdAt: string;
  /** Who did it; null for system actions (e.g. a STOP reply) or a deleted user. */
  user: { id: string; fullName: string; email: string } | null;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
}
