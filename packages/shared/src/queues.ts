/** BullMQ queue names and job payloads shared by the API (producer) and worker (consumer). */
export const QUEUE_NAMES = {
  email: 'email',
  contactImport: 'contact-import',
  templateSync: 'template-sync',
  campaignDispatch: 'campaign-dispatch',
  messageSend: 'message-send',
  webhookProcess: 'webhook-process',
  billingSync: 'billing-sync',
  maintenance: 'maintenance',
} as const;

export type PasswordResetEmailJob = {
  template: 'password-reset';
  to: string;
  data: { fullName: string; resetUrl: string; expiresInMinutes: number };
};

export type VerifyEmailJob = {
  template: 'verify-email';
  to: string;
  data: { fullName: string; verifyUrl: string; expiresInHours: number };
};

export type EmailJob = PasswordResetEmailJob | VerifyEmailJob;

export type ContactImportJob = { importId: string; businessId: string };

export type TemplateSyncJob = { accountId: string; businessId: string };

/**
 * `dispatch` expands a campaign's audience into recipients and queues their sends; `resume`
 * re-queues the waiting recipients of a resumed campaign; `sweep` (repeating) starts scheduled
 * campaigns that are due.
 */
export type CampaignDispatchJob =
  { kind: 'dispatch' | 'resume'; campaignId: string; businessId: string } | { kind: 'sweep' };

export type MessageSendJob = { recipientId: string; campaignId: string; businessId: string };

/**
 * `process` applies a stored webhook event; `simulate` stores and applies a status event the
 * demo simulator produced; `sweep` (repeating) retries events left unprocessed and prunes old ones.
 */
export type WebhookProcessJob =
  | { kind: 'process'; eventId: string }
  | { kind: 'simulate'; event: SimulatedStatusEvent }
  | { kind: 'sweep' };

/**
 * `account` fetches Meta's cost figures for one number and reconciles them with the estimates;
 * `sweep` (repeating) queues that for every direct Meta number.
 */
export type BillingSyncJob =
  { kind: 'account'; accountId: string; businessId: string } | { kind: 'sweep' };

/** Same shape as a parsed Meta status event (@wa/whatsapp WebhookStatusEvent). */
export type SimulatedStatusEvent = {
  type: 'status';
  phoneNumberId: string;
  messageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  timestamp: number;
  errorCode?: number;
  errorTitle?: string;
  pricingCategory?: string;
};

/** `audit-prune` (repeating, daily) deletes audit log entries past the retention period. */
export type MaintenanceJob = { kind: 'audit-prune' };
