import { z } from 'zod';
import type { ConsentStatus, MessageStatus } from './enums';

/** How much of a customer's message the conversation list shows. */
export const INBOX_PREVIEW_LENGTH = 200;
/** Conversations per page in the list. */
export const INBOX_PAGE_SIZE = 30;
/** Messages per page in a thread (newest first, then older on request). */
export const THREAD_PAGE_SIZE = 100;
/**
 * WhatsApp's customer service window: free-text replies are allowed for 24 hours after the
 * customer's last message. Outside it only an approved template can be sent.
 */
export const SERVICE_WINDOW_MS = 24 * 3_600_000;
/** WhatsApp's limit for a text message. */
export const REPLY_TEXT_MAX = 4096;

/** When free-text replies stop being allowed, from the customer's last message. */
export function serviceWindowEndsAt(lastCustomerMessageAt: Date | string): Date {
  return new Date(new Date(lastCustomerMessageAt).getTime() + SERVICE_WINDOW_MS);
}

export const conversationReplySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z
      .string()
      .trim()
      .min(1, 'Write a message')
      .max(REPLY_TEXT_MAX, `At most ${REPLY_TEXT_MAX} characters`),
  }),
  z.object({
    type: z.literal('template'),
    templateId: z.uuid(),
    /** Variable values keyed like `body.1` (see extractVariables). */
    values: z.record(z.string(), z.string().trim().max(1000)).default({}),
  }),
]);
export type ConversationReplyInput = z.infer<typeof conversationReplySchema>;

/** The list line for a customer message: its text, or what it was ("[image]") without text. */
export function inboxPreview(kind: string, text: string | null | undefined): string {
  return text ? text.slice(0, INBOX_PREVIEW_LENGTH) : `[${kind}]`;
}

export const conversationListQuerySchema = z.object({
  /** Only conversations with unread customer messages. */
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /** Phone digits, WhatsApp profile name or contact name. */
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(200).optional(),
});
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;

export const threadQuerySchema = z.object({
  /** ISO time: return messages older than this (the "load older" button). */
  before: z.iso
    .datetime({ offset: true })
    .transform((v) => new Date(v))
    .optional(),
});

export interface ConversationContactDto {
  id: string;
  firstName: string | null;
  lastName: string | null;
  marketingConsent: ConsentStatus;
  utilityConsent: ConsentStatus;
}

export interface ConversationSummaryDto {
  id: string;
  phoneE164: string;
  /** From the customer's WhatsApp profile; the contact's name, if any, is in `contact`. */
  profileName: string | null;
  contact: ConversationContactDto | null;
  whatsappAccount: { id: string; displayPhoneNumber: string };
  lastMessageAt: string;
  lastMessagePreview: string;
  unreadCount: number;
}

export interface ConversationListDto {
  items: ConversationSummaryDto[];
  nextCursor: string | null;
  /** Conversations with unread messages, for the menu badge. */
  unreadConversations: number;
}

export type ThreadMessageDto =
  | {
      id: string;
      direction: 'inbound';
      kind: string;
      text: string | null;
      at: string;
    }
  | {
      id: string;
      direction: 'outbound';
      text: string | null;
      at: string;
      status: MessageStatus;
      /** Why WhatsApp did not deliver it, when it failed. */
      error: string | null;
      /** Sent by a campaign, or else an inbox reply by `sentBy` (null once that user is gone). */
      campaign: { id: string; name: string } | null;
      sentBy: string | null;
    };

export interface ConversationDetailDto extends ConversationSummaryDto {
  /** Free-text replies are allowed until then (24 hours after the customer's last message). */
  serviceWindowEndsAt: string;
  /** The number is on the opt-out list: no replies until the customer sends START. */
  optedOut: boolean;
  /** Replies need a connected Meta number (or the simulator). Why not, otherwise. */
  replyBlockedReason: string | null;
  /** Oldest first. */
  messages: ThreadMessageDto[];
  /** More messages exist before the first one: ask again with `before`. */
  hasOlder: boolean;
}
